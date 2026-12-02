/**
 * Things the terms say helpers may not buy for others (medicine, alcohol, tobacco). A soft check on
 * what the customer typed: the post screen shows a notice, it never blocks, because a word alone
 * can't tell "эм" (medicine) from a legitimate task. Same matching as category-guess: words of 1–2
 * letters must be a whole word ("эм" is medicine, "эмээ" is grandma); longer ones match a word start.
 */
export type RestrictedKind = "medicine" | "alcohol" | "tobacco";

const WORDS: Record<RestrictedKind, readonly string[]> = {
  medicine: ["эм", "эмийн сан", "эмийн", "антибиотик", "парацетамол", "medicine", "pharmacy", "emiin san"],
  alcohol: ["архи", "пиво", "шар айраг", "дарс", "коньяк", "виски", "vodka", "beer", "wine", "alcohol", "arhi", "piwo", "pivo"],
  tobacco: ["тамхи", "сигар", "вейп", "cigarette", "tobacco", "vape", "tamhi"],
};

export function restrictedItem(text: string | null | undefined): RestrictedKind | null {
  const s = (text ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  if (!s) return null;
  const words = s.split(" ");
  const padded = ` ${s} `;
  const hit = (w: string) =>
    w.includes(" ") ? padded.includes(` ${w}`) : w.length <= 2 ? words.includes(w) : words.some((x) => x.startsWith(w));
  for (const kind of ["medicine", "alcohol", "tobacco"] as const) if (WORDS[kind].some(hit)) return kind;
  return null;
}
