import type { CategoryId } from "@/lib/engine";

/**
 * Guess the kind of task from what someone typed in search ("буйдан зөөх" → carry), so posting
 * can skip the "what kind?" step (PleaseHelp-style "related task"). Pure and tested; when unsure
 * it returns null and the person picks. The words live in the `category_keywords` table (Ops
 * edits them at /ops/content); `loadKeywords()` in content.ts reads them.
 *
 * A word matches the start of a typed word ("зөө" → "зөөх"); words of 1–2 letters must match a
 * whole word ("эм" is medicine, not "эмээ"); words with a space match as a phrase.
 */
export type Keywords = Partial<Record<CategoryId, readonly string[]>>;

/** Order matters on ties: the more specific kinds first (a "deliver documents" isn't shopping). */
const ORDER: readonly CategoryId[] = [
  // specific kinds first: "угаалтуурын хоолой засах" is plumbing, not small repair
  "childcare",
  "eldercare",
  "plumbing",
  "electrical",
  "cleaning",
  "assembly",
  "trash",
  "escort",
  "dayjob",
  "carry",
  "queue",
  "repair",
  "deliver",
  "shop",
];

/**
 * Mongolian typed in Latin letters ("talh avah", "hog hayah") → Cyrillic, so the guess works when
 * someone's phone has no Cyrillic keyboard (2026-12-02). Two-letter sounds first; "q"/"ö" is ө,
 * "ü" is ү, "x"/"h" is х. Vowels Latin can't tell apart (о/ө, у/ү, е/э) are folded by `fold()`.
 */
const LATIN: readonly [string, string][] = [
  ["kh", "х"],
  ["ts", "ц"],
  ["ch", "ч"],
  ["sh", "ш"],
  ["ya", "я"],
  ["yo", "ё"],
  ["yu", "ю"],
  ["ye", "е"],
  ["a", "а"],
  ["b", "б"],
  ["v", "в"],
  ["w", "в"],
  ["g", "г"],
  ["d", "д"],
  ["e", "э"],
  ["z", "з"],
  ["j", "ж"],
  ["i", "и"],
  ["y", "у"],
  ["k", "к"],
  ["l", "л"],
  ["m", "м"],
  ["n", "н"],
  ["o", "о"],
  ["p", "п"],
  ["r", "р"],
  ["s", "с"],
  ["t", "т"],
  ["u", "у"],
  ["f", "ф"],
  ["h", "х"],
  ["x", "х"],
  ["c", "ц"],
  ["q", "ө"],
  ["ö", "ө"],
  ["ü", "ү"],
];

export function latinToCyrillic(text: string): string {
  let out = "";
  const s = text.toLowerCase();
  for (let i = 0; i < s.length;) {
    const pair = LATIN.find(([l]) => s.startsWith(l, i));
    out += pair ? pair[1] : s[i];
    i += pair ? pair[0].length : 1;
  }
  return out;
}

/** Letters a Latin spelling can't tell apart, made the same on both sides of a comparison. */
const fold = (s: string) => s.replace(/ө/g, "о").replace(/ү/g, "у").replace(/е/g, "э").replace(/й/g, "и");

const clean = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

function matcher(s: string, norm: (k: string) => string) {
  const words = s.split(" ");
  const padded = ` ${s} `;
  return (k: string) => {
    const w = norm(k.toLowerCase().trim());
    if (!w) return false;
    if (w.includes(" ")) return padded.includes(` ${w}`);
    return w.length <= 2 ? words.includes(w) : words.some((x) => x.startsWith(w));
  };
}

export function guessCategory(text: string | null | undefined, keywords: Keywords): CategoryId | null {
  const s = clean(text ?? "");
  if (s.length < 3) return null;
  const direct = matcher(s, (k) => k);
  // Latin letters: also try the Mongolian reading, so "talh" finds "талх" and "assemble" still finds "assemble"
  const latin = /[a-z]/.test(s) ? matcher(fold(latinToCyrillic(s)), fold) : null;
  const hit = (k: string) => direct(k) || (latin?.(k) ?? false);
  let best: CategoryId | null = null;
  let bestHits = 0;
  for (const cat of ORDER) {
    const hits = (keywords[cat] ?? []).filter(hit).length;
    if (hits > bestHits) {
      best = cat;
      bestHits = hits;
    }
  }
  return best;
}
