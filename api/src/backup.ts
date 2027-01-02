/**
 * Backs up `artworks` and `wallpapers` through the Supabase API, with the keys already in api/.env.
 * Needs no database password or pg_dump. Only reads the database.
 *
 *   npm run backup          # writes ../backups/museum-<date>/
 *
 * Restore it into an empty database with scripts/restore-db.sh (see docs/backup.md).
 */
import { once } from "node:events";
import { createWriteStream, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { finished } from "node:stream/promises";
import { createGzip } from "node:zlib";
import { adminClient } from "./supabase.js";

const supabase = adminClient();
const stamp = new Date().toLocaleString("sv-SE").replace(/[-:]/g, "").replace(" ", "-");
const dir = `../backups/museum-${stamp}`;
const part = `${dir}.part`; // renamed at the end, so an interrupted backup can't be mistaken for a complete one
mkdirSync(part, { recursive: true, mode: 0o700 });

type Answer<T> = { data: T; error: { message: string } | null; count?: number | null };
async function ask<T>(what: string, query: () => PromiseLike<Answer<T>>): Promise<Answer<T>> {
  for (let attempt = 0; ; attempt++) {
    const res = await query();
    if (!res.error) return res;
    if (attempt >= 4) throw new Error(`${what}: ${res.error.message}`);
    await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
  }
}

interface Row { id: string; museum?: string }

/** Writes every row as one JSON line, walking the table in id order. Returns the rows per museum, if it has one. */
async function dump(table: string) {
  const gz = createGzip();
  const file = gz.pipe(createWriteStream(`${part}/${table}.ndjson.gz`, { mode: 0o600 }));
  const museums = new Map<string, number>();
  let total = 0;
  for (let last: string | null = null; ; ) {
    const { data }: Answer<Row[]> = await ask(`${table} after ${last ?? "start"}`, () => {
      const q = supabase.from(table).select("*").order("id").limit(1000);
      return (last ? q.gt("id", last) : q) as unknown as PromiseLike<Answer<Row[]>>;
    });
    if (!data.length) break; // not "a short page": the server may cap pages below 1000
    if (!gz.write(data.map((r) => JSON.stringify(r) + "\n").join(""))) await once(gz, "drain");
    for (const r of data) if (r.museum) museums.set(r.museum, (museums.get(r.museum) ?? 0) + 1);
    total += data.length;
    last = data.at(-1)!.id;
    if (total % 20_000 === 0) console.log(`${table}: ${total}`);
  }
  gz.end();
  await finished(file);
  const { count } = await ask(`count ${table}`, () =>
    supabase.from(table).select("id", { count: "exact", head: true }) as unknown as PromiseLike<Answer<null>>);
  if (count !== total) throw new Error(`${table}: read ${total} rows but the database has ${count}. Is an ingest running? Try again after it.`);
  return { total, museums };
}

const artworks = await dump("artworks");
const wallpapers = await dump("wallpapers");
// Same lines and order as scripts/db-counts.sql, which the restore compares with.
const counts = [
  ...[...artworks.museums].map(([m, n]) => `artworks ${m} ${n}`),
  `artworks 전체 ${artworks.total}`,
  `wallpapers 전체 ${wallpapers.total}`,
].sort().join("\n") + "\n";
writeFileSync(`${part}/counts`, counts, { mode: 0o600 });
renameSync(part, dir);
console.log(`${counts}저장했습니다: ${dir.slice(3)}`);
process.exit(0);
