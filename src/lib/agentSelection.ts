import type { FlowConfig, PaymentConfig } from '../types/index.ts';

export type SelectableAgent = {
  id: string;
  slug: string;
  product_name?: string;
  description?: string;
  benefits?: string[];
  initial_greeting?: string;
  price_cents?: number;
  checkout_link?: string;
  sale_mode?: string;
  status?: string;
};

export function selectedAgentStorageKey(userId: string): string {
  return `x1_selected_agent_slug_${userId}`;
}

export function agentFlowStorageKey(userId: string, slug: string): string {
  return `x1_flow_config_${userId}_${slug}`;
}

export function resolveSelectedSlug(
  persistedSlug: string | null | undefined,
  agents: SelectableAgent[],
  primarySlug: string | null | undefined,
): string {
  if (persistedSlug && agents.some((agent) => agent.slug === persistedSlug)) {
    return persistedSlug;
  }
  if (primarySlug && agents.some((agent) => agent.slug === primarySlug)) {
    return primarySlug;
  }
  return primarySlug || agents[0]?.slug || '';
}

/**
 * A config única do vendedor (seller-config) pertence somente ao agente
 * principal. Salvar outro agente nela sobrescreveria o principal (Legado).
 */
export function shouldSaveSellerConfig(
  selectedSlug: string | null | undefined,
  primarySlug: string | null | undefined,
): boolean {
  return !selectedSlug || !primarySlug || selectedSlug === primarySlug;
}

function formatPrice(priceCents?: number): string {
  if (!priceCents || priceCents <= 0) return '';
  return `R$ ${(priceCents / 100).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function defaultPaymentConfig(agent: SelectableAgent, checkoutLink: string): PaymentConfig {
  if (agent.sale_mode === 'direct') {
    return {
      enabledMethods: ['pix_manual'],
      defaultMethod: 'pix_manual',
      externalLink: { enabled: false, url: '', deliveryByCheckout: false },
      pixManual: {
        enabled: true,
        keyType: 'email',
        keyValue: '',
        receiverName: '',
        allowProofUpload: true,
      },
      integratedProvider: { enabled: false, provider: 'generic', status: 'not_configured' },
      delivery: { type: 'digital_file' },
    };
  }
  return {
    enabledMethods: ['external_link'],
    defaultMethod: 'external_link',
    externalLink: { enabled: Boolean(checkoutLink), url: checkoutLink, deliveryByCheckout: false },
    pixManual: {
      enabled: false,
      keyType: 'email',
      keyValue: '',
      receiverName: '',
      allowProofUpload: true,
    },
    integratedProvider: { enabled: false, provider: 'generic', status: 'not_configured' },
    delivery: { type: 'instructions' },
  };
}

/**
 * Reconstrói o flow editável de um agente a partir do registro em `agents`
 * + snapshot publicado dele. Não herda produto/pagamento/atendente do flow
 * principal: misturar os dois foi exatamente o defeito do painel.
 */
export function flowFromAgentSnapshot({
  agent,
  publication,
}: {
  agent: SelectableAgent;
  publication?: Record<string, any> | null;
}): FlowConfig {
  const pub = publication || {};
  const checkoutLink = pub.checkout_link || agent.checkout_link || '';
  const priceCents = Number(pub.price_cents || agent.price_cents) || 0;
  const priceText = pub.price_formatted || formatPrice(priceCents);
  const greeting =
    pub.greeting?.pt || pub.initial_greeting || agent.initial_greeting || 'Olá! Como posso te ajudar?';
  const structuredData = pub.structured_data || {
    product_name: pub.product_name || agent.product_name || '',
    description: pub.description || agent.description || '',
    benefits: Array.isArray(pub.benefits) ? pub.benefits : agent.benefits || [],
    pricing: priceText ? { cash_price: priceText } : undefined,
  };
  const publishedStatus =
    agent.status !== 'active'
      ? 'paused'
      : pub.status === 'paused' || pub.status === 'unpublished'
        ? pub.status
        : 'active';

  const base: FlowConfig = {
    id: `agent-${agent.slug}`,
    name: agent.product_name || agent.slug,
    mode: 'autonomous',
    attendant: {
      name: 'Atendimento Comercial',
      avatarUrl: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?q=80&w=300&auto=format&fit=crop',
      verifiedBadge: true,
      isBusinessAccount: true,
      statusType: 'online',
      lastSeenTime: 'hoje',
      description: 'Atendimento virtual comercial',
    },
    startNodeId: 'node_1_greeting',
    nodes: {
      node_1_greeting: {
        id: 'node_1_greeting',
        type: 'text',
        content: { pt: greeting, en: greeting, es: greeting },
      },
    },
  };
  return {
    ...base,
    id: `agent-${agent.slug}`,
    name: agent.product_name || pub.product_name || agent.slug,
    mode: pub.mode === 'funnel' ? 'funnel' : 'autonomous',
    autonomous_prompt: pub.raw_text || `Você vende ${pub.product_name || agent.product_name || 'este produto'}. ${pub.description || agent.description || greeting}`,
    autonomous_product_name: pub.product_name || agent.product_name || '',
    autonomous_product_price: priceText,
    autonomous_checkout_link: checkoutLink,
    agent_additional_instructions: pub.raw_text ? '' : pub.description || agent.description || greeting,
    agent_structured_data: structuredData,
    agent_active_config: pub.raw_text
      ? {
          version: 1,
          product_name: pub.product_name || agent.product_name || '',
          raw_text: pub.raw_text,
          checkout_link: checkoutLink,
          structured_data: structuredData,
        }
      : undefined,
    agent_media_library: Array.isArray(pub.agent_media_library) ? pub.agent_media_library : [],
    attendant: pub.attendant
      ? { ...base.attendant, ...pub.attendant }
      : { ...base.attendant, name: 'Atendimento Comercial' },
    public_slug: agent.slug,
    published_status: publishedStatus,
    payment_config: pub.payment_config || defaultPaymentConfig(agent, checkoutLink),
    startNodeId: pub.funnel?.startNodeId || base.startNodeId,
    nodes: pub.funnel?.nodes || {
      ...base.nodes,
      [base.startNodeId]: {
        ...base.nodes[base.startNodeId],
        content: { pt: greeting, en: greeting, es: greeting },
      },
    },
  };
}
