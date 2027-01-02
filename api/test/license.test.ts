import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { runCheck, screenLines, allFailed, reportMarkdown, type Report } from "../src/license/check.js";
import { CHECKERS } from "../src/license/registry.js";
import { checkPage, fingerprint, rightsSentences, updatedPages, type TermsPage } from "../src/license/terms.js";
import type { CheckArtwork } from "../src/license/types.js";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

type Reply = Canned | Error | (() => Canned | Error);
interface Canned { body: string; status: number }
/** Fake fetch: the first route whose pattern is in the URL answers. Anything else is a connection error. */
function fake(routes: [RegExp | string, Reply][], seen: string[] = []) {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    seen.push(url);
    for (const [pat, reply] of routes) {
      if (typeof pat === "string" ? !url.includes(pat) : !pat.test(url)) continue;
      const r = typeof reply === "function" ? reply() : reply;
      if (r instanceof Error) throw r;
      return new Response(r.body, { status: r.status });
    }
    throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  }) as typeof fetch;
  return seen;
}
const json = (body: unknown, status = 200): Canned => ({ body: JSON.stringify(body), status });
const text = (body: string, status = 200): Canned => ({ body, status });
const timeout = () => Object.assign(new Error("timed out"), { name: "TimeoutError" });
const art = (museum: string, external_id: string, extra: Partial<CheckArtwork> = {}): CheckArtwork =>
  ({ id: `${museum}-${external_id}-uuid`, museum, external_id, title: `Title ${external_id}`, artist: "Someone", license: "CC0", source_url: `https://example.org/${external_id}`, ...extra });
const run = (artworks: CheckArtwork[], env: Record<string, string> = {}, previous?: Report) => runCheck(artworks, { ctx: { env, baseDelayMs: 1 }, previous });
const counts = (r: Report, m: string) => { const { open, closed, missing, failed } = r.museums[m]!; return { open, closed, missing, failed }; };

// getJson retries with real waits; keep those short for the failing cases below.
process.env.NODE_TEST_CONTEXT ??= "";

test("cleveland: listed is open; unlisted ones are asked one by one (CC0, no image, copyrighted, 404, 500)", async () => {
  const img = { web: { url: "x" } };
  fake([
    ["limit=1000", json({ data: [{ id: 1, share_license_status: "CC0", images: img }] })],
    ["/artworks/2?", json({ data: { id: 2, share_license_status: "CC0", images: img } })],
    ["/artworks/3?", json({ data: { id: 3, share_license_status: "CC0", images: {} } })],
    ["/artworks/4?", json({ data: { id: 4, share_license_status: "Copyrighted", images: img } })],
    ["/artworks/5?", text("no", 404)],
    ["/artworks/6?", text("boom", 500)],
  ]);
  const r = await run(["1", "2", "3", "4", "5", "6"].map((i) => art("cleveland", i)));
  assert.deepEqual(counts(r, "cleveland"), { open: 2, closed: 2, missing: 1, failed: 1 });
  const byId = Object.fromEntries(r.findings.map((f) => [f.external_id, f]));
  assert.equal(byId["3"]!.value, "CC0, no image");
  assert.equal(byId["4"]!.value, "Copyrighted");
  assert.equal(byId["6"], undefined, "a 500 is never a finding");
});

test("a timeout or a dropped connection is failed, not missing", async () => {
  fake([["metmuseum", timeout()]]);
  const r = await run([art("met", "1")]);
  assert.deepEqual(counts(r, "met"), { open: 0, closed: 0, missing: 0, failed: 1 });
  assert.equal(r.findings.length, 0);
});

test("met: open, closed, missing, failed", async () => {
  fake([
    ["objects/1", json({ isPublicDomain: true, primaryImage: "https://i/1.jpg" })],
    ["objects/2", json({ isPublicDomain: false, primaryImage: "" })],
    ["objects/3", text("", 404)],
    ["objects/4", text("", 500)],
    ["objects/5", json({ isPublicDomain: true, primaryImage: "" })],
  ]);
  const r = await run(["1", "2", "3", "4", "5"].map((i) => art("met", i)));
  assert.deepEqual(counts(r, "met"), { open: 1, closed: 2, missing: 1, failed: 1 });
});

