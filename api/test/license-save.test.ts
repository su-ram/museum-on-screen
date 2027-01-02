import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { checkAll, screenLines, type CheckRun } from "../src/license/check.js";
import { confirm, getJson, currentGuard } from "../src/license/common.js";
import { connectionConfig, dbErrorKind, readArtworks, type Db } from "../src/license/db.js";
import { saveLines, saveRun } from "../src/license/save.js";
import type { CheckArtwork, Checker, Verdict } from "../src/license/types.js";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const art = (museum: string, external_id: string, extra: Partial<CheckArtwork> = {}): CheckArtwork =>
  ({ id: `${museum}-${external_id}-uuid`, museum, external_id, title: `Title ${external_id}`, artist: "Someone", license: "CC0", source_url: `https://example.org/${external_id}`, ...extra });

/** A checker that answers from a table: "open" | "closed" | "missing" | "failed" (anything missing from it is failed). */
const table = (answers: Record<string, Record<string, Verdict["status"]>>): Record<string, Checker> =>
  Object.fromEntries(Object.entries(answers).map(([m, a]) => [m, async (list) =>
    new Map(list.filter((x) => a[x.external_id]).map((x) => [x.external_id, { status: a[x.external_id]!, value: `v-${x.external_id}` }]))]));
const check = (artworks: CheckArtwork[], checkers: Record<string, Checker>, extra = {}) => checkAll(artworks, { ctx: { env: {}, baseDelayMs: 1 }, checkers, ...extra });

// ---- an in-memory stand-in for the three queries' effects on license.runs / license.findings ----
interface Row { id: string; museum: string; external_id: string; artwork_id: string | null; title: string; artist: string; source_url: string; status: string; source_value: string | null; first_run_id: string; last_run_id: string; resolved_at: string | null }
class FakeDb implements Db {
  runs: { id: string; museums: string; terms: string }[] = [];
  findings: Row[] = [];
  log: string[] = [];
  /** Throws on the n-th query whose text starts with this. */
  failOn?: string;
  private snapshot?: string;
  private next = 1;
  async query(text: string, p: unknown[] = []) {
    const head = text.trim().replace(/\s+/g, " ");
    this.log.push(head.slice(0, 40));
    if (this.failOn && head.startsWith(this.failOn)) throw Object.assign(new Error("password=hunter2 host=db.example"), { code: "XX000", severity: "ERROR" });
    if (head === "begin") { this.snapshot = JSON.stringify([this.runs, this.findings]); return { rows: [] }; }
    if (head === "commit") { this.snapshot = undefined; return { rows: [] }; }
    if (head === "rollback") { [this.runs, this.findings] = JSON.parse(this.snapshot!); return { rows: [] }; }
    if (head.startsWith("insert into license.runs")) { const id = String(this.next++); this.runs.push({ id, museums: p[2] as string, terms: p[3] as string }); return { rows: [{ id }] }; }
    if (head.startsWith("select id, external_id, status, artwork_id from license.findings"))
      return { rows: this.findings.filter((f) => f.museum === p[0] && !f.resolved_at) };
    if (head.startsWith("update license.findings set resolved_at")) {
      for (const f of this.findings) if ((p[0] as string[]).includes(f.id)) f.resolved_at = "now";
      return { rows: [] };
    }
    if (head.startsWith("insert into license.findings")) {
      const [museum, runId, ext, aid, title, artist, url, status, value] = p as [string, string, string[], string[], string[], string[], string[], string[], (string | null)[]];
      ext.forEach((e, i) => this.findings.push({ id: `f${this.next++}`, museum, external_id: e, artwork_id: aid[i]!, title: title[i]!, artist: artist[i]!, source_url: url[i]!, status: status[i]!, source_value: value[i] ?? null, first_run_id: runId, last_run_id: runId, resolved_at: null }));
      return { rows: [] };
    }
    if (head.startsWith("update license.findings f set last_run_id")) {
      const [runId, ids, aid, title, artist, url, value] = p as [string, string[], string[], string[], string[], string[], (string | null)[]];
      ids.forEach((id, i) => Object.assign(this.findings.find((f) => f.id === id)!, { last_run_id: runId, artwork_id: aid[i], title: title[i], artist: artist[i], source_url: url[i], source_value: value[i] ?? null }));
      return { rows: [] };
    }
    throw new Error(`unexpected query: ${head}`);
  }
  open(museum: string) { return this.findings.filter((f) => f.museum === museum && !f.resolved_at).map((f) => `${f.external_id}:${f.status}`).sort(); }
}
const save = (db: FakeDb, artworks: CheckArtwork[], run: CheckRun, terms: unknown[] = []) => saveRun(db, run, artworks, terms);

