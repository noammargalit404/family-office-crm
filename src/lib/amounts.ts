// Amounts typed by ops.

/** "1,200,000.50", "₪ 500 000" → number; "" → null; anything else, or a negative amount → "invalid". */
export function parseAmount(text: string): number | null | "invalid" {
  const s = text.replace(/[\s,₪$€£\u200e\u200f\u2066-\u2069]/g, "");
  if (s === "") return null;
  if (!/^\d+(\.\d+)?$/.test(s)) return "invalid";
  return Number(s);
}

/**
 * What to remember when an amount is typed again. Future files are matched on what THEY say, so the original
 * stays what the file said (often nothing), not the amount typed the time before.
 */
export function rememberedOriginal(
  current: number | null,
  active: { original_value: string | null; corrected_value: string | null } | null,
): number | null {
  if (active && active.corrected_value !== null && current !== null && Number(active.corrected_value) === current) {
    return active.original_value === null ? null : Number(active.original_value);
  }
  return current;
}