test("nga: primary openaccess=1 is open, openaccess=0 closed, no row missing (quoted line breaks)", async () => {
  const csv = [
    "uuid,depictstmsobjectid,viewtype,openaccess,note",
    'a,1,primary,1,"line one\nline, two"',
    "b,2,primary,0,",
    "c,2,alternate,1,",
    "d,4,alternate,1,",
  ].join("\n");
  fake([["published_images.csv", text(csv)]]);
  const r = await run(["1", "2", "3", "4"].map((i) => art("nga", i)));
  assert.deepEqual(counts(r, "nga"), { open: 1, closed: 2, missing: 1, failed: 0 });
  assert.equal(r.findings.find((f) => f.external_id === "2")!.value, "openaccess=0");
});

const si = (id: string, usage: string) => ({ id, content: { descriptiveNonRepeating: { online_media: { media: [{ type: "Images", usage: { access: usage } }] } } } });

test("smithsonian: needs the key; reads list then the single record", async () => {
  const none = await run([art("smithsonian", "a")]);
  assert.equal(none.museums.smithsonian!.failed, 1);
  assert.match(none.museums.smithsonian!.error!, /SMITHSONIAN_API_KEY/);
  fake([
    [/\/search\?/, json({ response: { rows: [si("a", "CC0")] } })],
    ["/content/b", json({ response: si("b", "CC0") })],
    ["/content/c", json({ response: si("c", "Usage conditions apply") })],
    ["/content/d", text("", 404)],
  ]);
  const r = await run(["a", "b", "c", "d"].map((i) => art("smithsonian", i)), { SMITHSONIAN_API_KEY: "k" });
  assert.deepEqual(counts(r, "smithsonian"), { open: 2, closed: 1, missing: 1, failed: 0 });
});

test("europeana: listed open; single record uses the image's own rights first", async () => {
  const PDM = "http://creativecommons.org/publicdomain/mark/1.0/";
  const rec = (about: string, edm: string, own?: string) => json({ object: { aggregations: [{ edmRights: { def: [edm] }, edmIsShownBy: "http://img/" + about, webResources: [{ about: "http://img/" + about, ...(own ? { webResourceEdmRights: { def: [own] } } : {}) }] }] } });
  fake([
    [/search\.json/, json({ items: [{ id: "/1/a" }] })],
    ["/record/v2/1/b.json", rec("b", PDM)],
    ["/record/v2/1/c.json", rec("c", PDM, "http://rightsstatements.org/vocab/InC/1.0/")],
    ["/record/v2/1/d.json", text("", 404)],
  ]);
  const r = await run(["1/a", "1/b", "1/c", "1/d"].map((i) => art("europeana", i)), { EUROPEANA_API_KEY: "k" });
  assert.deepEqual(counts(r, "europeana"), { open: 2, closed: 1, missing: 1, failed: 0 });
  assert.equal(r.findings.find((f) => f.external_id === "1/c")!.value, "http://rightsstatements.org/vocab/InC/1.0/");
  assert.equal((await run([art("europeana", "1/a")])).museums.europeana!.error, "키 없음(EUROPEANA_API_KEY)");
});

const rijksObj = (num: string, license?: string) => ({
  identified_by: [{ type: "Identifier", content: num, classified_as: [{ notation: [{ "@value": "object number" }] }] }],
  subject_of: [{ digitally_carried_by: [{ access_point: [{ id: "https://iiif.micr.io/xyz" }], referred_to_by: license ? [{ content: license }] : [] }] }],
});