test("save: new line, then the same line carries on (last run, value, title) without a second line", async () => {
  const db = new FakeDb();
  const a1 = [art("met", "1")];
  const r1 = await check(a1, table({ met: { "1": "closed" } }));
  assert.deepEqual(await save(db, a1, r1), { met: { new: 1, continuing: 0, ended: 0 } });
  assert.deepEqual(r1.report.findings.map((f) => f.new), [true]);
  assert.equal(db.findings[0]!.first_run_id, "1");
  const a2 = [art("met", "1", { title: "Renamed" })];
  const r2 = await check(a2, table({ met: { "1": "closed" } }));
  assert.deepEqual(await save(db, a2, r2), { met: { new: 0, continuing: 1, ended: 0 } });
  assert.deepEqual(r2.report.findings.map((f) => f.new), [false]);
  assert.equal(db.findings.length, 1);
  assert.deepEqual([db.findings[0]!.first_run_id, db.findings[0]!.last_run_id, db.findings[0]!.title], ["1", "3", "Renamed"]);
});

test("save: missing -> closed ends the old line and starts a new one", async () => {
  const db = new FakeDb();
  const a = [art("met", "1")];
  await save(db, a, await check(a, table({ met: { "1": "missing" } })));
  const r = await check(a, table({ met: { "1": "closed" } }));
  assert.deepEqual(await save(db, a, r), { met: { new: 1, continuing: 0, ended: 1 } });
  assert.deepEqual(db.open("met"), ["1:closed"]);
  assert.equal(db.findings.length, 2);
  assert.equal(db.findings[0]!.resolved_at, "now");
});

test("save: open again ends the line; failed leaves it alone", async () => {
  const db = new FakeDb();
  const a = [art("met", "1"), art("met", "2")];
  await save(db, a, await check(a, table({ met: { "1": "closed", "2": "missing" } })));
  const r = await check(a, table({ met: { "1": "open", "2": "failed" } }));
  assert.deepEqual(await save(db, a, r), { met: { new: 0, continuing: 0, ended: 1 } });
  assert.deepEqual(db.open("met"), ["2:missing"]);
});

test("save: an artwork we deleted (artwork_id empty, not read now) ends; one merely not read keeps its line", async () => {
  const db = new FakeDb();
  const a = [art("met", "1"), art("met", "2"), art("met", "3")];
  await save(db, a, await check(a, table({ met: { "1": "closed", "2": "closed", "3": "closed" } })));
  db.findings.find((f) => f.external_id === "1")!.artwork_id = null; // `on delete set null`
  db.findings.find((f) => f.external_id === "2")!.artwork_id = null; // ... but it is read again below
  const later = [art("met", "2"), art("met", "3"), art("met", "4")];
  const r = await check(later, table({ met: { "2": "failed", "3": "failed", "4": "failed" } }));
  await save(db, later, r);
  assert.deepEqual(db.open("met"), ["2:closed", "3:closed"]);
});

test("save: a failed, suspicious or erroring museum leaves its lines exactly as they were", async () => {
  const db = new FakeDb();
  const a = [art("met", "1"), art("smk", "1"), art("nga", "1"), art("aic", "1")];
  await save(db, a, await check(a, table({ met: { "1": "closed" }, smk: { "1": "closed" }, nga: { "1": "closed" }, aic: { "1": "closed" } })));
  const many = Array.from({ length: 60 }, (_, i) => art("smk", String(i + 100)));
  const r = await check([...a.filter((x) => x.museum !== "smk"), ...many, art("smk", "1")], {
    ...table({ met: { "1": "failed" }, nga: { "1": "open" }, aic: { "1": "open" } }),
    smk: async (list) => new Map(list.filter((x) => x.external_id !== "1").map((x) => [x.external_id, { status: "closed" as const }])),
  });
  assert.equal(r.report.museums.smk!.suspicious, true);
  const stats = await save(db, [...a, ...many], r);
  assert.deepEqual(Object.keys(stats).sort(), ["aic", "met", "nga"], "met (all failed) is saved but changes nothing; smk is skipped");
  assert.equal(db.open("smk").length, 1);
  assert.deepEqual([db.open("nga"), db.open("aic")], [[], []], "open again: ended");
  assert.deepEqual(db.open("met"), ["1:closed"]);
  // a museum that ended with an error is never saved, even though it named closed works
  const r2 = await check([art("met", "1"), art("met", "2")], { met: async () => { throw new Error("x"); } });
  const b4 = JSON.stringify(db.findings);
  assert.deepEqual(await save(db, [art("met", "1")], r2), {});
  assert.equal(JSON.stringify(db.findings), b4);
});

test("save: a partial run (--museum) leaves the other museums' lines alone", async () => {
  const db = new FakeDb();
  const all = [art("met", "1"), art("smk", "1")];
  await save(db, all, await check(all, table({ met: { "1": "closed" }, smk: { "1": "closed" } })));
  const only = [art("met", "1")];
  await save(db, only, await check(only, table({ met: { "1": "open" } })));
  assert.deepEqual(db.open("met"), []);
  assert.deepEqual(db.open("smk"), ["1:closed"]);
});

