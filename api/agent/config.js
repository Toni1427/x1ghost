import { validateBackendPaymentUrl, extractStructuredProductInfo } from '../../server/src/extractorService.js';

const CLERK_API_BASE = 'https://api.clerk.com/v1';

export const DEFAULT_AUTONOMOUS_PRODUCT_NAME = 'Meu Produto';

// In-memory cache for warm lambda reuse
const memoryCache = new Map();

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
  const userId = req.headers['x-user-id'] || req.query.userId || req.body?.userId;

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

    // Check memory cache
    if (memoryCache.has(userId)) {
      return res.status(200).json(memoryCache.get(userId));
    }

    // Fetch from Clerk metadata
    if (clerkSecret) {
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
            const data = {
              userId,
              mode: cfg.mode || 'autonomous',
              autonomous_prompt: cfg.autonomous_prompt || '',
              autonomous_product_name: cfg.autonomous_product_name || DEFAULT_AUTONOMOUS_PRODUCT_NAME,
              autonomous_product_price: cfg.autonomous_product_price || '',
              autonomous_checkout_link: cfg.autonomous_checkout_link || '',
              version: cfg.version || 1,
              structured_data: cfg.structured_data || null,
              validation_status: cfg.validation_status || 'valid',
              active_config: cfg.active_config || null,
              flow: cfg.flow || null,
              updatedAt: cfg.updatedAt,
            };
            memoryCache.set(userId, data);
            return res.status(200).json(data);
          }
        }
      } catch (err) {
        console.warn('[API /api/agent/config] Error fetching from Clerk:', err);
      }
    }

    const initial = {
      userId,
      mode: 'autonomous',
      autonomous_prompt: '',
      autonomous_product_name: DEFAULT_AUTONOMOUS_PRODUCT_NAME,
      autonomous_product_price: '',
      autonomous_checkout_link: '',
      version: 1,
      structured_data: null,
      validation_status: 'valid',
      active_config: null,
      updatedAt: new Date().toISOString(),
    };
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

    // Cache anterior para controle de versão
    const previous = memoryCache.get(userId) || {};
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

    memoryCache.set(userId, newConfig);

    // Sync to Clerk public_metadata
    if (clerkSecret) {
      try {
        const uRes = await fetch(`${CLERK_API_BASE}/users/${userId}`, {
          headers: {
            Authorization: `Bearer ${clerkSecret}`,
            'Content-Type': 'application/json',
          },
        });
        if (uRes.ok) {
          const u = await uRes.json();
          const existingPublic = u.public_metadata || {};
          await fetch(`${CLERK_API_BASE}/users/${userId}/metadata`, {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${clerkSecret}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              public_metadata: {
                ...existingPublic,
                agentConfig: newConfig,
              },
            }),
          });
          console.log(`[API /api/agent/config] Successfully updated Clerk public_metadata for user ${userId}`);
        }
      } catch (err) {
        console.warn('[API /api/agent/config] Failed to persist to Clerk:', err);
      }
    }

    return res.status(200).json({ success: true, config: newConfig });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