test("rijks: list pages give open/closed; unlisted numbers are looked up by object number", async () => {
  fake([
    ["imageAvailable=true", json({ orderedItems: [{ id: "https://id.rijksmuseum.nl/1" }, { id: "https://id.rijksmuseum.nl/2" }] })],
    ["id.rijksmuseum.nl/1", json(rijksObj("SK-A-1", "https://creativecommons.org/publicdomain/mark/1.0/"))],
    ["id.rijksmuseum.nl/2", json(rijksObj("SK-A-2", "https://rightsstatements.org/vocab/InC/1.0/"))],
    ["objectNumber=SK-A-3", json({ orderedItems: [{ id: "https://id.rijksmuseum.nl/3" }] })],
    ["id.rijksmuseum.nl/3", json(rijksObj("SK-A-3", "https://creativecommons.org/publicdomain/zero/1.0/"))],
    ["objectNumber=SK-A-4", json({ orderedItems: [] })],
    ["objectNumber=SK-A-5", text("", 503)],
  ]);
  const r = await run(["1", "2", "3", "4", "5"].map((i) => art("rijks", `SK-A-${i}`)));
  assert.deepEqual(counts(r, "rijks"), { open: 2, closed: 1, missing: 1, failed: 1 });
  assert.equal(r.findings.find((f) => f.external_id === "SK-A-2")!.value, "https://rightsstatements.org/vocab/InC/1.0/");
});

test("smk: list, single lookup, and a dead server fails the whole museum at once", async () => {
  const seen = fake([
    [/offset=0&rows=100/, json({ items: [{ object_number: "A", public_domain: true, image_iiif_id: "i" }] })],
    ["object_number%3AB", json({ items: [{ object_number: "B", public_domain: false, image_iiif_id: "i" }] })],
    ["object_number%3AC", json({ items: [] })],
  ]);
  const r = await run(["A", "B", "C"].map((i) => art("smk", i)));
  assert.deepEqual(counts(r, "smk"), { open: 1, closed: 1, missing: 1, failed: 0 });
  seen.length = 0;
  fake([], seen);
  const dead = await run(["A", "B"].map((i) => art("smk", i)));
  assert.deepEqual(counts(dead, "smk"), { open: 0, closed: 0, missing: 0, failed: 2 });
  assert.equal(seen.length, 3, "three tries, then on to the next museum");
});

test("aic: batch ids, gone ones are missing", async () => {
  fake([["api.artic.edu", json({ data: [{ id: 1, is_public_domain: true, image_id: "x" }, { id: 2, is_public_domain: false, image_id: "y" }] })]]);
  const r = await run(["1", "2", "3"].map((i) => art("aic", i)));
  assert.deepEqual(counts(r, "aic"), { open: 1, closed: 1, missing: 1, failed: 0 });
});

test("one museum being down leaves the others' results; unknown museums are noted; exit rule", async () => {
  fake([["metmuseum", json({ isPublicDomain: true, primaryImage: "x" })]]);
  const r = await run([art("met", "1"), art("smk", "A"), art("louvre", "9")]);
  assert.deepEqual(counts(r, "met"), { open: 1, closed: 0, missing: 0, failed: 0 });
  assert.equal(r.museums.smk!.failed, 1);
  assert.equal(r.museums.louvre!.error, "확인 방법 없음");
  assert.equal(allFailed(r), false);
  assert.equal(allFailed(await run([art("smk", "A")])), true);
});

test("suspicious needs more than 50 closed+missing and more than 2%", async () => {
  const mk = async (closed: number, total: number) => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("limit=1000")) return new Response(JSON.stringify({ data: [] }));
      const n = Number(/artworks\/(\d+)\?/.exec(url)![1]);
      return new Response(JSON.stringify({ data: { id: n, share_license_status: n >= closed ? "CC0" : "Copyrighted", images: { web: {} } } }));
    }) as typeof fetch;
    return (await run(Array.from({ length: total }, (_, i) => art("cleveland", String(i))))).museums.cleveland!;
  };
  assert.equal((await mk(51, 200)).suspicious, true);
  assert.equal((await mk(50, 200)).suspicious, false);
  assert.equal((await mk(51, 5000)).suspicious, false);
  assert.equal((await mk(101, 5000)).suspicious, true);
});

