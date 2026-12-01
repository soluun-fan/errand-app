/**
 * Other ways to write what someone typed into the map search (2026-12-01: OpenStreetMap misses a
 * lot of Ulaanbaatar, so a search that finds little is tried again with these). Pure, unit-tested.
 * - Latin typing ("nomin", "zaisan") → Cyrillic, the way Mongolians type on a Latin keyboard.
 * - Cyrillic brand names ("эмарт") → Latin, since shops are often in OSM by their Latin name.
 * - Ulaanbaatar shorthand ("13 хор", "бзд") → the full words.
 */

/** Longest first, so "kh" wins over "k" + "h". */
const LAT_TO_CYR: [string, string][] = [
  ["shch", "щ"],
  ["kh", "х"],
  ["ts", "ц"],
  ["ch", "ч"],
  ["sh", "ш"],
  ["zh", "ж"],
  ["ya", "я"],
  ["yu", "ю"],
  ["yo", "ё"],
  ["ye", "е"],
  ["ai", "ай"],
  ["ei", "эй"],
  ["oi", "ой"],
  ["ui", "уй"],
  ["ii", "ий"],
  ["a", "а"],
  ["b", "б"],
  ["v", "в"],
  ["w", "в"],
  ["g", "г"],
  ["d", "д"],
  ["e", "э"],
  ["j", "ж"],
  ["z", "з"],
  ["i", "и"],
  ["y", "й"],
  ["k", "к"],
  ["q", "к"],
  ["l", "л"],
  ["m", "м"],
  ["n", "н"],
  ["o", "о"],
  ["ö", "ө"],
  ["p", "п"],
  ["r", "р"],
  ["s", "с"],
  ["t", "т"],
  ["u", "у"],
  ["ü", "ү"],
  ["f", "ф"],
  ["h", "х"],
  ["x", "х"],
  ["c", "ц"],
];

const CYR_TO_LAT: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "yo",
  ж: "j",
  з: "z",
  и: "i",
  й: "i",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  ө: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ү: "u",
  ф: "f",
  х: "kh",
  ц: "ts",
  ч: "ch",
  ш: "sh",
  щ: "sh",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
};

/** Ulaanbaatar shorthand → the words OpenStreetMap uses. Whole words only. */
const SHORTHAND: [RegExp, string][] = [
  [/(^|\s)(\d+)\s*-?\s*(?:р\s+)?хор\.?(?=\s|$)/gu, "$1$2-р хороолол"],
  [/(^|\s)хор\.?(?=\s|$)/gu, "$1хороолол"],
  [/(^|\s)(\d+)\s*-?\s*(?:р\s+)?(?:байр|б\.)(?=\s|$)/gu, "$1$2-р байр"],
  [/(^|\s)бзд(?=\s|$)/gu, "$1Баянзүрх"],
  [/(^|\s)сбд(?=\s|$)/gu, "$1Сүхбаатар"],
  [/(^|\s)схд(?=\s|$)/gu, "$1Сонгинохайрхан"],
  [/(^|\s)хүд(?=\s|$)/gu, "$1Хан-Уул"],
  [/(^|\s)бгд(?=\s|$)/gu, "$1Баянгол"],
  [/(^|\s)чд(?=\s|$)/gu, "$1Чингэлтэй"],
  [/(^|\s)уб(?=\s|$)/gu, "$1Улаанбаатар"],
];

const hasLatin = (s: string) => /[a-zöü]/i.test(s);
const hasCyrillic = (s: string) => /[Ѐ-ӿ]/.test(s);

export function latinToCyrillic(s: string): string {
  let out = "";
  const low = s.toLocaleLowerCase();
  for (let i = 0; i < low.length;) {
    const hit = LAT_TO_CYR.find(([from]) => low.startsWith(from, i));
    if (hit) {
      out += hit[1];
      i += hit[0].length;
    } else {
      out += low[i];
      i += 1;
    }
  }
  return out;
}

export function cyrillicToLatin(s: string): string {
  return [...s.toLocaleLowerCase()].map((ch) => CYR_TO_LAT[ch] ?? ch).join("");
}

export function expandShorthand(s: string): string {
  return SHORTHAND.reduce((acc, [re, to]) => acc.replace(re, to), s.toLocaleLowerCase())
    .replace(/\s+/g, " ")
    .trim();
}

/** Up to two other ways to write `q`, most useful first; never the query itself or a repeat. */
export function queryVariants(q: string): string[] {
  const text = q.replace(/\s+/g, " ").trim();
  const out: string[] = [];
  const add = (v: string) => {
    const t = v.replace(/\s+/g, " ").trim();
    if (t.length >= 3 && t.toLocaleLowerCase() !== text.toLocaleLowerCase() && !out.includes(t)) out.push(t);
  };
  if (hasCyrillic(text)) {
    add(expandShorthand(text));
    if (!/\d/.test(text)) add(cyrillicToLatin(text)); // a brand name, not an address
  } else if (hasLatin(text)) {
    const cyr = latinToCyrillic(text);
    add(cyr);
    add(expandShorthand(cyr));
  }
  return out.slice(0, 2);
}
