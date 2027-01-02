/** Pure search helpers for the gallery (kept dependency-free so they can be unit-tested). */

// The trigram index (0005_search_index.sql) only helps when the pattern itself contains a trigram.
// For "%q%" that takes three letters in a row, or a shorter run with its word boundary inside q.
const INDEXABLE = /[\p{L}\p{N}]{3}|[\p{L}\p{N}]{2}[^\p{L}\p{N}]|[^\p{L}\p{N}][\p{L}\p{N}]/u;

/**
 * PostgREST `or` filter for a title/artist search; null when there is nothing to search for.
 * Matches anywhere in the text. One- and two-letter searches ("모네", "고흐") match the start of a word
 * instead, because "%모네%" can't use the index and would scan the whole table.
 */
export function searchFilter(input: string): string | null {
  const q = input.replace(/[,()%*\\"]/g, " ").trim(); // characters with a meaning in PostgREST filters or LIKE
  if (!/[\p{L}\p{N}]/u.test(q)) return null;
  const patterns = INDEXABLE.test(q) ? [`%${q}%`] : [`${q}%`, `% ${q}%`];
  return ["title", "artist"].flatMap((col) => patterns.map((p) => `${col}.ilike.${p}`)).join(",");
}

/**
 * True when a search found so few rows that reading and sorting all of them beats walking the table in id
 * order. The two cost about the same near 5,000 of 200,000 rows. An estimate is not trusted: it can be far off.
 */
export const isFewMatches = (count: { n: number | null; exact: boolean }) => count.exact && count.n != null && count.n <= 5000;
