import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { validateBackendPaymentUrl, extractStructuredProductInfo } from './extractorService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, '../data');
const AGENTS_FILE = path.join(DATA_DIR, 'agents.json');

const CLERK_API_BASE = 'https://api.clerk.com/v1';

export const DEFAULT_AUTONOMOUS_PROMPT = '';
export const DEFAULT_AUTONOMOUS_PRODUCT_NAME = 'Meu Produto';
export const DEFAULT_AUTONOMOUS_PRODUCT_PRICE = '';
export const DEFAULT_AUTONOMOUS_CHECKOUT_LINK = '';

function ensureDataFile() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (!fs.existsSync(AGENTS_FILE)) {
      fs.writeFileSync(AGENTS_FILE, JSON.stringify({}, null, 2), 'utf-8');
    }
  } catch (err) {
    console.warn('[AgentRepository] Could not initialize local data file:', err.message);
  }
}

function readAllAgents() {
  ensureDataFile();
  try {
    if (fs.existsSync(AGENTS_FILE)) {
      const content = fs.readFileSync(AGENTS_FILE, 'utf-8');
      return JSON.parse(content || '{}');
    }
  } catch (err) {
    console.error('[AgentRepository] Error reading agents file:', err.message);
  }
  return {};
}

function writeAllAgents(data) {
  ensureDataFile();
  try {
    fs.writeFileSync(AGENTS_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err) {
    console.error('[AgentRepository] Error writing agents file:', err.message);
  }
}

/**
 * Retrieves agent config strictly isolated by Clerk user_id
 * @param {string} userId - Clerk User ID
 */
export async function getAgentConfig(userId) {
  if (!userId) {
    return {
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
    };
  }

  // 1. Check local file store
  const allAgents = readAllAgents();
  if (allAgents[userId]) {
    const config = allAgents[userId];
    return {
      userId,
      mode: config.mode || 'autonomous',
      autonomous_prompt: config.autonomous_prompt || '',
      autonomous_product_name: config.autonomous_product_name || DEFAULT_AUTONOMOUS_PRODUCT_NAME,
      autonomous_product_price: config.autonomous_product_price || '',
      autonomous_checkout_link: config.autonomous_checkout_link || '',
      flow: config.flow || null,
      version: config.version || 1,
      structured_data: config.structured_data || null,
      validation_status: config.validation_status || 'valid',
      active_config: config.active_config || null,
      updatedAt: config.updatedAt,
    };
  }

  // 2. Fallback to Clerk User Metadata if secret key configured
  const clerkSecret = process.env.CLERK_SECRET_KEY;
  if (clerkSecret) {
    try {
      const res = await fetch(`${CLERK_API_BASE}/users/${userId}`, {
        headers: {
          Authorization: `Bearer ${clerkSecret}`,
          'Content-Type': 'application/json',
        },
      });
      if (res.ok) {
        const userData = await res.json();
        const clerkMeta = userData.public_metadata?.agentConfig;
        if (clerkMeta) {
          const loaded = {
            userId,
            mode: clerkMeta.mode || 'autonomous',
            autonomous_prompt: clerkMeta.autonomous_prompt || '',
            autonomous_product_name: clerkMeta.autonomous_product_name || DEFAULT_AUTONOMOUS_PRODUCT_NAME,
            autonomous_product_price: clerkMeta.autonomous_product_price || '',
            autonomous_checkout_link: clerkMeta.autonomous_checkout_link || '',
            flow: clerkMeta.flow || null,
            version: clerkMeta.version || 1,
            structured_data: clerkMeta.structured_data || null,
            validation_status: clerkMeta.validation_status || 'valid',
            active_config: clerkMeta.active_config || null,
            updatedAt: clerkMeta.updatedAt || new Date().toISOString(),
          };
          allAgents[userId] = loaded;
          writeAllAgents(allAgents);
          return loaded;
        }
      }
    } catch (err) {
      console.warn('[AgentRepository] Could not fetch from Clerk:', err.message);
    }
  }

  // 3. Return initial default config for new tenant
  return {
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
}

/**
 * Saves agent configuration strictly isolated by Clerk user_id
 * @param {string} userId - Clerk User ID
 * @param {object} updates - Agent configuration updates
 */
export async function saveAgentConfig(userId, updates = {}) {
  if (!userId) {
    throw new Error('user_id do Clerk é obrigatório para salvar a configuração do agente.');
  }

  const existing = await getAgentConfig(userId);
  const mode = updates.mode === 'funnel' ? 'funnel' : 'autonomous';

  // Validação segura do link de pagamento
  const rawLink = updates.autonomous_checkout_link ?? existing.autonomous_checkout_link ?? '';
  const urlCheck = validateBackendPaymentUrl(rawLink);
  if (!urlCheck.isValid) {
    throw new Error(urlCheck.error || 'Link de pagamento inválido.');
  }

  const rawPrompt = (updates.autonomous_prompt ?? existing.autonomous_prompt ?? '').trim();
  const prodName = (updates.autonomous_product_name ?? existing.autonomous_product_name ?? DEFAULT_AUTONOMOUS_PRODUCT_NAME).trim();
  const nextVersion = (existing.version || 0) + 1;

  // Extração estruturada e validação
  const extraction = await extractStructuredProductInfo(rawPrompt, prodName, process.env.GOOGLE_API_KEY);

  // Decisão sobre ativação
  const shouldActivate = updates.activate === true || (extraction.validationStatus === 'valid' && !existing.active_config);

  const activeConfig = shouldActivate
    ? {
        version: nextVersion,
        activated_at: new Date().toISOString(),
        product_name: prodName,
        raw_text: rawPrompt,
        checkout_link: urlCheck.cleanUrl,
        structured_data: extraction.structuredData,
        validation_status: extraction.validationStatus,
      }
    : existing.active_config || null;

  const newConfig = {
    userId,
    mode,
    autonomous_prompt: rawPrompt,
    autonomous_product_name: prodName,
    autonomous_product_price: updates.autonomous_product_price ?? existing.autonomous_product_price ?? '',
    autonomous_checkout_link: urlCheck.cleanUrl,
    version: nextVersion,
    structured_data: extraction.structuredData,
    validation_status: extraction.validationStatus,
    conflicts: extraction.conflicts,
    missing_info: extraction.missingInfo,
    active_config: activeConfig,
    flow: updates.flow || existing.flow || null,
    updatedAt: new Date().toISOString(),
  };

  // 1. Save locally
  const allAgents = readAllAgents();
  allAgents[userId] = newConfig;
  writeAllAgents(allAgents);

  // 2. Sync to Clerk user public_metadata
  const clerkSecret = process.env.CLERK_SECRET_KEY;
  if (clerkSecret) {
    try {
      const userRes = await fetch(`${CLERK_API_BASE}/users/${userId}`, {
        headers: {
          Authorization: `Bearer ${clerkSecret}`,
          'Content-Type': 'application/json',
        },
      });
      if (userRes.ok) {
        const u = await userRes.json();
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
      }
    } catch (err) {
      console.warn('[AgentRepository] Clerk metadata sync error:', err.message);
    }
  }

  return newConfig;
}
