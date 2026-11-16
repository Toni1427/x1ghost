interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function getChatSimulatorStorageKey(
  userId: string | undefined,
  flowId: string
) {
  return `x1_chat_simulator_v1:${encodeURIComponent(userId || 'local')}:${encodeURIComponent(flowId)}`;
}

function getBrowserStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch (error) {
    console.warn('[ChatSimulator] Local storage is unavailable:', error);
    return null;
  }
}

export function loadChatSimulatorSession<T>(
  key: string,
  storage: StorageLike | null = getBrowserStorage()
): T | null {
  if (!storage) return null;

  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.version === 1 && parsed.state && typeof parsed.state === 'object'
      ? parsed.state as T
      : null;
  } catch (error) {
    console.warn('[ChatSimulator] Could not restore the simulator session:', error);
    return null;
  }
}

export function saveChatSimulatorSession<T>(
  key: string,
  state: T,
  storage: StorageLike | null = getBrowserStorage()
) {
  if (!storage) return;

  try {
    storage.setItem(key, JSON.stringify({ version: 1, state }));
  } catch (error) {
    console.warn('[ChatSimulator] Could not save the simulator session:', error);
  }
}

export function clearChatSimulatorSession(
  key: string,
  storage: StorageLike | null = getBrowserStorage()
) {
  if (!storage) return;

  try {
    storage.removeItem(key);
  } catch (error) {
    console.warn('[ChatSimulator] Could not clear the simulator session:', error);
  }
}
