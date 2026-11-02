// In-memory sliding window rate limiter
const rateLimitMap = new Map();

/**
 * Checks if a key (IP or UserId) exceeded max requests within the window
 * @param {string} key - Unique identifier (IP, userId, etc.)
 * @param {number} maxRequests - Max requests allowed in window (default 20)
 * @param {number} windowMs - Window duration in milliseconds (default 60000 = 1 minute)
 * @returns {{ allowed: boolean, remaining: number, resetInSeconds: number }}
 */
export function checkRateLimit(key, maxRequests = 20, windowMs = 60000) {
  const now = Date.now();
  const record = rateLimitMap.get(key);

  if (!record || now > record.resetAt) {
    rateLimitMap.set(key, {
      count: 1,
      resetAt: now + windowMs,
    });
    return {
      allowed: true,
      remaining: maxRequests - 1,
      resetInSeconds: Math.ceil(windowMs / 1000),
    };
  }

  if (record.count >= maxRequests) {
    return {
      allowed: false,
      remaining: 0,
      resetInSeconds: Math.ceil((record.resetAt - now) / 1000),
    };
  }

  record.count += 1;
  return {
    allowed: true,
    remaining: maxRequests - record.count,
    resetInSeconds: Math.ceil((record.resetAt - now) / 1000),
  };
}

