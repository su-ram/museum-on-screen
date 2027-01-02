import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FailureLog, fetchEach } from "../src/failures.js";

function inTemp(run: (file: string) => Promise<void> | void) {
  const dir = mkdtempSync(join(tmpdir(), "ingest-"));
  return Promise.resolve(run(join(dir, "data", "failures.json"))).finally(() => rmSync(dir, { recursive: true }));
}

test("a failed id stays in the file until a later run stores it", () => inTemp(async (file) => {
  const broken = new Set(["2", "3"]);
  const get = async (id: string) => { if (broken.has(id)) throw new Error("HTTP 503"); return `work ${id}`; };
  const stored: string[] = [];
  const store = async (got: string[]) => { stored.push(...got); };

  await fetchEach(new FailureLog(file), "met", ["1", "2", "3"], 2, get, store);
  assert.deepEqual(stored, ["work 1"]);
  assert.deepEqual(new FailureLog(file).ids("met"), ["2", "3"]);
  assert.match(readFileSync(file, "utf8"), /HTTP 503/);

  broken.delete("2");
  const retry = new FailureLog(file);
  await fetchEach(retry, "met", retry.ids("met"), 2, get, store);
  assert.deepEqual(stored, ["work 1", "work 2"]);
  assert.deepEqual(new FailureLog(file).ids("met"), ["3"]);
}));
test("a failure isn't cleared when storing the artwork fails", () => inTemp(async (file) => {
  const log = new FailureLog(file);
  log.add("met", "1", "HTTP 503");
  log.save();
  await assert.rejects(fetchEach(log, "met", ["1"], 1, async () => "work", async () => { throw new Error("db down"); }));
  assert.deepEqual(log.ids("met"), ["1"]);
}));
test("a dry run leaves the file alone", () => inTemp((file) => {
  const log = new FailureLog(file, true);
  log.add("met", "1", "x");
  log.save();
  assert.ok(!existsSync(file));
}));