test("save: one run row with the museums' counts and the terms pages; an error midway undoes everything", async () => {
  const db = new FakeDb();
  const a = [art("met", "1"), art("smk", "1")];
  const r = await check(a, table({ met: { "1": "closed" }, smk: { "1": "closed" } }));
  db.failOn = "insert into license.findings";
  await assert.rejects(save(db, a, r, [{ url: "u" }]));
  assert.deepEqual([db.runs.length, db.findings.length], [0, 0], "rolled back");
  assert.deepEqual(r.report.findings.map((f) => f.new), [null, null]);
  assert.equal(db.log.at(-1), "rollback");
  db.failOn = undefined;
  await save(db, a, await check(a, table({ met: { "1": "closed" }, smk: { "1": "closed" } })), [{ url: "u" }]);
  assert.equal(db.runs.length, 1);
  assert.equal(db.runs[0]!.terms, '[{"url":"u"}]');
  assert.equal(JSON.parse(db.runs[0]!.museums).met.closed, 1);
});

test("save: the number of queries does not grow with the number of artworks", async () => {
  const count = async (n: number) => {
    const db = new FakeDb();
    const a = Array.from({ length: n }, (_, i) => art("met", String(i)));
    const answers = Object.fromEntries(a.map((x) => [x.external_id, "closed" as const]));
    await save(db, a, await check(a, table({ met: answers })));
    await save(db, a, await check(a, table({ met: answers })));
    return db.log.length;
  };
  assert.equal(await count(3), await count(40));
});

test("save: screen lines are numbers only", async () => {
  const db = new FakeDb();
  const a = [art("met", "1", { title: "Secret Title" })];
  const r = await check(a, table({ met: { "1": "closed" } }));
  const lines = saveLines(r.report, await save(db, a, r)).join("\n");
  assert.match(lines, /met: 저장 새로 1, 계속 0, 끝남 0/);
  assert.ok(!lines.includes("Secret Title") && !lines.includes("example.org"));
});

// ---- getting out of a stuck museum ----
const stuckSetup = () => {
  const seen: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    seen.push(url);
    const n = Number(url.split("/").pop());
    if (n % 100 === 0) return new Response("{}", { status: 404 });
    return n < 5 ? new Response(JSON.stringify({ n }), { status: 200 }) : new Response("no", { status: 500 });
  }) as typeof fetch;
  // one at a time, no retries: one request = one lookup
  const checker: Checker = async (list) => confirm(list, new Set(), async (a) => {
    await getJson(`https://m.example/${a.external_id}`, { retries: 0 });
    return { status: "closed", value: "c" };
  }, 1);
  return { seen, checker };
};

test("stuck: 20 failures in a row stop the requests; what was confirmed before stays; the rest is failed", async () => {
  const { seen, checker } = stuckSetup();
  const a = Array.from({ length: 200 }, (_, i) => art("stuck", String(i + 1)));
  const r = (await check(a, { stuck: checker })).report;
  assert.equal(seen.length, 4 + 20, "4 good ones, then 20 failures, then no more requests");
  assert.equal(r.museums.stuck!.error, "서버가 멈춘 것으로 보임");
  assert.equal(r.museums.stuck!.closed, 4);
  assert.equal(r.museums.stuck!.failed, 196);
  assert.equal(r.findings.length, 4);
  assert.ok(!screenLines(r).join("").includes("m.example"));
});

test("stuck: a 404 in between is no failure and a success starts the count again", async () => {
  const { seen, checker } = stuckSetup();
  // ids 5..24 fail (19 then a 404 at 100?) use ids so that failures come in runs of 19
  const ids = [...Array.from({ length: 19 }, (_, i) => i + 5), 100, ...Array.from({ length: 19 }, (_, i) => i + 30), 1, ...Array.from({ length: 19 }, (_, i) => i + 60)];
  const r = (await check(ids.map((i) => art("stuck", String(i))), { stuck: checker })).report;
  assert.equal(seen.length, ids.length, "never stopped");
  assert.equal(r.museums.stuck!.error, undefined);
  assert.equal(r.museums.stuck!.missing, 1);
});

test("stuck: requests outside confirm count too (guard.run)", async () => {
  const seen: string[] = [];
  globalThis.fetch = (async (i: RequestInfo | URL) => { seen.push(String(i)); return new Response("no", { status: 503 }); }) as typeof fetch;
  const checker: Checker = async (list) => {
    const guard = currentGuard();
    const out = new Map<string, Verdict>();
    for (const a of list) { try { await guard.run(() => getJson("https://m.example/x", { retries: 0 })); } catch { out.set(a.external_id, { status: "failed" }); } }
    return out;
  };
  const r = (await check(Array.from({ length: 50 }, (_, i) => art("x", String(i))), { x: checker })).report;
  assert.equal(seen.length, 20);
  assert.equal(r.museums.x!.error, "서버가 멈춘 것으로 보임");
});