test("--previous marks what was already reported; the screen has no titles, ids, urls or keys", async () => {
  fake([["metmuseum", json({ isPublicDomain: false })]]);
  const first = await run([art("met", "111"), art("met", "222", { title: "Secret Title" })], { SMITHSONIAN_API_KEY: "topsecretkey" });
  assert.deepEqual(first.findings.map((f) => f.new), [true, true]);
  const again = await run([art("met", "111"), art("met", "333")], {}, first);
  assert.deepEqual(again.findings.map((f) => [f.external_id, f.new]), [["111", false], ["333", true]]);
  const screen = screenLines(first).join("\n");
  for (const secret of ["111", "222", "Secret Title", "example.org", "topsecretkey", "metmuseum.org"]) assert.ok(!screen.includes(secret), secret);
  const md = reportMarkdown(first);
  assert.match(md, /^# .*\n\n새로 바뀐 작품 2점/);
  assert.ok(md.includes("Secret Title"));
  assert.ok(Object.keys(CHECKERS).includes("aic"));
});

test("a failing museum's error text has no url or key", async () => {
  fake([["europeana.eu", text("", 500)]]);
  const r = await run([art("europeana", "1/a")], { EUROPEANA_API_KEY: "topsecretkey" });
  assert.ok(!JSON.stringify(r).includes("topsecretkey"));
  assert.ok(!screenLines(r).join("").includes("europeana.eu"));
});

// ---- terms ----
const page = (fingerprints: string[] = []): TermsPage => ({ museum: "met", url: "https://example.org/terms", summary: "s", fingerprints });
const html = (body: string, menu = "Home Collection Visit") =>
  `<html><head><style>a{}</style></head><body><nav>${menu}</nav><header>Site header with copyright notice that is long enough to count</header><main>${body}</main><footer>Footer copyright statement that is also long enough to count</footer></body></html>`;
const BODY = "<p>Images marked as open access are available under the Creative Commons Zero license.</p><p>You may use them for commercial purposes without asking for permission.</p><p>Short one.</p>";
const fetcher = (status: number, body = "") => async () => ({ status, text: body });
const baseline = () => rightsSentences(html(BODY)).map(fingerprint);

test("terms: only long rights sentences count; menu, header and footer do not", () => {
  const s = rightsSentences(html(BODY));
  assert.equal(s.length, 2);
  assert.ok(s.every((x) => x === x.toLowerCase()));
  assert.ok(!s.some((x) => x.includes("footer")));
});
test("terms: same text is 같음, even with other whitespace and a different menu", async () => {
  const base = baseline();
  assert.equal((await checkPage(page(base), fetcher(200, html(BODY))) ).state, "같음");
  assert.equal((await checkPage(page(base), fetcher(200, html(BODY.replace(/ /g, "  "), "Totally different menu")))).state, "같음");
});
test("terms: a sentence added or removed is 바뀜 and the new text is kept", async () => {
  const base = baseline();
  const added = await checkPage(page(base), fetcher(200, html(BODY + "<p>Use of the museum logo requires written permission from the museum.</p>")));
  assert.equal(added.state, "바뀜");
  assert.equal(added.added.length, 1);
  assert.match(added.added[0]!, /museum logo/);
  const removed = await checkPage(page(base), fetcher(200, html(BODY.replace(/<p>You may.*?<\/p>/, ""))));
  assert.equal(removed.state, "바뀜");
  assert.equal(removed.removed, 1);
});
test("terms: 403, timeouts and pages without rights sentences are 읽지 못함, and --update keeps their old fingerprints", async () => {
  const base = baseline();
  const results = [
    await checkPage(page(base), fetcher(403)),
    await checkPage(page(base), async () => { throw timeout(); }),
    await checkPage(page(base), fetcher(200, html("<p>Nothing about it here at all, just a long enough plain sentence.</p>"))),
    await checkPage(page(base), fetcher(200, html(BODY + "<p>Reproduction of works needs a written request to the museum.</p>"))),
  ];
  assert.deepEqual(results.map((r) => r.state), ["읽지 못함", "읽지 못함", "읽지 못함", "바뀜"]);
  const next = updatedPages([page(base), page(base), page(base), page(base)], results);
  assert.deepEqual(next[0]!.fingerprints, base);
  assert.equal(next[3]!.fingerprints.length, 3);
});
