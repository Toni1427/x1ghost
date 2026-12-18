import { validateBackendPaymentUrl, extractStructuredProductInfo } from '../../server/src/extractorService.js';
import {
  loadSellerConfig,
  saveSellerConfig,
} from '../../server/src/sellerConfigStore.js';
import { isTestRun } from '../../server/src/testIsolation.js';
import { authenticateSeller } from '../../server/src/clerkAuth.js';

const CLERK_API_BASE = 'https://api.clerk.com/v1';

/**
 * Limite MEDIDO do Clerk (08/12/2026): 8.192 bytes para `public_metadata` e
 * também para `private_metadata`. A config completa do vendedor estourava esse
 * limite (o `flow.nodes` sozinho já são ~4 KB), o PATCH devolvia 422, o erro
 * era engolido e a API respondia "salvou" — mas NADA era gravado. No reload o
 * painel vinha sem `payment_config` (aba Checkout vazia).
 *
 * Por isso a config agora vive num store durável (Supabase) e o Clerk é
 * apenas um ESPELHO enxuto (fallback para versões antigas do painel).
 */
const CLERK_METADATA_LIMIT_BYTES = 8192;
const CLERK_METADATA_SAFE_BYTES = 7000;

export const DEFAULT_AUTONOMOUS_PRODUCT_NAME = 'Meu Produto';

// Cache em memória da lambda quente (evita bater no Supabase a cada GET).
const memoryCache = new Map();

/** Normaliza a config gravada em qualquer formato para o contrato da API. */
function normalizeConfig(userId, raw) {
  const cfg = raw && typeof raw === 'object' ? raw : {};
  return {
    userId,
    mode: cfg.mode || 'autonomous',
    autonomous_prompt: cfg.autonomous_prompt || '',
    autonomous_product_name: cfg.autonomous_product_name || DEFAULT_AUTONOMOUS_PRODUCT_NAME,
    autonomous_product_price: cfg.autonomous_product_price || '',
    autonomous_checkout_link: cfg.autonomous_checkout_link || '',
    version: cfg.version || 1,
    structured_data: cfg.structured_data || null,
    validation_status: cfg.validation_status || 'valid',
    conflicts: cfg.conflicts || [],
    missing_info: cfg.missing_info || [],
    active_config: cfg.active_config || null,
    flow: cfg.flow || null,
    updatedAt: cfg.updatedAt || new Date().toISOString(),
  };
}

/**
 * Monta o ESPELHO enxuto para o Clerk.
 *
 * Remove o que é grande e redundante (o Clerk só serve de fallback):
 *  - `flow.nodes`: funil engessado (o projeto usa modo `autonomous`).
 *  - `flow.agent_media_library`: mídias podem pesar bastante.
 */
function buildClerkMirror(config) {
  const mirror = { ...config };
  if (mirror.flow && typeof mirror.flow === 'object') {
    const slimFlow = { ...mirror.flow };
    delete slimFlow.nodes;
    delete slimFlow.agent_media_library;
    mirror.flow = slimFlow;
  }
  return mirror;
}

function byteLength(value) {
  return Buffer.byteLength(JSON.stringify(value), 'utf8');
}

/**
 * Reduz o espelho até caber com folga no limite do Clerk.
 * Retorna `null` quando nem assim cabe (aí apenas não espelhamos).
 */
function buildClerkMirrorWithinLimit(config) {
  const attempts = [
    (cfg) => buildClerkMirror(cfg),
    (cfg) => {
      const slim = buildClerkMirror(cfg);
      if (slim.flow && typeof slim.flow === 'object') {
        const flow = { ...slim.flow };
        delete flow.payment_config;
        slim.flow = flow;
      }
      return slim;
    },
    (cfg) => {
      const slim = buildClerkMirror(cfg);
      delete slim.flow;
      return slim;
    },
  ];

  for (const build of attempts) {
    const candidate = build(config);
    if (byteLength(candidate) <= CLERK_METADATA_SAFE_BYTES) return candidate;
  }
  return null;
}

/**
 * Espelha a config no `public_metadata` do Clerk (best-effort).
 * O store durável é a fonte da verdade: falhar aqui NÃO invalida o save.
 */
