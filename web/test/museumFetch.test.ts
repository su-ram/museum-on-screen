import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { fetchLimited, limitsFor, MuseumFetchError, readLimited, guardStream } from "../src/lib/museumFetch.ts";

const small = { headersMs: 300, totalMs: 800, maxBytes: 1024 };

async function serve(handler: http.RequestListener) {
  const server = http.createServer(handler);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  return { url, close: () => { server.closeAllConnections(); server.close(); } };
}

async function get(url: string) {
  const h = await fetchLimited(url, {}, small);
  return readLimited(h.res, small, h);
}

test("per-museum limits override defaults", () => {
  assert.ok(limitsFor("rijks").totalMs > limitsFor("met").totalMs);
  assert.equal(limitsFor("unknown").maxBytes, limitsFor(undefined).maxBytes);
});

test("slow server (no response) times out in time", async () => {
  const s = await serve(() => {});
  const t = Date.now();
  await assert.rejects(get(s.url), (e: MuseumFetchError) => e.kind === "timeout" && /느려서/.test(e.message));
  assert.ok(Date.now() - t < 1000);
  s.close();
});

test("stalling server (headers then hang) times out in time", async () => {
  const s = await serve((_, res) => { res.writeHead(200); res.write("abc"); });
  const t = Date.now();
  await assert.rejects(get(s.url), (e: MuseumFetchError) => e.kind === "timeout");
  assert.ok(Date.now() - t < 1500);
  s.close();
});

test("dropped connection is reported as unreachable", async () => {
  const s = await serve((req) => req.socket.destroy());
  await assert.rejects(get(s.url), (e: MuseumFetchError) => e.kind === "unreachable" && /연결하지 못했어요/.test(e.message));
  s.close();
});

test("connection refused is reported as unreachable", async () => {
  const s = await serve(() => {});
  s.close();
  await assert.rejects(get(s.url), (e: MuseumFetchError) => e.kind === "unreachable");
});

test("huge file is rejected by content-length and while streaming", async () => {
  const a = await serve((_, res) => { res.writeHead(200, { "Content-Length": "99999999" }); res.end(); });
  await assert.rejects(get(a.url), (e: MuseumFetchError) => e.kind === "too_large");
  a.close();
  const b = await serve((_, res) => { res.writeHead(200); res.write(Buffer.alloc(4096)); res.write(Buffer.alloc(4096)); });
  await assert.rejects(get(b.url), (e: MuseumFetchError) => e.kind === "too_large");
  b.close();
});

test("normal file succeeds", async () => {
  const s = await serve((_, res) => res.end("hello"));
  assert.equal((await get(s.url)).toString(), "hello");
  s.close();
});

test("guardStream errors out when the body stalls", async () => {
  const s = await serve((_, res) => { res.writeHead(200); res.write("abc"); });
  const h = await fetchLimited(s.url, {}, small);
  const reader = guardStream(h.res.body!, h).getReader();
  await reader.read();
  await assert.rejects(reader.read());
  s.close();
});
