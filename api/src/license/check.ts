import { CHECKERS, SKIPPED_BY_DEFAULT } from "./registry.js";
import { errorKind, setRetryDelay } from "./common.js";
import type { CheckArtwork, Checker, CheckContext, Status, Verdict } from "./types.js";

export interface MuseumSummary {
  total: number; open: number; closed: number; missing: number; failed: number; suspicious: boolean; error?: string;
}
export interface Finding {
  id: string; museum: string; external_id: string; title: string; artist: string; source_url: string;
  status: "closed" | "missing"; value: string | null; new: boolean;
}
export interface Report {
  startedAt: string; finishedAt: string; museums: Record<string, MuseumSummary>; findings: Finding[];
}

/** Over this many closed+missing, and over 2% of the museum, the museum's data probably changed shape rather than its works. */
export const SUSPICIOUS_MIN = 50;
export const SUSPICIOUS_SHARE = 0.02;

export function pickMuseums(artworks: CheckArtwork[], wanted: string[]): CheckArtwork[] {
  return wanted.length ? artworks.filter((a) => wanted.includes(a.museum)) : artworks.filter((a) => !SKIPPED_BY_DEFAULT.includes(a.museum));
}

export async function runCheck(
  artworks: CheckArtwork[],
  { ctx, previous, checkers = CHECKERS, now = () => new Date() }: { ctx: CheckContext; previous?: Report; checkers?: Record<string, Checker>; now?: () => Date },
): Promise<Report> {
  setRetryDelay(ctx.baseDelayMs);
  const startedAt = now().toISOString();
  const seen = new Set((previous?.findings ?? []).map((f) => `${f.museum}:${f.external_id}`));
  const byMuseum = new Map<string, CheckArtwork[]>();
  for (const a of artworks) byMuseum.set(a.museum, [...(byMuseum.get(a.museum) ?? []), a]);

  const museums: Report["museums"] = {};
  const findings: Finding[] = [];
  for (const [museum, list] of [...byMuseum].sort(([a], [b]) => a.localeCompare(b))) {
    const s: MuseumSummary = { total: list.length, open: 0, closed: 0, missing: 0, failed: 0, suspicious: false };
    museums[museum] = s;
    const checker = checkers[museum];
    let verdicts = new Map<string, Verdict>();
    if (!checker) s.error = "확인 방법 없음";
    else {
      try { verdicts = await checker(list, ctx); }
      catch (e) { s.error = errorKind(e); }
    }
    for (const a of list) {
      const v: Verdict = verdicts.get(a.external_id) ?? { status: "failed" };
      if (!checker) continue; // nothing was asked: the error line says so
      const status: Status = s.error ? "failed" : v.status;
      s[status]++;
      if (status === "closed" || status === "missing") {
        findings.push({
          id: a.id, museum, external_id: a.external_id, title: a.title, artist: a.artist, source_url: a.source_url,
          status, value: v.value ?? null, new: !seen.has(`${museum}:${a.external_id}`),
        });
      }
    }
    const changed = s.closed + s.missing;
    s.suspicious = changed > SUSPICIOUS_MIN && changed > s.total * SUSPICIOUS_SHARE;
  }
  return { startedAt, finishedAt: now().toISOString(), museums, findings };
}

/** Could not tell anything: no method, an error, or nothing but `failed`. */
const unusable = (s: MuseumSummary) => !!s.error || s.failed === s.total;
export const allFailed = (r: Report) => { const all = Object.values(r.museums); return all.length > 0 && all.every(unusable); };

/** One line per museum, numbers only: this goes to a public run log. */
export function screenLines(r: Report): string[] {
  return Object.entries(r.museums).map(([m, s]) =>
    `${m}: 전체 ${s.total}, 공개 ${s.open}, 닫힘 ${s.closed}, 없음 ${s.missing}, 확인 못 함 ${s.failed}${s.suspicious ? ", 이상 신호" : ""}${s.error ? ` (${s.error})` : ""}`);
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\s+/g, " ");

export function reportMarkdown(r: Report): string {
  const fresh = r.findings.filter((f) => f.new).length;
  const L = [
    `# 라이선스 점검 결과`, ``,
    `새로 바뀐 작품 ${fresh}점 (전체 ${r.findings.length}점)`, ``,
    `점검: ${r.startedAt} ~ ${r.finishedAt}`, ``,
    `| 미술관 | 전체 | 공개 | 닫힘 | 없음 | 확인 못 함 | 이상 신호 | 비고 |`, `|---|---|---|---|---|---|---|---|`,
    ...Object.entries(r.museums).map(([m, s]) => `| ${m} | ${s.total} | ${s.open} | ${s.closed} | ${s.missing} | ${s.failed} | ${s.suspicious ? "예" : "-"} | ${s.error ?? ""} |`),
    ``,
  ];
  const sus = Object.entries(r.museums).filter(([, s]) => s.suspicious).map(([m]) => m);
  if (sus.length) L.push(`> 이상 신호: ${sus.join(", ")} — 작품이 아니라 미술관의 자료 모양이 바뀌었을 수 있어요. 먼저 원 출처를 직접 확인하세요.`, ``);
  L.push(`## 작품 목록`, ``);
  if (!r.findings.length) L.push(`닫히거나 사라진 작품이 없어요.`);
  else L.push(`| 새로 | 미술관 | 번호 | 제목 | 작가 | 판정 | 원 출처 값 | 주소 |`, `|---|---|---|---|---|---|---|---|`,
    ...r.findings.map((f) => `| ${f.new ? "새로" : ""} | ${f.museum} | ${cell(f.external_id)} | ${cell(f.title)} | ${cell(f.artist)} | ${f.status === "closed" ? "닫힘" : "없음"} | ${cell(f.value ?? "")} | ${f.source_url} |`));
  return L.join("\n") + "\n";
}
