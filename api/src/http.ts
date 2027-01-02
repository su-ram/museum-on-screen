const UA = "museum-on-screen/0.1";

export interface JsonOptions {
  /** Extra tries after the first one. */
  retries?: number;
  /** Per try, including reading the body. */
  timeoutMs?: number;
  headers?: Record<string, string>;
  /** Runs before every try, retries included, e.g. to keep to a museum's request rate. */
  throttle?: () => Promise<void>;
  /** First wait between tries; doubles each time. */
  baseDelayMs?: number;
}

/** Wait before trying again: what the museum asked for (Retry-After) or exponential backoff, plus up to half as much again. */
export function retryDelay(attempt: number, retryAfter: string | null, baseMs: number, now = Date.now(), random = Math.random()): number {
  let wait = baseMs * 2 ** attempt;
  if (retryAfter) {
    const asked = /^\d+$/.test(retryAfter.trim()) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - now;
    if (asked > wait) wait = asked;
  }
  return Math.min(Math.round(wait * (1 + random / 2)), MAX_WAIT_MS);
}
const MAX_WAIT_MS = 5 * 60_000; // a longer Retry-After isn't worth holding the whole run for

/** GET JSON with a time limit per try. Retries dropped connections, timeouts, 429 and 5xx; other statuses fail at once. */
export async function getJson<T>(url: string, { retries = 2, timeoutMs = 30_000, headers, throttle, baseDelayMs = 500 }: JsonOptions = {}): Promise<T> {
  const where = url.split("?")[0]; // query strings are long and repeat the request settings
  for (let attempt = 0; ; attempt++) {
    await throttle?.();
    let reason: string | undefined;
    let status: number | undefined;
    let retryAfter: string | null = null;
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": UA, "AIC-User-Agent": UA, ...headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) return (await res.json()) as T;
      await res.body?.cancel();
      reason = `HTTP ${res.status}`;
      status = res.status;
      if (res.status !== 429 && res.status < 500) throw new PermanentError(`${reason} for ${where}`, res.status);
      retryAfter = res.headers.get("retry-after");
    } catch (e) {
      if (e instanceof PermanentError) throw e;
      const err = e as Error & { cause?: { code?: string } };
      reason ??= err.name === "TimeoutError" ? `timeout after ${timeoutMs}ms` : (err.cause?.code ?? err.message);
    }
    if (attempt >= retries) throw new HttpError(`${reason} for ${where} (${attempt + 1} tries)`, status);
    await new Promise((r) => setTimeout(r, retryDelay(attempt, retryAfter, baseDelayMs)));
  }
}
/** Failed request. `status` is the last HTTP status, if the server answered at all (so callers can tell 404 from a timeout). */
export class HttpError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}
class PermanentError extends HttpError {}

/** Run `fn` over items with bounded concurrency, preserving order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        out[idx] = await fn(items[idx]!);
      }
    }),
  );
  return out;
}
