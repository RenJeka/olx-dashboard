// Лічильник «не більше limit за windowMs» у пам'яті процесу (сервер один, користувач один).

export interface RateLimiter {
  /** true — виклик дозволено й пораховано; false — ліміт вікна вичерпано. */
  take(): boolean;
}

export function createRateLimiter({ limit, windowMs }: { limit: number; windowMs: number }): RateLimiter {
  let windowStart = 0;
  let used = 0;
  return {
    take() {
      const now = Date.now();
      if (now - windowStart >= windowMs) {
        windowStart = now;
        used = 0;
      }
      if (used >= limit) return false;
      used += 1;
      return true;
    },
  };
}