async function mirrorConfigToClerk(clerkSecret, userId, config) {
  if (!clerkSecret) return { ok: false, skipped: true, reason: 'CLERK_SECRET_KEY ausente.' };

  // Durante os testes não chamamos o Clerk (usuário fictício + latência).
  if (isTestRun()) {
    return { ok: false, skipped: true, reason: 'Ambiente de teste — espelho no Clerk ignorado.' };
  }

  try {
    const uRes = await fetch(`${CLERK_API_BASE}/users/${userId}`, {
      headers: {
        Authorization: `Bearer ${clerkSecret}`,
        'Content-Type': 'application/json',
      },
    });
    if (!uRes.ok) {
      return { ok: false, reason: `Clerk GET /users/${userId} -> HTTP ${uRes.status}` };
    }
    const user = await uRes.json();
    const existingPublic = user.public_metadata || {};

    const mirror = buildClerkMirrorWithinLimit(config);
    if (!mirror) {
      return {
        ok: false,
        reason: `Config excede o limite do Clerk mesmo após reduzir (${byteLength(config)} bytes).`,
      };
    }

    const nextPublic = { ...existingPublic, agentConfig: mirror };
    if (byteLength(nextPublic) > CLERK_METADATA_LIMIT_BYTES) {
      return {
        ok: false,
        reason: `public_metadata do Clerk já tem ${byteLength(existingPublic)} bytes e não cabe a config (${byteLength(mirror)} bytes).`,
      };
    }

    const patchRes = await fetch(`${CLERK_API_BASE}/users/${userId}/metadata`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${clerkSecret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ public_metadata: nextPublic }),
    });

    if (!patchRes.ok) {
      const detail = await patchRes.text().catch(() => '');
      return {
        ok: false,
        reason: `Clerk PATCH /metadata -> HTTP ${patchRes.status} ${detail.slice(0, 200)}`,
      };
    }

    return { ok: true, bytes: byteLength(mirror) };
  } catch (err) {
    return { ok: false, reason: err?.message || String(err) };
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, x-user-id, Authorization'
  );

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const clerkSecret = process.env.CLERK_SECRET_KEY;
  const claimedId = req.headers['x-user-id'] || req.query.userId || req.body?.userId;
  // Config de vendedor só com crachá válido do dono. GET sem id continua
  // devolvendo o modelo anônimo vazio (não vaza nada de ninguém).
  let userId = claimedId;
  if (claimedId) {
    const auth = await authenticateSeller(req, claimedId);
    if (!auth.ok) return res.status(auth.status).json({ error: auth.error });
    userId = auth.userId;
  }

  if (req.method === 'GET') {
    if (!userId) {
      return res.status(200).json({
        userId: 'anonymous',
        mode: 'autonomous',
        autonomous_prompt: '',
        autonomous_product_name: DEFAULT_AUTONOMOUS_PRODUCT_NAME,
        autonomous_product_price: '',
        autonomous_checkout_link: '',
        version: 1,
        structured_data: null,
        validation_status: 'valid',
        active_config: null,
      });
    }

    // Cache da lambda quente.
    if (memoryCache.has(userId)) {
      return res.status(200).json(memoryCache.get(userId));
    }

    // 1. Store durável (Supabase) — fonte da verdade.
    try {
      const loaded = await loadSellerConfig(userId);
      if (loaded.config) {
        const data = normalizeConfig(userId, loaded.config);
        memoryCache.set(userId, data);
        return res.status(200).json(data);
      }
      if (loaded.warnings?.length) {
        console.warn('[API /api/agent/config] Avisos do store:', loaded.warnings);
      }
    } catch (err) {
      console.warn('[API /api/agent/config] Erro ao ler o store durável:', err?.message || err);
    }

    // 2. Fallback legado: espelho no Clerk (config salva antes do store).
    if (clerkSecret && !isTestRun()) {
      try {
        const clerkRes = await fetch(`${CLERK_API_BASE}/users/${userId}`, {
          headers: {
            Authorization: `Bearer ${clerkSecret}`,
            'Content-Type': 'application/json',
          },
        });
        if (clerkRes.ok) {
          const u = await clerkRes.json();
          const cfg = u.public_metadata?.agentConfig;
          if (cfg) {
            const data = normalizeConfig(userId, cfg);
            memoryCache.set(userId, data);

            // Migra o legado para o store durável (best-effort).
            try {
              const migrated = await saveSellerConfig(userId, data);
              if (migrated.warnings?.length) {
                console.warn('[API /api/agent/config] Avisos na migração:', migrated.warnings);
              }
            } catch (err) {
              console.warn(
                '[API /api/agent/config] Não foi possível migrar a config do Clerk para o store durável:',
                err?.message || err
              );
            }

            return res.status(200).json(data);
          }
        }
      } catch (err) {
        console.warn('[API /api/agent/config] Error fetching from Clerk:', err);
      }
    }

    const initial = normalizeConfig(userId, null);
    memoryCache.set(userId, initial);
    return res.status(200).json(initial);
  }

  if (req.method === 'POST') {
    if (!userId) {
      return res.status(400).json({ error: 'user_id do Clerk é obrigatório para salvar a configuração do agente.' });
    }

    const {
      mode = 'autonomous',
      autonomous_prompt,
      autonomous_product_name,
      autonomous_product_price,
      autonomous_checkout_link,
      flow,
      activate,
      skip_extraction,
      structured_data: providedStructuredData,
    } = req.body || {};

    const cleanMode = mode === 'funnel' ? 'funnel' : 'autonomous';

    // Validação segura do link de pagamento
    const rawLink = autonomous_checkout_link ?? '';
    const urlCheck = validateBackendPaymentUrl(rawLink);
    if (!urlCheck.isValid) {
      return res.status(400).json({ error: urlCheck.error || 'Link de pagamento inválido.' });
    }

    const rawPrompt = (autonomous_prompt || '').trim();
    const requestedProductName = (autonomous_product_name || '').trim();

    // Config anterior (store durável -> cache -> Clerk) para controle de versão.
    let previous = memoryCache.get(userId) || null;
    if (!previous) {
      try {
        const loaded = await loadSellerConfig(userId);
        if (loaded.config) previous = normalizeConfig(userId, loaded.config);
      } catch (err) {
        console.warn('[API /api/agent/config] Erro ao ler a config anterior:', err?.message || err);
      }
    }
    previous = previous || {};
    const nextVersion = (previous.version || 0) + 1;

    // Extração estruturada com validação no servidor.
    // skip_extraction=true salva o rascunho exatamente como está, sem chamar o Gemini.
    let extraction;
    if (skip_extraction === true) {
      extraction = {
        structuredData:
          providedStructuredData || previous.structured_data || null,
        validationStatus: previous.validation_status || 'valid',
        conflicts: previous.conflicts || [],
        missingInfo: previous.missing_info || [],
      };
    } else {
      extraction = await extractStructuredProductInfo(
        rawPrompt,
        requestedProductName || previous.active_config?.product_name || DEFAULT_AUTONOMOUS_PRODUCT_NAME,
        process.env.GOOGLE_API_KEY
      );
    }

    const structuredData = extraction.structuredData || null;
    const extractedProductName =
      typeof structuredData?.product_name === 'string' ? structuredData.product_name.trim() : '';
    const prodName =
      (extractedProductName && extractedProductName !== DEFAULT_AUTONOMOUS_PRODUCT_NAME
        ? extractedProductName
        : '') ||
      requestedProductName ||
      previous.active_config?.product_name ||
      DEFAULT_AUTONOMOUS_PRODUCT_NAME;
    const extractedPrice =
      typeof structuredData?.pricing?.cash_price === 'string'
        ? structuredData.pricing.cash_price.trim()
        : '';
    const prodPrice =
      (autonomous_product_price || '').trim() ||
      extractedPrice ||
      (skip_extraction === true ? previous.autonomous_product_price || '' : '');

    // Se solicitado para ativar ou se for a primeira versão válida
    const shouldActivate =
      activate === true ||
      (skip_extraction !== true &&
        extraction.validationStatus === 'valid' &&
        !previous.active_config);

    const activeConfig = shouldActivate
      ? {
          version: nextVersion,
          activated_at: new Date().toISOString(),
          product_name: prodName,
          raw_text: rawPrompt,
          checkout_link: urlCheck.cleanUrl,
          structured_data: structuredData,
          validation_status: extraction.validationStatus,
        }
      : previous.active_config || null;

    const savedFlow =
      flow && typeof flow === 'object' && !Array.isArray(flow)
        ? {
            ...flow,
            autonomous_product_name: prodName,
            autonomous_product_price: prodPrice,
            agent_structured_data: structuredData || undefined,
            agent_active_config: activeConfig || undefined,
          }
        : null;

    const newConfig = {
      userId,
      mode: cleanMode,
      autonomous_prompt: rawPrompt,
      autonomous_product_name: prodName,
      autonomous_product_price: prodPrice,
      autonomous_checkout_link: urlCheck.cleanUrl,
      version: nextVersion,
      structured_data: structuredData,
      validation_status: extraction.validationStatus,
      conflicts: extraction.conflicts,
      missing_info: extraction.missingInfo,
      active_config: activeConfig,
      flow: savedFlow,
      updatedAt: new Date().toISOString(),
    };

    // GRAVAÇÃO DURÁVEL (fonte da verdade). Se falhar, a API responde ERRO —
    // nunca "salvou" sem ter salvo (era exatamente esse o bug do reload).
    let saved;
    try {
      saved = await saveSellerConfig(userId, newConfig);
    } catch (err) {
      console.error('[API /api/agent/config] Falha ao salvar a config:', err?.message || err);
      return res.status(err?.statusCode || 503).json({
        success: false,
        error:
          err?.message ||
          'Não foi possível salvar a configuração no armazenamento durável. Tente novamente.',
      });
    }

    memoryCache.set(userId, newConfig);

    // Espelho enxuto no Clerk (best-effort — o store durável já garantiu o save).
    const mirror = await mirrorConfigToClerk(clerkSecret, userId, newConfig);
    if (!mirror.ok && !mirror.skipped) {
      console.warn(
        `[API /api/agent/config] Espelho no Clerk não gravado (${mirror.reason}). A config está salva no store durável.`
      );
    } else if (mirror.ok) {
      console.log(
        `[API /api/agent/config] Espelho no Clerk atualizado (${mirror.bytes} bytes) para o usuário ${userId}.`
      );
    }

    const warnings = [...(saved.warnings || [])];
    if (!mirror.ok && !mirror.skipped) {
      warnings.push(`Espelho no Clerk: ${mirror.reason}`);
    }

    return res.status(200).json({ success: true, config: newConfig, warnings });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
