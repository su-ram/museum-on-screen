import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { getJson, retryDelay } from "../src/http.js";

/** Fake museum: each request gets the next handler, the last one repeats. Returns the number of requests. */
async function fake(handlers: http.RequestListener[], use: (url: string) => Promise<void>) {
  let n = 0;
  const server = http.createServer((req, res) => handlers[Math.min(n++, handlers.length - 1)]!(req, res));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try { await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}/objects/1?key=abc`); }
  finally { server.closeAllConnections(); server.close(); }
  return n;
}
const status = (code: number, headers = {}): http.RequestListener => (_, res) => { res.writeHead(code, headers); res.end("{}"); };
const ok: http.RequestListener = (_, res) => res.end('{"id":1}');
const drop: http.RequestListener = (req) => req.socket.destroy();
const hang: http.RequestListener = () => {};
const quick = { baseDelayMs: 1, timeoutMs: 100 };

test("dropped connections, timeouts, 429 and 5xx are tried again", async () => {
  const n = await fake([drop, hang, status(503), status(429), ok], async (url) =>
    assert.deepEqual(await getJson(url, { ...quick, retries: 4 }), { id: 1 }));
  assert.equal(n, 5);
});
test("gives up after the retries and says why, without the query string", async () => {
  const n = await fake([drop], (url) => assert.rejects(getJson(url, { ...quick, retries: 2 }), (e: Error) =>
    /\/objects\/1 \(3 tries\)$/.test(e.message) && !e.message.includes("key=")));
  assert.equal(n, 3);
  await fake([hang], (url) => assert.rejects(getJson(url, { ...quick, retries: 0 }), /timeout after 100ms/));
});
test("a missing artwork is not tried again", async () => {
  assert.equal(await fake([status(404)], (url) => assert.rejects(getJson(url, quick), /HTTP 404/)), 1);
});
test("the throttle runs before every try", async () => {
  let calls = 0;
  await fake([drop, ok], async (url) => { await getJson(url, { ...quick, throttle: async () => { calls++; } }); });
  assert.equal(calls, 2);
});
test("waits as long as the museum asks, otherwise backs off with jitter", () => {
  assert.equal(retryDelay(0, null, 500, 0, 0), 500);
  assert.equal(retryDelay(3, null, 500, 0, 0), 4000);
  assert.equal(retryDelay(0, null, 500, 0, 1), 750);
  assert.equal(retryDelay(0, "10", 500, 0, 0), 10_000);
  assert.equal(retryDelay(0, "Thu, 01 Jan 1970 00:00:20 GMT", 500, 0, 0), 20_000);
  assert.equal(retryDelay(0, "0", 500, 0, 0), 500); // never faster than our own pace
  assert.equal(retryDelay(0, "soon", 500, 0, 0), 500);
  assert.equal(retryDelay(0, "86400", 500, 0, 0), 300_000);
});
