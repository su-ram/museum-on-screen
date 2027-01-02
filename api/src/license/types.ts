/** A row of `artworks` as the license check reads it. */
export interface CheckArtwork {
  id: string;
  museum: string;
  external_id: string;
  title: string;
  artist: string;
  license: string;
  source_url: string;
}

export type Status = "open" | "closed" | "missing" | "failed";
export interface Verdict { status: Status; /** What the source says now (closed), or why we could not tell (failed). */ value?: string }

export interface CheckContext {
  env: Record<string, string | undefined>;
  /** Wait before the first retry; tests make it tiny. */
  baseDelayMs?: number;
}

/**
 * One museum's check. Gets that museum's artworks and returns a verdict per `external_id`.
 * An id left out counts as `failed`; throwing fails the whole museum.
 */
export type Checker = (artworks: CheckArtwork[], ctx: CheckContext) => Promise<Map<string, Verdict>>;

/** A museum-wide problem with a message that is safe to print (no URL, no key). */
export class MuseumError extends Error {}
