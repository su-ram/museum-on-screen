import { createHash } from "node:crypto";

export interface TermsPage { museum: string; url: string; summary: string; fingerprints: string[] }
export type PageState = "같음" | "바뀜" | "읽지 못함";
export interface PageResult {
  museum: string; url: string; state: PageState;
  /** Why the page could not be read. */
  reason?: string;
  /** Text of rights sentences not in the baseline (results file only). */
  added: string[];
  removed: number;
  /** Fingerprints of the page as read now; empty when it could not be read. */
  current: string[];
}

const MIN_LENGTH = 40;
const RIGHTS = /copyright|licen[cs]e|cc0|creative commons|public domain|open access|commercial|permission|attribution|credit|trademark|logo|rights|reproduc|restrict|\bapi\b/;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };
const decode = (s: string) =>
  s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (m, d, h, n) => {
    const code = d ? Number(d) : h ? parseInt(h, 16) : undefined;
    if (code !== undefined) return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : " ";
    return ENTITIES[String(n).toLowerCase()] ?? m;
  });

/** Readable text: `<main>` if there is one, else `<body>` without script, style, nav, header and footer. */
export function pageText(html: string): string {
  let s = html.replace(/<!--[\s\S]*?-->/g, " ");
  const main = /<main\b[^>]*>([\s\S]*)<\/main\s*>/i.exec(s);
  const body = /<body\b[^>]*>([\s\S]*?)(?:<\/body\s*>|$)/i.exec(s);
  s = main ? main[1]! : body ? body[1]! : s;
  for (const tag of ["script", "style", "nav", "header", "footer"]) s = s.replace(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}\\s*>`, "gi"), " ");
  s = s.replace(/<\/?(?:p|div|li|ul|ol|h[1-6]|br|tr|td|th|table|section|article|aside|blockquote|dt|dd|dl)\b[^>]*>/gi, "\n").replace(/<[^>]*>/g, "");
  return decode(s);
}

/** Tidy sentences that talk about rights, lower-cased, without repeats. */
export function rightsSentences(html: string): string[] {
  const out = new Set<string>();
  for (const part of pageText(html).split(/\n+|(?<=[.!?])\s+/)) {
    const s = part.replace(/\s+/g, " ").trim().toLowerCase();
    if (s.length >= MIN_LENGTH && RIGHTS.test(s)) out.add(s);
  }
  return [...out];
}

export const fingerprint = (sentence: string) => createHash("sha256").update(sentence).digest("hex").slice(0, 16);

export type Fetcher = (url: string) => Promise<{ status: number; text: string }>;

export const defaultFetcher: Fetcher = async (url) => {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; museum-on-screen-terms-check/0.1)", Accept: "text/html" },
    signal: AbortSignal.timeout(30_000),
  });
  return { status: res.status, text: res.ok ? await res.text() : (await res.body?.cancel(), "") };
};

export async function checkPage(page: TermsPage, fetcher: Fetcher = defaultFetcher): Promise<PageResult> {
  const base = { museum: page.museum, url: page.url, added: [] as string[], removed: 0, current: [] as string[] };
  let text: string;
  try {
    const res = await fetcher(page.url);
    if (res.status < 200 || res.status >= 300) return { ...base, state: "읽지 못함", reason: `HTTP ${res.status}` };
    text = res.text;
  } catch (e) {
    return { ...base, state: "읽지 못함", reason: (e as Error).name === "TimeoutError" ? "시간 초과" : "접속 실패" };
  }
  const sentences = rightsSentences(text);
  if (!sentences.length) return { ...base, state: "읽지 못함", reason: "권리 문장이 없음" };
  const known = new Set(page.fingerprints);
  const now = new Map(sentences.map((s) => [fingerprint(s), s]));
  const added = [...now].filter(([f]) => !known.has(f)).map(([, s]) => s);
  const removed = page.fingerprints.filter((f) => !now.has(f)).length;
  return { ...base, state: added.length || removed ? "바뀜" : "같음", added, removed, current: [...now.keys()] };
}

export async function checkPages(pages: TermsPage[], fetcher: Fetcher = defaultFetcher): Promise<PageResult[]> {
  const out: PageResult[] = [];
  for (const p of pages) out.push(await checkPage(p, fetcher));
  return out;
}

/** New baseline from this run. A page that could not be read keeps its old fingerprints. */
export function updatedPages(pages: TermsPage[], results: PageResult[]): TermsPage[] {
  return pages.map((p, i) => (results[i]!.state === "읽지 못함" ? p : { ...p, fingerprints: results[i]!.current }));
}

export function termsMarkdown(results: PageResult[], pages: TermsPage[], checkedAt: string): string {
  const L = [`# 이용 약관 점검 결과`, ``, `점검: ${checkedAt}`, ``, `| 미술관 | 페이지 | 상태 | 비고 |`, `|---|---|---|---|`,
    ...results.map((r) => `| ${r.museum} | ${r.url} | ${r.state} | ${r.reason ?? (r.state === "바뀜" ? `새 문장 ${r.added.length}, 사라진 문장 ${r.removed}` : "")} |`), ``];
  results.forEach((r, i) => {
    if (r.state !== "바뀜") return;
    L.push(`## ${r.museum} — ${r.url}`, ``, `기준 요약: ${pages[i]!.summary}`, ``, `사라진 문장 ${r.removed}개`, ``);
    if (r.added.length) L.push(`새 문장:`, ``, ...r.added.map((s) => `- ${s.replace(/\n/g, " ")}`), ``);
  });
  return L.join("\n");
}
