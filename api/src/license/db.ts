import pg from "pg";
import type { CheckArtwork } from "./types.js";

/** All the license check needs from a database: tests hand in a fake. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface Db { query(text: string, params?: unknown[]): Promise<{ rows: any[] }> }
export interface OpenDb extends Db { close(): Promise<void> }

const PAGE = 1000;
export const URL_VAR = "LICENSE_DATABASE_URL";

/** A database problem named by kind only: never the address, the account, the password or what the server said. */
export class LicenseDbError extends Error {}

/** Short, safe text for any error that came out of talking to the database. */
export function dbErrorKind(e: unknown): string {
  if (e instanceof LicenseDbError) return e.message;
  const err = e as { code?: unknown; severity?: unknown } | null;
  const code = typeof err?.code === "string" ? err.code : "";
  if (typeof err?.severity === "string" && /^[0-9A-Z]{5}$/.test(code)) {
    if (code === "28P01" || code === "28000") return "인증 실패";
    if (code === "42501") return "권한 없음";
    if (code.startsWith("08")) return "접속 실패";
    return `그 밖(SQLSTATE ${code})`;
  }
  return "접속 실패";
}

const LOCAL = new Set(["localhost", "127.0.0.1"]);

/** Connection settings from the address. The address itself is never passed on as text, so nothing in it can loosen the TLS check. */
export function connectionConfig(env: Record<string, string | undefined>): pg.ClientConfig {
  const raw = env[URL_VAR];
  if (!raw) throw new LicenseDbError(`설정 없음(${URL_VAR})`);
  let u: URL;
  try { u = new URL(raw); } catch { throw new LicenseDbError(`설정 오류(${URL_VAR} 형식)`); }
  if (u.protocol !== "postgres:" && u.protocol !== "postgresql:") throw new LicenseDbError(`설정 오류(${URL_VAR} 형식)`);
  const mode = u.searchParams.get("sslmode");
  if (mode === "no-verify" || mode === "disable") throw new LicenseDbError(`설정 오류(sslmode=${mode}는 쓸 수 없음)`);
  const host = u.hostname.replace(/^\[|\]$/g, "");
  return {
    host,
    port: u.port ? Number(u.port) : 5432,
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.slice(1)) || undefined,
    ssl: LOCAL.has(host) ? false : true,
    connectionTimeoutMillis: 20_000,
  };
}

/** One connection as `license_checker`. Close it when done: the check runs long, so it does not hold one open. */
export async function openDb(env: Record<string, string | undefined>): Promise<OpenDb> {
  const client = new pg.Client(connectionConfig(env));
  client.on("error", () => { /* surfaces on the next query */ });
  try { await client.connect(); }
  catch (e) { await client.end().catch(() => {}); throw e; }
  return { query: (text, params) => client.query(text, params), close: () => client.end() };
}

const SELECT = `select id, museum, external_id, title, artist, license, source_url from public.artworks
  where ($1::uuid is null or id > $1::uuid)
    and ($2::text[] is null or museum = any($2::text[]))
    and ($3::text[] is null or museum <> all($3::text[]))
  order by id limit ${PAGE}`;

/**
 * Every artwork, paged by `id` (`id > last`, never offset), 1,000 at a time.
 * `museums` narrows it; without it everything but the skipped museums is read.
 */
export async function readArtworks(db: Db, museums: string[], skip: string[]): Promise<CheckArtwork[]> {
  const out: CheckArtwork[] = [];
  let last: string | null = null;
  for (;;) {
    const { rows } = await db.query(SELECT, [last, museums.length ? museums : null, !museums.length && skip.length ? skip : null]);
    out.push(...(rows as CheckArtwork[]));
    if (rows.length < PAGE) return out;
    last = rows[rows.length - 1].id;
  }
}
