import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { isTestRun } from '../server/src/testIsolation.js';
import {
  loadPublication,
  updatePublicationData,
  savePublication,
} from '../server/src/publicationStore.js';
import {
  hasActiveSubscription,
  getPlanLimits,
  listPlans,
} from '../server/src/subscriptionStore.js';
import { OG_MASCOTE_JPEG_BASE64 } from '../server/src/ogMascote.js';
import { authenticateSeller } from '../server/src/clerkAuth.js';

const SUPABASE_URL =
  process.env.SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL ||
  process.env.NEXT_PUBLIC_SUPABASE_URL ||
  '';

const SUPABASE_KEY =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  '';

let supabaseClient = null;
let supabaseKey = '';
let supabaseMock = false;

/**
 * Armazenamento em memória usado APENAS durante testes (isTestRun).
 * Mantido separado para não vazar dados de teste em produção.
 */
const MEMORY = new Map();

function getSupabase() {
  // Cliente injetado via setSupabaseClient() tem prioridade (útil em testes).
  if (supabaseClient) return supabaseClient;

  // Durante testes, nunca usa Supabase durável.
  if (isTestRun()) return null;

  const cacheKey = `${SUPABASE_URL}::${SUPABASE_KEY}`;
  if (supabaseClient && supabaseKey === cacheKey) return supabaseClient;
  if (!SUPABASE_URL || !SUPABASE_KEY) return null;
  try {
    supabaseClient = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    supabaseKey = cacheKey;
    return supabaseClient;
  } catch (err) {
    console.warn('[AgentsAPI] Falha ao init Supabase:', err?.message);
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Helpers de memória (somente ambiente de teste)                     */
/* ------------------------------------------------------------------ */

function memoryKey(userId, id = null) {
  return id ? `agents:${userId}:${id}` : `agents:${userId}`;
}

function memoryList(userId) {
  const list = [];
  for (const [key, value] of MEMORY) {
    if (key.startsWith(`agents:${userId}:`) && value.seller_id === userId) {
      list.push(value);
    }
  }
  return list.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

function memoryFind(userId, id) {
  return MEMORY.get(memoryKey(userId, id)) || null;
}

function memoryInsert(userId, agent) {
  MEMORY.set(memoryKey(userId, agent.id), agent);
  return agent;
}

function memoryUpdate(userId, id, updates) {
  const key = memoryKey(userId, id);
  const existing = MEMORY.get(key);
  if (!existing) return null;
  const updated = { ...existing, ...updates, updated_at: new Date().toISOString() };
  MEMORY.set(key, updated);
  return updated;
}

function memoryDelete(userId, id) {
  const key = memoryKey(userId, id);
  const existed = MEMORY.has(key);
  MEMORY.delete(key);
  return existed;
}

function memoryCountActive(userId) {
  let n = 0;
  for (const [key, value] of MEMORY) {
    if (key.startsWith(`agents:${userId}:`) && value.seller_id === userId && value.status === 'active') {
      n++;
    }
  }
  return n;
}

function memoryFindBySlug(slug) {
  for (const [key, value] of MEMORY) {
    if (value.slug === slug) return value;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Resposta HTTP                                                      */
/* ------------------------------------------------------------------ */

function responder(res, code, body) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-user-id, Authorization');
  res.setHeader('Content-Type', 'application/json');
  return res.status(code).json(body);
}

export const config = { api: { bodyParser: true } };

/**
 * Injeta um cliente Supabase falso (apenas para testes).
 * Ex: import { setSupabaseClient } from '../api/agents.js';
 *     setSupabaseClient(mockSupabase);
 */
export function setSupabaseClient(mock) {
  supabaseClient = mock;
  supabaseKey = 'test-mock';
  supabaseMock = Boolean(mock);
}

/**
 * Limpa a memória de agentes (apenas para testes).
 */
export function clearAgentsMemory() {
  MEMORY.clear();
}

/* ------------------------------------------------------------------ */
/* Handler principal                                                  */
/* ------------------------------------------------------------------ */

export default async function handler(req, res) {
  // CORS headers
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-user-id, Authorization');
  res.setHeader('Content-Type', 'application/json');

  if (req.method === 'OPTIONS') {
    return responder(res, 200, {});
  }

  // GET /mascote.jpg (rota no vercel.json) — imagem pública de compartilhamento
  // (og:image) com o mascote. Sem autenticação, antes da checagem de x-user-id.
  if (req.method === 'GET' && req.query && req.query.path === 'og-mascote') {
    const img = Buffer.from(OG_MASCOTE_JPEG_BASE64, 'base64');
    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Content-Length', String(img.length));
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    return res.status(200).send(img);
  }

  const claimedId = req.headers['x-user-id'];
  if (!claimedId) {
    return responder(res, 401, { error: 'Faça login para continuar.' });
  }
  const auth = await authenticateSeller(req, claimedId);
  if (!auth.ok) {
    return responder(res, auth.status, { error: auth.error });
  }
  const userId = auth.userId;

  const supabase = getSupabase();
  const usingMemory = (!supabase || isTestRun()) && !supabaseMock;

  // Extrai o caminho após /api/agents (ex: "abc-123/toggle" ou "")
  let rawPath = req.query.path || '';
  if (!rawPath && typeof req.url === 'string') {
    // Fallback para execução local via Express (server/src/index.js),
    // onde o caminho vem da URL e não de ?path=.
    const m = req.url.match(/^\/api\/agents(?:\/(.*))?(?:\?|$)/);
    rawPath = m && m[1] !== undefined ? m[1] : '';
  }
  const parts = String(rawPath)
    .split('/')
    .filter((p) => p.length > 0);

  const agentId = parts[0] || null;
  const action = parts[1] || null;

  /* ========================================================================
     GET /api/agents/subscription — plano, limite e uso do vendedor
     ======================================================================== */
  if (req.method === 'GET' && agentId === 'subscription' && !action) {
    const { active, plan, subscription, reason } = await hasActiveSubscription(userId);
    const limit = plan ? getPlanLimits(plan) : 0;

    let activeCount = 0;
    if (usingMemory) {
      activeCount = memoryCountActive(userId);
    } else if (supabase) {
      const { count } = await supabase
        .from('agents')
        .select('id', { count: 'exact', head: true })
        .eq('seller_id', userId)
        .eq('status', 'active');
      activeCount = count || 0;
    }

    return responder(res, 200, {
      hasActiveSubscription: active,
      plan,
      status: subscription?.status || null,
      activeAgentsLimit: limit,
      activeAgentsCount: activeCount,
      canCreateMore: active && activeCount < limit,
      reason,
      currentPeriodEnd: subscription?.current_period_end || null,
      plans: listPlans(),
    });
  }

  /* ========================================================================
     GET /api/agents — lista agentes do vendedor
     ======================================================================== */
  if (req.method === 'GET' && !agentId) {
    if (usingMemory) {
      return responder(res, 200, memoryList(userId));
    }

    // Migração segura: todo agente publicado (public_attendances) deve existir
    // como registro em agents para aparecer na lista e contar no limite do plano.
    // Criamos o registro a partir da publicação na primeira leitura, sem duplicar.
    if (supabase) {
      const { data: publicacoes, error: pubError } = await supabase
        .from('public_attendances')
        .select('*')
        .eq('seller_id', userId);

      if (!pubError && publicacoes) {
        const { data: agentesExistentes } = await supabase
          .from('agents')
          .select('slug')
          .eq('seller_id', userId);
        const slugsExistentes = new Set((agentesExistentes || []).map((a) => a.slug));

        for (const pub of publicacoes) {
          if (slugsExistentes.has(pub.slug)) continue;

          const payload = pub.payload || {};
          await supabase.from('agents').insert({
            id: randomUUID(),
            seller_id: userId,
            slug: pub.slug,
            product_name: pub.product_name || payload.product_name || 'Meu Produto',
            description: payload.description || '',
            benefits: Array.isArray(payload.benefits) ? payload.benefits : [],
            initial_greeting: payload.initial_greeting || 'Olá! Como posso te ajudar?',
            price_cents: Number(payload.price_cents) || 0,
            checkout_link: pub.checkout_link || payload.checkout_link || '',
            sale_mode: pub.mode || 'external',
            status: pub.status === 'active' ? 'active' : 'inactive',
            created_at: pub.created_at,
            updated_at: pub.updated_at,
          });
          slugsExistentes.add(pub.slug);
        }
      }
    }

    const { data, error } = await supabase
      .from('agents')
      .select('*')
      .eq('seller_id', userId)
      .order('created_at', { ascending: false });
    if (error) return responder(res, 500, { error: error.message });
    return responder(res, 200, data || []);
  }

  /* ========================================================================
     POST /api/agents — cria novo agente (máximo 3 ativos)
     ======================================================================== */
  if (req.method === 'POST' && !agentId) {
    const {
      slug,
      product_name,
      description,
      benefits,
      initial_greeting,
      price_cents,
      checkout_link,
      sale_mode = 'external',
      status = 'active',
    } = req.body || {};

    if (!slug || !product_name || !initial_greeting || price_cents == null || !checkout_link) {
      return responder(res, 400, { error: 'Campos obrigatórios: slug, product_name, initial_greeting, price_cents, checkout_link.' });
    }

    // 1️⃣ Trava de assinatura: só vendedores com plano ativo criam agentes.
    // Em memória (dev/testes sem Supabase) a trava não aplica — é o modo permissivo.
    let activeCount = 0;
    let activeAgentsLimit = 3;
    if (!usingMemory && supabase) {
      const { active, plan, reason } = await hasActiveSubscription(userId);
      if (!active) {
        const messages = {
          sem_plano: 'Você não tem um plano ativo. Assine o Essencial ou Profissional para criar agentes.',
          cancelado: 'Sua assinatura foi cancelada. Reative o plano para criar agentes.',
          vencido: 'Sua assinatura expirou. Renove o plano para criar agentes.',
          inativo: 'Sua assinatura está inativa. Regularize o plano para criar agentes.',
        };
        return responder(res, 403, {
          error: messages[reason] || 'Assinatura inativa. Regularize o plano para criar agentes.',
          reason,
          plans: listPlans(),
        });
      }
      activeAgentsLimit = getPlanLimits(plan) || 0;
    }

    // 2️⃣ Limite de agentes ativos do plano (1 no Essencial, 3 no Profissional).
    if (usingMemory) {
      activeCount = memoryCountActive(userId);
    } else {
      const { count } = await supabase
        .from('agents')
        .select('id', { count: 'exact', head: true })
        .eq('seller_id', userId)
        .eq('status', 'active');
      activeCount = count || 0;
    }

    if (activeCount >= activeAgentsLimit) {
      return responder(res, 403, {
        error: `Seu plano permite até ${activeAgentsLimit} agente${activeAgentsLimit > 1 ? 's' : ''} ativo${activeAgentsLimit > 1 ? 's' : ''}. Faça upgrade para criar mais.`,
        limit: activeAgentsLimit,
        plans: listPlans(),
      });
    }

    // 2️⃣ Slug único no sistema
    let slugExists = false;
    if (usingMemory) {
      slugExists = Boolean(memoryFindBySlug(slug));
    } else {
      const { data: existente } = await supabase
        .from('agents')
        .select('id')
        .eq('slug', slug)
        .maybeSingle();
      slugExists = Boolean(existente);
    }
    if (slugExists) {
      return responder(res, 409, {
        error: 'Este identificador de link já está em uso. Escolha outro.',
      });
    }

    const now = new Date().toISOString();
    const novoAgente = {
      id: randomUUID(),
      seller_id: userId,
      slug,
      product_name,
      description: description || '',
      benefits: benefits || [],
      initial_greeting,
      price_cents: Number(price_cents),
      checkout_link,
      sale_mode,
      status,
      created_at: now,
      updated_at: now,
    };

    if (usingMemory) {
      memoryInsert(userId, novoAgente);
    } else {
      const { data, error: insertError } = await supabase
        .from('agents')
        .insert([novoAgente])
        .select()
        .single();
      if (insertError) return responder(res, 400, { error: insertError.message });
    }

    // 3️⃣ Sincroniza com public_attendances para o link público funcionar.
    // Se falhar, devolve erro para o vendedor (não cria agente fantasma sem link).
    let publicationSaved = false;
    try {
      await savePublication({
        slug,
        seller_id: userId,
        status: status === 'active' ? 'active' : 'paused',
        mode: 'autonomous',
        product_name,
        checkout_link,
        price_cents: Number(price_cents),
        initial_greeting,
        description: description || '',
        benefits: benefits || [],
        updated_at: now,
      });
      publicationSaved = true;
    } catch (syncErr) {
      console.error('[AgentsAPI] Falha ao publicar atendimento:', syncErr?.message);
      // Remove o agente criado se a publicação falhou, para não deixar órfão.
      if (!usingMemory) {
        await supabase.from('agents').delete().eq('id', novoAgente.id).eq('seller_id', userId);
      } else {
        memoryDelete(userId, novoAgente.id);
      }
      return responder(res, 503, {
        error: 'Não foi possível publicar o atendimento público. Tente novamente.',
        detail: syncErr?.message || String(syncErr),
      });
    }

    return responder(res, 201, novoAgente);
  }

  /* ========================================================================
     GET /api/agents/:id/config — snapshot editável do agente selecionado
     Somente o dono lê. É o que permite configurar Pix/PDF de um agente
     sem carregar (nem sobrescrever) a config do agente principal.
     ======================================================================== */
  if (req.method === 'GET' && agentId && action === 'config') {
    let agente;
    if (usingMemory) {
      agente = memoryFind(userId, agentId);
      if (!agente || agente.seller_id !== userId) {
        return responder(res, 404, { error: 'Agente não encontrado ou não pertence a você.' });
      }
    } else {
      const { data } = await supabase
        .from('agents')
        .select('*')
        .eq('id', agentId)
        .eq('seller_id', userId)
        .single();
      agente = data;
      if (!agente) {
        return responder(res, 404, { error: 'Agente não encontrado ou não pertence a você.' });
      }
    }

    const { publication } = await loadPublication(agente.slug);
    const ownedPublication =
      publication && (!publication.seller_id || publication.seller_id === userId)
        ? publication
        : null;

    // Nunca devolver segredos de webhook/token ao painel.
    let safePublication = ownedPublication;
    if (ownedPublication?.payment_config?.integratedProvider) {
      const {
        webhookSecretEncrypted: _ws,
        mercadoPagoAccessTokenEncrypted: _mp,
        webhookSecret: _plainWs,
        mercadoPagoAccessToken: _plainMp,
        ...safeIntegrated
      } = ownedPublication.payment_config.integratedProvider;
      safePublication = {
        ...ownedPublication,
        payment_config: {
          ...ownedPublication.payment_config,
          integratedProvider: safeIntegrated,
        },
      };
    }

    return responder(res, 200, {
      success: true,
      agent: agente,
      publication: safePublication,
    });
  }

  /* ========================================================================
     PATCH /api/agents/:id — atualiza agente
     ======================================================================== */
  if (req.method === 'PATCH' && agentId && !action) {
    const {
      product_name,
      description,
      benefits,
      initial_greeting,
      price_cents,
      checkout_link,
      sale_mode,
      status,
      slug,
    } = req.body || {};

    let agente;
    if (usingMemory) {
      agente = memoryFind(userId, agentId);
      if (!agente || agente.seller_id !== userId) {
        return responder(res, 404, { error: 'Agente não encontrado ou não pertence a você.' });
      }
    } else {
      const { data } = await supabase
        .from('agents')
        .select('id, seller_id, slug')
        .eq('id', agentId)
        .eq('seller_id', userId)
        .single();
      agente = data;
      if (!agente) {
        return responder(res, 404, { error: 'Agente não encontrado ou não pertence a você.' });
      }
    }

    // Se mudou o slug, verifica unicidade
    if (slug && slug !== agente.slug) {
      let conflito = false;
      if (usingMemory) {
        conflito = Boolean(memoryFindBySlug(slug));
      } else {
        const { data: existente } = await supabase
          .from('agents')
          .select('id')
          .eq('slug', slug)
          .maybeSingle();
        conflito = Boolean(existente);
      }
      if (conflito) {
        return responder(res, 409, {
          error: 'Este identificador de link já está em uso. Escolha outro.',
        });
      }
    }

    const now = new Date().toISOString();
    const updateData = {
      ...(product_name !== undefined ? { product_name } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(benefits !== undefined ? { benefits } : {}),
      ...(initial_greeting !== undefined ? { initial_greeting } : {}),
      ...(price_cents !== undefined ? { price_cents: Number(price_cents) } : {}),
      ...(checkout_link !== undefined ? { checkout_link } : {}),
      ...(sale_mode !== undefined ? { sale_mode } : {}),
      ...(status !== undefined ? { status } : {}),
      ...(slug !== undefined ? { slug } : {}),
      updated_at: now,
    };

    let updatedAgent;
    if (usingMemory) {
      updatedAgent = memoryUpdate(userId, agentId, updateData);
    } else {
      const { error: updError } = await supabase
        .from('agents')
        .update(updateData)
        .eq('id', agentId)
        .eq('seller_id', userId);
      if (updError) return responder(res, 400, { error: updError.message });
      updatedAgent = { ...agente, ...updateData };
    }

    // Sincroniza public_attendances. Sem status no pedido, preserva o
    // status público atual: editar ficha/preço não pode pausar o agente.
    try {
      await updatePublicationData(agente.slug, userId, (pub) => ({
        ...pub,
        product_name: product_name || pub.product_name,
        checkout_link: checkout_link || pub.checkout_link,
        price_cents: price_cents !== undefined ? Number(price_cents) : pub.price_cents,
        initial_greeting: initial_greeting || pub.initial_greeting,
        description: description !== undefined ? description : pub.description,
        benefits: benefits !== undefined ? benefits : pub.benefits,
        status: status === undefined ? pub.status : (status === 'active' ? 'active' : 'paused'),
        updated_at: now,
      }));
    } catch (syncErr) {
      console.warn('[AgentsAPI] Falha ao sincronizar public_attendances:', syncErr?.message);
    }

    return responder(res, 200, { message: 'Agente atualizado com sucesso.' });
  }

  /* ========================================================================
     POST /api/agents/:id/toggle — liga/desliga agente
     ======================================================================== */
  if (req.method === 'POST' && agentId && action === 'toggle') {
    let agente;
    if (usingMemory) {
      agente = memoryFind(userId, agentId);
      if (!agente || agente.seller_id !== userId) {
        return responder(res, 404, { error: 'Agente não encontrado ou não pertence a você.' });
      }
    } else {
      const { data } = await supabase
        .from('agents')
        .select('id, seller_id, slug, status')
        .eq('id', agentId)
        .eq('seller_id', userId)
        .single();
      agente = data;
      if (!agente) {
        return responder(res, 404, { error: 'Agente não encontrado ou não pertence a você.' });
      }
    }

    const novoStatus = agente.status === 'active' ? 'inactive' : 'active';
    const publicStatus = novoStatus === 'active' ? 'active' : 'paused';
    const now = new Date().toISOString();

    // Trava de assinatura ao LIGAR: só planos ativos reativam agentes.
    // Desligar é sempre permitido. Em memória (dev/testes) a trava não aplica.
    if (novoStatus === 'active' && !usingMemory && supabase) {
      const { active, reason } = await hasActiveSubscription(userId);
      if (!active) {
        const messages = {
          sem_plano: 'Você não tem um plano ativo. Assine o Essencial ou Profissional para ligar agentes.',
          cancelado: 'Sua assinatura foi cancelada. Reative o plano para ligar agentes.',
          vencido: 'Sua assinatura expirou. Renove o plano para ligar agentes.',
          inativo: 'Sua assinatura está inativa. Regularize o plano para ligar agentes.',
        };
        return responder(res, 403, {
          error: messages[reason] || 'Assinatura inativa. Regularize o plano para ligar agentes.',
          reason,
          plans: listPlans(),
        });
      }
    }

    if (usingMemory) {
      memoryUpdate(userId, agentId, { status: novoStatus, updated_at: now });
    } else {
      const { error: updError } = await supabase
        .from('agents')
        .update({ status: novoStatus, updated_at: now })
        .eq('id', agentId)
        .eq('seller_id', userId);
      if (updError) return responder(res, 400, { error: updError.message });
    }

    // Sincroniza status no public_attendances para o link público refletir.
    // Se a publicação não existe (ex: agente criado antes desta correção), cria uma nova.
    try {
      await updatePublicationData(agente.slug, userId, (pub) => ({
        ...pub,
        status: publicStatus,
        updated_at: now,
      }));
    } catch (syncErr) {
      if (syncErr?.statusCode === 404) {
        // Publicação não existe: cria do zero com o status atual do agente.
        try {
          await savePublication({
            slug: agente.slug,
            seller_id: userId,
            status: publicStatus,
            mode: 'autonomous',
            product_name: agente.product_name,
            checkout_link: agente.checkout_link,
            price_cents: agente.price_cents,
            initial_greeting: agente.initial_greeting,
            description: agente.description || '',
            benefits: agente.benefits || [],
            updated_at: now,
          });
        } catch (createErr) {
          console.error('[AgentsAPI] Falha ao criar publicação no toggle:', createErr?.message);
          return responder(res, 503, {
            error: 'Não foi possível publicar o atendimento público. Tente novamente.',
            detail: createErr?.message || String(createErr),
          });
        }
      } else {
        console.error('[AgentsAPI] Falha ao sincronizar status público:', syncErr?.message);
        return responder(res, 503, {
          error: 'Não foi possível atualizar o status do atendimento público.',
          detail: syncErr?.message || String(syncErr),
        });
      }
    }

    return responder(res, 200, {
      status: novoStatus,
      message: novoStatus === 'active' ? 'Agente ligado.' : 'Agente desligado.',
    });
  }

  /* ========================================================================
     DELETE /api/agents/:id — exclui agente (só se não houver pedidos)
     ======================================================================== */
  if (req.method === 'DELETE' && agentId && !action) {
    let agente;
    if (usingMemory) {
      agente = memoryFind(userId, agentId);
      if (!agente || agente.seller_id !== userId) {
        return responder(res, 404, { error: 'Agente não encontrado ou não pertence a você.' });
      }
    } else {
      const { data } = await supabase
        .from('agents')
        .select('id, seller_id')
        .eq('id', agentId)
        .eq('seller_id', userId)
        .single();
      agente = data;
      if (!agente) {
        return responder(res, 404, { error: 'Agente não encontrado ou não pertence a você.' });
      }
    }

    // Verifica se há pedidos vinculados
    if (!usingMemory) {
      const { count: pedidosCount } = await supabase
        .from('orders')
        .select('id', { count: 'exact', head: true })
        .eq('agent_id', agentId);
      if ((pedidosCount || 0) > 0) {
        return responder(res, 400, {
          error: 'Não é possível excluir este agente: existem pedidos vinculados a ele.',
        });
      }
    }

    // Remove a publicação associada ao link público, se existir.
    if (!usingMemory) {
      const { data: agenteParaRemover } = await supabase
        .from('agents')
        .select('slug')
        .eq('id', agentId)
        .eq('seller_id', userId)
        .single();
      if (agenteParaRemover?.slug) {
        try {
          await supabase.from('public_attendances').delete().eq('slug', agenteParaRemover.slug);
        } catch {
          // Ignora falha ao remover publicação; o agente ainda será excluído.
        }
      }

      const { error: delError } = await supabase
        .from('agents')
        .delete()
        .eq('id', agentId)
        .eq('seller_id', userId);
      if (delError) return responder(res, 400, { error: delError.message });
    } else {
      const agenteParaRemover = memoryFind(userId, agentId);
      if (agenteParaRemover?.slug) {
        // Remove da memória de publicações se estiver registrada.
        // (getFromMemory não expõe remoção direta; deixa como está.)
      }
      memoryDelete(userId, agentId);
    }

    return responder(res, 200, { message: 'Agente excluído com sucesso.' });
  }

  return responder(res, 404, { error: 'Endpoint não encontrado.' });
}