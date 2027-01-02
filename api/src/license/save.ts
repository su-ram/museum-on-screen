import type { Db } from "./db.js";
import type { CheckRun, Finding } from "./check.js";
import type { CheckArtwork } from "./types.js";

export interface SaveStats { new: number; continuing: number; ended: number }
interface Unresolved { id: string; external_id: string; status: string }

/**
 * Writes one run into `license.runs` and `license.findings`, all in one transaction (nothing stays if anything fails).
 * Museums that ended with an error or that look suspicious are not touched at all. Each museum takes a fixed
 * number of queries, however many artworks it has. Sets `new` on every finding of the run.
 * Returns the counts of saved museums only.
 */
export async function saveRun(db: Db, run: CheckRun, read: CheckArtwork[], terms: unknown[] = []): Promise<Record<string, SaveStats>> {
  const { report } = run;
  for (const f of report.findings) f.new = false;
  const stats: Record<string, SaveStats> = {};
  await db.query("begin");
  try {
    const made = await db.query(
      "insert into license.runs (started_at, finished_at, museums, terms) values ($1, $2, $3::jsonb, $4::jsonb) returning id",
      [report.startedAt, report.finishedAt, JSON.stringify(report.museums), JSON.stringify(terms)]);
    const runId = String(made.rows[0].id);

    for (const [museum, s] of Object.entries(report.museums)) {
      if (s.error || s.suspicious) continue;
      const now = report.findings.filter((f) => f.museum === museum);
      const present = new Set<string>();
      for (const a of read) if (a.museum === museum) present.add(a.external_id);
      const open = run.open.get(museum) ?? new Set<string>();
      const seen = new Map<string, Finding>(now.map((f) => [f.external_id, f]));

      const { rows } = await db.query(
        "select id, external_id, status, artwork_id from license.findings where museum = $1 and resolved_at is null", [museum]);
      const old = new Map<string, Unresolved & { artwork_id: string | null }>(rows.map((r) => [r.external_id, r]));

      const end: string[] = [], keep: { id: string; f: Finding }[] = [], add: Finding[] = [];
      for (const [ext, o] of old) {
        const f = seen.get(ext);
        if (f && f.status === o.status) keep.push({ id: o.id, f });
        else if (f) end.push(o.id); // closed <-> missing: the old line ends, a new one starts
        else if (open.has(ext)) end.push(o.id); // open again
        else if (o.artwork_id === null && !present.has(ext)) end.push(o.id); // gone from our table
        // failed: stays as it was
      }
      for (const f of now) if (!old.has(f.external_id) || old.get(f.external_id)!.status !== f.status) add.push(f);

      if (end.length) await db.query("update license.findings set resolved_at = now() where id = any($1::bigint[])", [end]);
      if (add.length) {
        await db.query(
          `insert into license.findings (museum, external_id, artwork_id, title, artist, source_url, status, source_value, first_run_id, last_run_id)
           select $1, u.external_id, u.artwork_id, u.title, u.artist, u.source_url, u.status, u.source_value, $2::bigint, $2::bigint
           from unnest($3::text[], $4::uuid[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[])
             as u(external_id, artwork_id, title, artist, source_url, status, source_value)`,
          [museum, runId, ...columns(add)]);
        for (const f of add) f.new = true;
      }
      if (keep.length) {
        const fs = keep.map((k) => k.f);
        await db.query(
          `update license.findings f set last_run_id = $1::bigint, artwork_id = u.artwork_id, title = u.title, artist = u.artist,
             source_url = u.source_url, source_value = u.source_value
           from unnest($2::bigint[], $3::uuid[], $4::text[], $5::text[], $6::text[], $7::text[]) as u(id, artwork_id, title, artist, source_url, source_value)
           where f.id = u.id`,
          [runId, keep.map((k) => k.id), fs.map((f) => f.id), fs.map((f) => f.title), fs.map((f) => f.artist), fs.map((f) => f.source_url), fs.map((f) => f.value)]);
      }
      stats[museum] = { new: add.length, continuing: keep.length, ended: end.length };
    }
    await db.query("commit");
  } catch (e) {
    for (const f of report.findings) f.new = null;
    await db.query("rollback").catch(() => {});
    throw e;
  }
  return stats;
}

/** Column arrays for `unnest`: external_id, artwork_id, title, artist, source_url, status, source_value. */
const columns = (fs: Finding[]) => [
  fs.map((f) => f.external_id), fs.map((f) => f.id), fs.map((f) => f.title), fs.map((f) => f.artist),
  fs.map((f) => f.source_url), fs.map((f) => f.status), fs.map((f) => f.value),
];

/** Numbers only, for the public run log. */
export function saveLines(r: CheckRun["report"], stats: Record<string, SaveStats>): string[] {
  return Object.keys(r.museums).map((m) => {
    const s = stats[m];
    return s ? `${m}: 저장 새로 ${s.new}, 계속 ${s.continuing}, 끝남 ${s.ended}` : `${m}: 저장하지 않음 (${r.museums[m]!.error ? "오류" : "이상 신호"})`;
  });
}
