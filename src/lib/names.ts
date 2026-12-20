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

// ---------------- fuzzy suggestions (never auto-link) ----------------

const HE: Record<string, string> = {
  א: "", ב: "b", ג: "g", ד: "d", ה: "h", ו: "v", ז: "z", ח: "h", ט: "t", י: "", כ: "k", ך: "k", ל: "l", מ: "m",
  ם: "m", נ: "n", ן: "n", ס: "s", ע: "", פ: "p", ף: "p", צ: "ts", ץ: "ts", ק: "k", ר: "r", ש: "s", ת: "t",
};

/** Consonant skeleton so Hebrew and Latin spellings can be compared (כהן ~ Cohen ~ Kohen). */
export function skeleton(token: string): string {
  let s = token;
  for (const [a, b] of [["tz", "ts"], ["ph", "p"], ["kh", "h"], ["ch", "h"], ["sh", "s"]] as const) s = s.split(a).join(b);
  s = s.split("x").join("ks").replace(/[cq]/g, "k").replace(/f/g, "p").replace(/w/g, "v");
  s = [...s].map((c) => (c in HE ? (HE[c] ?? "") : c)).join("");
  return s.replace(/[aeiouy]/g, "").replace(/(.)\1+/g, "$1");
}

/** Ratcliff/Obershelp similarity (same idea as Python's difflib ratio), 0..1. */
export function ratio(a: string, b: string): number {
  if (!a || !b) return 0;
  let matches = 0;
  const rec = (al: number, ah: number, bl: number, bh: number) => {
    let best = 0, bi = al, bj = bl;
    for (let i = al; i < ah; i++) {
      for (let j = bl; j < bh; j++) {
        let k = 0;
        while (i + k < ah && j + k < bh && a[i + k] === b[j + k]) k++;
        if (k > best) { best = k; bi = i; bj = j; }
      }
    }
    if (!best) return;
    matches += best;
    rec(al, bi, bl, bj);
    rec(bi + best, ah, bj + best, bh);
  };
  rec(0, a.length, 0, b.length);
  return (2 * matches) / (a.length + b.length);
}

export function similarity(a: string, b: string): number {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  const ska = na.key.split(" ").map(skeleton).filter(Boolean).sort().join(" ");
  const skb = nb.key.split(" ").map(skeleton).filter(Boolean).sort().join(" ");
  // A skeleton-only match is capped below 1 so it never looks like an exact match.
  return Math.max(ratio(na.key, nb.key), 0.92 * ratio(ska, skb));
}

export type Suggestion = { entityId: string; score: number; matchedName: string; legalFormDiffers: boolean };

/** Suggests clients for a name as written. Pairs that ops rejected are never suggested. */
export function suggestClients(
  name: string,
  clients: { id: string; names: string[]; rejectedKeys: string[] }[],
  threshold = 0.75,
): Suggestion[] {
  const n = normalizeName(name);
  const out: Suggestion[] = [];
  for (const c of clients) {
    if (c.rejectedKeys.includes(n.exactKey)) continue;
    let best: Suggestion | null = null;
    for (const cn of c.names) {
      const score = similarity(name, cn);
      if (score >= threshold && (!best || score > best.score)) {
        best = { entityId: c.id, score, matchedName: cn, legalFormDiffers: normalizeName(cn).legalForm !== n.legalForm };
      }
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 5);
}
