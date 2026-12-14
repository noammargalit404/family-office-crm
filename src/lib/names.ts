// Name normalization for name-based client matching (Hebrew + Latin).
// Must stay in step with how aliases are stored: entity_aliases.alias_key = exactKey(name).

const LEGAL_FORMS = new Set([
  "ltd", "limited", "llc", "lp", "llp", "inc", "corp", "co", "gmbh", "sa", "plc",
  "trust", "holdings", "holding", "foundation",
  "בעמ", // בע"מ after quote removal
]);

export type NormalizedName = {
  /** Script-preserving, word-order-independent name without legal forms. */
  key: string;
  /** Legal forms found in the name, sorted and joined with "+" ("" if none). */
  legalForm: string;
  /** key + legal form: what confirmed aliases are matched on exactly. */
  exactKey: string;
};

function tokens(raw: string): string[] {
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/["'׳״‘’]/g, "") // join, don't split: בע"מ, O'Brien
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

export function normalizeName(raw: string): NormalizedName {
  const all = tokens(raw);
  const forms = [...new Set(all.filter((t) => LEGAL_FORMS.has(t)))].sort();
  let core = all.filter((t) => !LEGAL_FORMS.has(t));
  if (core.length === 0) core = all; // a name that is only "Trust"
  const key = [...core].sort().join(" ");
  const legalForm = forms.join("+");
  return { key, legalForm, exactKey: `${key}|${legalForm}` };
}
