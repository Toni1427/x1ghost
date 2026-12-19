import type { BuyerSessionMessage, SupportedLanguage } from '../types/index.ts';

export interface BuyerSessionData {
  sessionId: string;
  slug: string;
  createdAt: string;
  updatedAt: string;
  language: SupportedLanguage;
  messages: BuyerSessionMessage[];
  processedMsgIds: string[];
  activeOrder?: Record<string, any> | null;
}

const SESSION_PREFIX = 'x1_buyer_session_';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

// In-memory store for server-side / test execution environments
const serverMemoryStore = new Map<string, BuyerSessionData>();

/**
 * Generate a cryptographically random UUID v4 or random hex string
 */
export const generateSecureId = (prefix: string = 'sess'): string => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  const rand = Math.random().toString(36).substring(2, 10);
  const time = Date.now().toString(36);
  return `${prefix}_${time}_${rand}`;
};

/**
 * Get existing buyer session or create a new anonymous session for a given slug
 */
export const getOrCreateBuyerSession = (slug: string, initialLang: SupportedLanguage = 'pt'): BuyerSessionData => {
  const key = `${SESSION_PREFIX}${slug}`;

  // 1. Browser Environment (sessionStorage / localStorage)
  if (typeof window !== 'undefined') {
    try {
      const raw = sessionStorage.getItem(key) || localStorage.getItem(key);
      if (raw) {
        const parsed: BuyerSessionData = JSON.parse(raw);
        const age = Date.now() - new Date(parsed.createdAt).getTime();
        if (age < SESSION_TTL_MS && parsed.slug === slug) {
          return parsed;
        }
      }
    } catch (e) {
      console.warn('[BuyerSession] Error restoring session:', e);
    }
  } else {
    // 2. Server/Node.js Environment (serverMemoryStore)
    if (serverMemoryStore.has(key)) {
      const stored = serverMemoryStore.get(key)!;
      const age = Date.now() - new Date(stored.createdAt).getTime();
      if (age < SESSION_TTL_MS && stored.slug === slug) {
        return stored;
      }
    }
  }

  // Create new fresh anonymous session
  const newSession: BuyerSessionData = {
    sessionId: generateSecureId('buyer'),
    slug,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    language: initialLang,
    messages: [],
    processedMsgIds: [],
  };

  saveBuyerSession(newSession);
  return newSession;
};

/**
 * Save current session state into storage
 */
export const saveBuyerSession = (session: BuyerSessionData): void => {
  const key = `${SESSION_PREFIX}${session.slug}`;
  const updated: BuyerSessionData = {
    ...session,
    updatedAt: new Date().toISOString(),
    processedMsgIds: session.processedMsgIds.slice(-100),
  };

  if (typeof window !== 'undefined') {
    try {
      const json = JSON.stringify(updated);
      sessionStorage.setItem(key, json);
      localStorage.setItem(key, json);
    } catch (e) {
      console.warn('[BuyerSession] Error saving session:', e);
    }
  } else {
    serverMemoryStore.set(key, updated);
  }
};

/**
 * Appends a message to the buyer's session
 */
export const appendBuyerMessage = (slug: string, message: BuyerSessionMessage): BuyerSessionData => {
  const session = getOrCreateBuyerSession(slug);
  const exists = session.messages.some(
    (m) => m.id === message.id || (message.clientMsgId && m.clientMsgId === message.clientMsgId)
  );

  if (!exists) {
    session.messages.push(message);
    if (message.clientMsgId && !session.processedMsgIds.includes(message.clientMsgId)) {
      session.processedMsgIds.push(message.clientMsgId);
    }
    saveBuyerSession(session);
  }

  return session;
};

/**
 * Checks if a message with this clientMsgId has already been sent or processed (Idempotency)
 */
export const isMessageProcessed = (slug: string, clientMsgId?: string): boolean => {
  if (!clientMsgId) return false;
  const session = getOrCreateBuyerSession(slug);
  return (
    session.processedMsgIds.includes(clientMsgId) ||
    session.messages.some((m) => m.clientMsgId === clientMsgId)
  );
};

/**
 * Clears the session for a clean restart (Nova conversa)
 */
export const resetBuyerSession = (slug: string, newLang: SupportedLanguage = 'pt'): BuyerSessionData => {
  const key = `${SESSION_PREFIX}${slug}`;
  if (typeof window !== 'undefined') {
    sessionStorage.removeItem(key);
    localStorage.removeItem(key);
  } else {
    serverMemoryStore.delete(key);
  }
  return getOrCreateBuyerSession(slug, newLang);
};

export const saveBuyerActiveOrder = (slug: string, order: Record<string, any> | null): void => {
  const session = getOrCreateBuyerSession(slug);
  // Não guarda o link do arquivo: ele é buscado de novo no status autorizado.
  const safe = order ? { ...order, deliveryPayload: undefined } : null;
  session.activeOrder = safe;
  saveBuyerSession(session);
};
export const loadBuyerActiveOrder = (slug: string): Record<string, any> | null => getOrCreateBuyerSession(slug).activeOrder || null;
