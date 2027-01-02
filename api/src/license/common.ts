import { AsyncLocalStorage } from "node:async_hooks";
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

/** A run of this many failed lookups in a row means the museum's server is stuck. */
export const MAX_CONSECUTIVE_FAILURES = 20;
/** One museum gets this long in total. */
export const MUSEUM_TIME_LIMIT_MS = 40 * 60_000;
export const STUCK = "서버가 멈춘 것으로 보임";
export const TIMED_OUT = "시간 초과";

/** Thrown instead of making a request once the museum was given up on. */
export class StopError extends MuseumError {}

/**
 * Keeps one museum's run from dragging on: stops asking after a streak of failed lookups or when the time is up.
 * `stopped` says why (the first reason wins). 404 is an answer, not a failure.
 */
export class Guard {
  stopped?: string;
  private streak = 0;
  constructor(private readonly deadline = Infinity, private readonly maxStreak = Infinity) {}
  /** Throws `StopError` if no new request should be made. */
  ensure(): void {
    if (!this.stopped && Date.now() >= this.deadline) this.stopped = TIMED_OUT;
    if (this.stopped) throw new StopError(this.stopped);
  }
  /** One lookup (retries included) counts once toward the streak. */
  async run<T>(fn: () => Promise<T>): Promise<T> {
    this.ensure();
    try {
      const v = await fn();
      this.streak = 0;
      return v;
    } catch (e) {
      if (e instanceof MuseumError) throw e;
      if (statusOf(e) === 404) this.streak = 0;
      else if (++this.streak >= this.maxStreak) this.stopped ??= STUCK;
      throw e;
    }
  }
}
/** The museum being checked; each museum runs in its own async context so they can run side by side. */
export const guardStore = new AsyncLocalStorage<Guard>();
export const currentGuard = (): Guard => guardStore.getStore() ?? new Guard();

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
  const guard = currentGuard();
  const verdicts = await mapLimit(rest, concurrency, (a) => lookup(() => guard.run(() => single(a))));
  rest.forEach((a, i) => out.set(a.external_id, verdicts[i]!));
  return out;
}

let baseDelayMs: number | undefined;
/** Tests shorten the wait between retries. */
export const setRetryDelay = (ms: number | undefined) => { baseDelayMs = ms; };
/** `getJson` for the checks, with the retry wait the run was set up with. */
export const getJson = <T>(url: string, opts: JsonOptions = {}) => {
  currentGuard().ensure();
  return rawGetJson<T>(url, { baseDelayMs, ...opts });
};
