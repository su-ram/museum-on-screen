/**
 * Checks whether the museums' terms pages changed since the fingerprints in terms.json. Reports only.
 *
 *   npm run check:terms -- [--out data/license-report] [--update]
 *
 * The screen gets each page's state only; the new sentences go to terms.json / terms.md in --out.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { checkPages, termsMarkdown, updatedPages, type TermsPage } from "./terms.js";

const file = new URL("./terms.json", import.meta.url);
const { values } = parseArgs({ options: { out: { type: "string", default: "data/license-report" }, update: { type: "boolean", default: false } } });

const config = JSON.parse(readFileSync(file, "utf8")) as { pages: TermsPage[] };
const results = await checkPages(config.pages);
const checkedAt = new Date().toISOString();

mkdirSync(values.out!, { recursive: true });
writeFileSync(`${values.out}/terms.json`, JSON.stringify({ checkedAt, pages: results.map(({ current: _current, ...r }) => r) }, null, 2) + "\n");
writeFileSync(`${values.out}/terms.md`, termsMarkdown(results, config.pages, checkedAt));
for (const r of results) console.log(`${r.museum} ${r.url}: ${r.state}${r.reason ? ` (${r.reason})` : ""}`);

if (values.update) {
  writeFileSync(file, JSON.stringify({ pages: updatedPages(config.pages, results) }, null, 2) + "\n");
  console.log("기준 지문을 새로 만들었어요");
}
