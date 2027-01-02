import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { mapLimit } from "./http.js";

interface Entry { reason: string; at: string }

/** Artworks a museum's API didn't give us, kept in a JSON file as { museum: { id: { reason, at } } } so they can be fetched again. */
export class FailureLog {
  private data: Record<string, Record<string, Entry>>;
  constructor(private path: string, private readOnly = false) {
    this.data = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  }
  ids(museum: string): string[] {
    return Object.keys(this.data[museum] ?? {});
  }
  add(museum: string, id: string, reason: string) {
    (this.data[museum] ??= {})[id] = { reason, at: new Date().toISOString() };
  }
  remove(museum: string, id: string) {
    delete this.data[museum]?.[id];
  }
  save() {
    if (this.readOnly) return;
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(this.data, null, 1));
  }
}

/**
 * Fetches each id and hands the ones that worked to `store`. The log is updated only after storing, so an id
 * that failed before is cleared once its artwork is really saved.
 */
export async function fetchEach<T>(
  log: FailureLog, museum: string, ids: string[], concurrency: number,
  get: (id: string) => Promise<T>, store: (got: T[]) => Promise<void>,
) {
  const failed = new Map<string, string>();
  const got = await mapLimit(ids, concurrency, async (id) => {
    try { return [await get(id)]; } catch (e) { failed.set(id, (e as Error).message); return []; }
  });
  await store(got.flat(1) as T[]);
  for (const id of ids) {
    const reason = failed.get(id);
    if (reason) log.add(museum, id, reason); else log.remove(museum, id);
  }
  log.save();
}
