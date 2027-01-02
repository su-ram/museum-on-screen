import { HttpError, getJson as rawGetJson, mapLimit, type JsonOptions } from "../http.js";
import { MuseumError, type CheckArtwork, type CheckContext, type Verdict } from "./types.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
export const arr = (x: any): any[] => (x == null ? [] : Array.isArray(x) ? x : [x]);

export function requireKey(ctx: CheckContext, name: string): string {
  const key = ctx.env[name];
  if (!key) throw new MuseumError(`키 없음(${name})`);
  return key;
}

/** Spaces calls at least `perSecond` apart, also when several run at once. */
export function rateGate(perSecond: number): () => Promise<void> {
  const gap = 1000 / perSecond;
  let next = 0;
  return async () => {
    const now = Date.now();
    const at = Math.max(now, next);
    next = at + gap;
    if (at > now) await new Promise((r) => setTimeout(r, at - now));
  };
}

export const statusOf = (e: unknown): number | undefined => (e instanceof HttpError ? e.status : undefined);

/** Short reason for a failed check: never the URL or the message, which may carry a key. */
export function errorKind(e: unknown): string {
  if (e instanceof MuseumError) return e.message;
  const s = statusOf(e);
  return s ? `HTTP ${s}` : "접속 실패 또는 시간 초과";
}

/** Runs one lookup: 404 is `missing`, any other trouble is `failed` (never closed/missing). */
export async function lookup(fn: () => Promise<Verdict>): Promise<Verdict> {
  try { return await fn(); }
  catch (e) { return statusOf(e) === 404 ? { status: "missing" } : { status: "failed", value: errorKind(e) }; }
}

/**
 * Takes what a bulk list confirmed as open, then asks about every other artwork one by one.
 * Not being listed settles nothing by itself.
 */
export async function confirm(
  artworks: CheckArtwork[], listedOpen: Set<string>, single: (a: CheckArtwork) => Promise<Verdict>, concurrency: number,
): Promise<Map<string, Verdict>> {
  const out = new Map<string, Verdict>();
  const rest: CheckArtwork[] = [];
  for (const a of artworks) (listedOpen.has(a.external_id) ? out.set(a.external_id, { status: "open" }) : rest.push(a));
  const verdicts = await mapLimit(rest, concurrency, (a) => lookup(() => single(a)));
  rest.forEach((a, i) => out.set(a.external_id, verdicts[i]!));
  return out;
}

let baseDelayMs: number | undefined;
/** Tests shorten the wait between retries. */
export const setRetryDelay = (ms: number | undefined) => { baseDelayMs = ms; };
/** `getJson` for the checks, with the retry wait the run was set up with. */
export const getJson = <T>(url: string, opts: JsonOptions = {}) => rawGetJson<T>(url, { baseDelayMs, ...opts });
