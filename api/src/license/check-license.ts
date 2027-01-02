/**
 * Asks each museum again whether the artworks we hold are still open (CC0 / public domain).
 * Without --save it only reports: nothing is written to the database. See docs/license-check.md.
 *
 *   npm run check:license -- [--out data/license-report] [--museum cleveland --museum met] [--artworks file.json] [--save [--terms terms.json]]
 *
 * The screen gets numbers per museum only: the run log is public. Database trouble is named by kind only.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { allFailed, checkAll, pickMuseums, reportMarkdown, screenLines } from "./check.js";
import { dbErrorKind, openDb, readArtworks } from "./db.js";
import { SKIPPED_BY_DEFAULT } from "./registry.js";
import { saveLines, saveRun, type SaveStats } from "./save.js";
import type { CheckArtwork } from "./types.js";

const { values } = parseArgs({
  options: {
    out: { type: "string", default: "data/license-report" }, museum: { type: "string", multiple: true, default: [] },
    artworks: { type: "string" }, save: { type: "boolean", default: false }, terms: { type: "string" },
  },
});
const wanted = values.museum ?? [];

let terms: unknown[] = [];
if (values.terms) {
  try {
    const pages = (JSON.parse(readFileSync(values.terms, "utf8")) as { pages?: unknown }).pages;
    if (!Array.isArray(pages)) throw new Error("no pages");
    terms = pages;
  } catch {
    console.error("약관 결과(--terms)를 읽지 못했어요");
    process.exit(1);
  }
}

let artworks: CheckArtwork[];
try {
  if (values.artworks) artworks = pickMuseums(JSON.parse(readFileSync(values.artworks, "utf8")) as CheckArtwork[], wanted);
  else {
    const db = await openDb(process.env);
    try { artworks = await readArtworks(db, wanted, SKIPPED_BY_DEFAULT); }
    finally { await db.close().catch(() => {}); } // the check takes long: no connection is held meanwhile
  }
} catch (e) {
  console.error(values.artworks ? "작품 목록을 읽지 못했어요" : `작품 목록을 읽지 못했어요: ${dbErrorKind(e)}`);
  process.exit(1);
}

const run = await checkAll(artworks, { ctx: { env: process.env } });
const { report } = run;

let stats: Record<string, SaveStats> | undefined;
let saveFailed = false;
if (values.save) {
  try {
    const db = await openDb(process.env);
    try { stats = await saveRun(db, run, artworks, terms); }
    finally { await db.close().catch(() => {}); }
  } catch (e) {
    saveFailed = true;
    console.error(`DB에 저장하지 못했어요(아무것도 바뀌지 않았어요): ${dbErrorKind(e)}`);
  }
}

mkdirSync(values.out!, { recursive: true });
writeFileSync(`${values.out}/report.json`, JSON.stringify(report, null, 2) + "\n");
writeFileSync(`${values.out}/report.md`, reportMarkdown(report));
for (const line of screenLines(report)) console.log(line);
if (stats) {
  for (const line of saveLines(report, stats)) console.log(line);
  console.log(`새로 들어간 작품 ${report.findings.filter((f) => f.new).length}점, 결과는 ${values.out} 에 썼어요`);
} else console.log(`닫히거나 사라진 작품 ${report.findings.length}점, 결과는 ${values.out} 에 썼어요${values.save ? "" : " (DB에는 쓰지 않았어요)"}`);
process.exit(saveFailed || allFailed(report) ? 1 : 0);
