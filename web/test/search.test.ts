import { test } from "node:test";
import assert from "node:assert/strict";
import { isFewMatches, searchFilter } from "../src/lib/search.ts";

test("three letters or more match anywhere in the title or artist", () => {
  assert.equal(searchFilter("vermeer"), "title.ilike.%vermeer%,artist.ilike.%vermeer%");
  assert.equal(searchFilter("  van gogh "), "title.ilike.%van gogh%,artist.ilike.%van gogh%");
});
test("one or two letters match the start of a word, so the index can be used (#24)", () => {
  const starts = (q: string) => `title.ilike.${q}%,title.ilike.% ${q}%,artist.ilike.${q}%,artist.ilike.% ${q}%`;
  for (const q of ["고흐", "모네", "q", "a.."]) assert.equal(searchFilter(q), starts(q));
});
test("short words with a word boundary inside still match anywhere", () => {
  assert.equal(searchFilter("a b"), "title.ilike.%a b%,artist.ilike.%a b%");
  assert.equal(searchFilter("St."), "title.ilike.%St.%,artist.ilike.%St.%");
});
test("characters that would break the filter are dropped", () => {
  assert.equal(searchFilter('(moon), "sea"'), "title.ilike.%moon    sea%,artist.ilike.%moon    sea%");
});
test("a search without letters or digits has nothing to look for", () => {
  for (const q of ["%", "***", "?!", "_"]) assert.equal(searchFilter(q), null);
});
test("only a small exact count switches to reading every match", () => {
  assert.equal(isFewMatches({ n: 16, exact: true }), true);
  assert.equal(isFewMatches({ n: 37_593, exact: true }), false);
  assert.equal(isFewMatches({ n: 16, exact: false }), false);
  assert.equal(isFewMatches({ n: null, exact: false }), false);
});
