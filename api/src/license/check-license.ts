/**
 * Asks each museum again whether the artworks we hold are still open (CC0 / public domain). Reports only:
 * it never hides, deletes or writes anything in the database. See docs/license-check.md.
 *
 *   npm run check:license -- [--out data/license-report] [--museum cleveland --museum met] [--artworks file.json] [--previous report.json]
 *
 * The screen gets numbers per museum only: the run log is public.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { allFailed, pickMuseums, reportMarkdown, runCheck, screenLines, type Report } from "./check.js";
import { readArtworks } from "./db.js";
import { SKIPPED_BY_DEFAULT } from "./registry.js";
import type { CheckArtwork } from "./types.js";

const { values } = parseArgs({
  options: { out: { type: "string", default: "data/license-report" }, museum: { type: "string", multiple: true, default: [] }, artworks: { type: "string" }, previous: { type: "string" } },
});
const wanted = values.museum ?? [];

let previous: Report | undefined;
if (values.previous) {
  try { previous = JSON.parse(readFileSync(values.previous, "utf8")) as Report; }
  catch { console.log("지난 결과를 읽지 못해 모두 새로 바뀐 것으로 표시해요"); }
}

let artworks: CheckArtwork[];
try {
  artworks = values.artworks
    ? pickMuseums(JSON.parse(readFileSync(values.artworks, "utf8")) as CheckArtwork[], wanted)
    : await readArtworks(process.env, wanted, SKIPPED_BY_DEFAULT);
} catch {
  console.error("작품 목록을 읽지 못했어요");
  process.exit(1);
}

const report = await runCheck(artworks, { ctx: { env: process.env }, previous });
mkdirSync(values.out!, { recursive: true });
writeFileSync(`${values.out}/report.json`, JSON.stringify(report, null, 2) + "\n");
writeFileSync(`${values.out}/report.md`, reportMarkdown(report));
for (const line of screenLines(report)) console.log(line);
console.log(`새로 바뀐 작품 ${report.findings.filter((f) => f.new).length}점, 결과는 ${values.out} 에 썼어요`);
process.exit(allFailed(report) ? 1 : 0);