test("time limit: no new requests after it; the rest is failed with '시간 초과'; the other museum still finishes", async () => {
  const seen: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    seen.push(url);
    if (url.includes("slow")) await new Promise((r) => setTimeout(r, 30));
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  const mk = (host: string): Checker => async (list) => confirm(list, new Set(), async () => { await getJson(`https://${host}.example/x`, { retries: 0 }); return { status: "closed" }; }, 1);
  const r = (await check(
    [...Array.from({ length: 100 }, (_, i) => art("slow", String(i))), ...Array.from({ length: 5 }, (_, i) => art("fast", String(i)))],
    { slow: mk("slow"), fast: mk("fast") }, { museumTimeoutMs: 100 })).report;
  assert.equal(r.museums.slow!.error, "시간 초과");
  assert.ok(r.museums.slow!.closed >= 1 && r.museums.slow!.failed > 50);
  assert.ok(seen.filter((u) => u.includes("slow")).length < 10);
  assert.deepEqual([r.museums.fast!.closed, r.museums.fast!.error], [5, undefined]);
  assert.deepEqual(Object.keys(r.museums), ["fast", "slow"], "name order");
});

test("museums run side by side", async () => {
  let running = 0, most = 0;
  const mk = (): Checker => async () => { running++; most = Math.max(most, running); await new Promise((r) => setTimeout(r, 20)); running--; return new Map(); };
  await check([art("a", "1"), art("b", "1"), art("c", "1")], { a: mk(), b: mk(), c: mk() });
  assert.equal(most, 3);
});

// ---- the database connection ----
test("db address: missing, no-verify and disable are refused; remote hosts get TLS; nothing secret in the messages", () => {
  assert.throws(() => connectionConfig({}), (e: Error) => e.message === "설정 없음(LICENSE_DATABASE_URL)");
  for (const mode of ["no-verify", "disable"]) {
    const url = `postgres://license_checker:s3cret@db.example.com:5432/postgres?sslmode=${mode}`;
    assert.throws(() => connectionConfig({ LICENSE_DATABASE_URL: url }), (e: Error) => !/s3cret|db\.example|license_checker/.test(e.message) && e.message.includes(mode));
  }
  const remote = connectionConfig({ LICENSE_DATABASE_URL: "postgres://u:p%40ss@db.example.com/postgres?sslmode=require" });
  assert.equal(remote.ssl, true);
  assert.equal(remote.password, "p@ss");
  assert.equal(connectionConfig({ LICENSE_DATABASE_URL: "postgres://u:p@localhost:54322/postgres" }).ssl, false);
  assert.equal(connectionConfig({ LICENSE_DATABASE_URL: "postgres://u:p@127.0.0.1/postgres" }).ssl, false);
  assert.throws(() => connectionConfig({ LICENSE_DATABASE_URL: "not a url s3cret" }), (e: Error) => !e.message.includes("s3cret"));
});

test("db errors are named by kind only", () => {
  const pgErr = (code: string) => Object.assign(new Error("password authentication failed for user license_checker at 10.0.0.1"), { code, severity: "FATAL" });
  assert.equal(dbErrorKind(pgErr("28P01")), "인증 실패");
  assert.equal(dbErrorKind(pgErr("42501")), "권한 없음");
  assert.equal(dbErrorKind(pgErr("57014")), "그 밖(SQLSTATE 57014)");
  assert.equal(dbErrorKind(Object.assign(new Error("connect ECONNREFUSED 10.0.0.1:5432"), { code: "ECONNREFUSED" })), "접속 실패");
  for (const e of [pgErr("28P01"), new Error("10.0.0.1 hunter2")]) assert.ok(!/hunter2|10\.0|license_checker/.test(dbErrorKind(e)));
});

test("readArtworks pages by id, 1,000 at a time, through the Db interface", async () => {
  const calls: unknown[][] = [];
  const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: `id${String(from + i).padStart(5, "0")}` }));
  const db: Db = { query: async (_t, p) => { calls.push(p ?? []); return { rows: calls.length === 1 ? page(0, 1000) : page(1000, 5) }; } };
  const rows = await readArtworks(db, ["met"], []);
  assert.equal(rows.length, 1005);
  assert.deepEqual(calls[0], [null, ["met"], null]);
  assert.deepEqual(calls[1], ["id00999", ["met"], null]);
  const def = await readArtworks({ query: async (_t, p) => { calls.push(p ?? []); return { rows: [] }; } }, [], ["aic"]);
  assert.deepEqual([def.length, calls.at(-1)], [0, [null, null, ["aic"]]]);
});
