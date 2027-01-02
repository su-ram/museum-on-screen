import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { limitsFor, MuseumFetchError, openMuseumFile, readLimited, streamLimited } from "../src/lib/museumFetch.ts";

const small = { headersMs: 200, idleMs: 200, totalMs: 500, maxBytes: 1024 };

/** Runs `use` against a fake museum server and returns how long it took. */
async function withServer(handler: http.RequestListener, use: (url: string) => Promise<void>) {
  const server = http.createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const t = Date.now();
  try {
    await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    return Date.now() - t;
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
const read = async (url: string) => readLimited(await openMuseumFile(url, {}, small), small);
const failsWith = (kind: string) => (e: unknown) => e instanceof MuseumFetchError && e.kind === kind;
const drip = (times: number, everyMs: number): http.RequestListener => (_, res) => {
  let n = 0;
  const t = setInterval(() => { res.write("x"); if (++n === times) { clearInterval(t); res.end(); } }, everyMs);
};

test("museums with very large originals get more time", () => {
  assert.ok(limitsFor("nga").totalMs > limitsFor("met").totalMs);
  assert.deepEqual(limitsFor("unknown"), limitsFor(undefined));
});
test("a server that never answers times out", async () => {
  const ms = await withServer(() => {}, (url) => assert.rejects(read(url), failsWith("timeout")));
  assert.ok(ms < 1000);
});
test("a server that stops halfway times out", async () => {
  const ms = await withServer((_, res) => { res.write("abc"); }, (url) => assert.rejects(read(url), failsWith("timeout")));
  assert.ok(ms < 1000);
});
test("a server that keeps trickling is stopped at the total limit when making a wallpaper", async () => {
  const ms = await withServer(drip(100, 50), (url) => assert.rejects(read(url), failsWith("timeout")));
  assert.ok(ms >= 450 && ms < 1500);
});
test("a dropped connection is reported as unreachable", async () => {
  await withServer((req) => req.socket.destroy(), (url) => assert.rejects(read(url), failsWith("unreachable")));
  await withServer((_, res) => { res.write("abc", () => res.destroy()); }, (url) => assert.rejects(read(url), failsWith("unreachable")));
});
test("a huge file is refused by its header, and while reading when the header is missing", async () => {
  await withServer((_, res) => { res.writeHead(200, { "Content-Length": "99999999" }); res.write("x"); },
    (url) => assert.rejects(read(url), failsWith("too_large")));
  await withServer((_, res) => { res.write(Buffer.alloc(4096)); }, (url) => assert.rejects(read(url), failsWith("too_large")));
});
test("a normal file is read whole", async () => {
  await withServer((_, res) => res.end("hello"), async (url) => assert.equal((await read(url)).toString(), "hello"));
});
test("an original keeps streaming past the total and size limits as long as the museum sends", async () => {
  await withServer(drip(15, 50), async (url) => {
    const body = streamLimited(await openMuseumFile(url, {}, small), { ...small, maxBytes: 1 });
    assert.equal((await new Response(body).text()).length, 15); // 750ms > totalMs
  });
});
test("a slow visitor doesn't count against the museum", async () => {
  await withServer((_, res) => { res.write("a"); setTimeout(() => res.end("b"), 50); }, async (url) => {
    const r = streamLimited(await openMuseumFile(url, {}, small), small).getReader();
    await r.read();
    await new Promise((ok) => setTimeout(ok, 400)); // longer than idleMs
    assert.equal(Buffer.from((await r.read()).value!).toString(), "b");
  });
});
test("an original that stops halfway errors out instead of hanging", async () => {
  await withServer((_, res) => { res.write("abc"); }, async (url) => {
    const r = streamLimited(await openMuseumFile(url, {}, small), small).getReader();
    await r.read();
    await assert.rejects(r.read(), failsWith("timeout"));
  });
});
