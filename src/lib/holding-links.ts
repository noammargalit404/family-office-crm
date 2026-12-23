// "Same holding" links: ops confirm that two names (or a name and an ISIN) are one holding.
// Stored in corrections (stage "dedup"); the current_positions view applies them.
import { similarity } from "./names";

type Named = { isin: string | null; fund_name: string | null };

/** The key a file gives a holding, before links: the ISIN, else the lower-cased name. Same as the view. */
export function rawHoldingKey(h: Named): string | null {
  if (h.isin) return h.isin;
  if (h.fund_name) return `name:${h.fund_name.toLowerCase()}`;
  return null;
}

/** Scope of a "same holding" link from this key. */
export const linkScope = (key: string) => `holding:${key}`;
/** Scope of a "these are different" decision, so the pair isn't suggested again. */
export const differentScope = (a: string, b: string) => `holding-different:${[a, b].sort().join("|")}`;

export type Link = { scope_key: string; corrected_value: string | null };

/** Map of raw key → linked key, from active dedup corrections. */
export function linkMap(links: Link[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const l of links) {
    if (l.scope_key.startsWith("holding:") && l.corrected_value) m.set(l.scope_key.slice("holding:".length), l.corrected_value);
  }
  return m;
}

/** The key after links (one step, like the view). */
export function linkedKey(h: Named, links: Map<string, string>): string | null {
  const k = rawHoldingKey(h);
  return k === null ? null : (links.get(k) ?? k);
}

export type HoldingCandidate = Named & { id: string; currency: string | null; nav: number | null; as_of_date: string | null };
export type SameHoldingSuggestion = { candidate: HoldingCandidate; targetKey: string; score: number };

/** Names must be at least this close to be suggested. */
export const SAME_HOLDING_THRESHOLD = 0.8;

/**
 * Suggests one of the client's current holdings that is probably the same as this record
 * under another name. Never links by itself. Skips: records that already match a holding,
 * other currencies, two different ISINs, and pairs ops said are different.
 */
export function suggestSameHolding(
  record: Named & { currency: string | null },
  candidates: HoldingCandidate[],
  links: Link[],
): SameHoldingSuggestion | null {
  if (!record.fund_name) return null;
  const map = linkMap(links);
  const different = new Set(links.filter((l) => l.scope_key.startsWith("holding-different:")).map((l) => l.scope_key));
  const raw = rawHoldingKey(record);
  const mine = linkedKey(record, map);
  if (raw === null || mine === null) return null;
  if (candidates.some((c) => linkedKey(c, map) === mine)) return null; // already the same holding

  let best: SameHoldingSuggestion | null = null;
  for (const c of candidates) {
    if (!c.fund_name) continue;
    const target = linkedKey(c, map);
    if (target === null) continue;
    if (record.currency && c.currency && record.currency !== c.currency) continue;
    if (record.isin && c.isin && record.isin !== c.isin) continue; // two ISINs are two securities
    if (different.has(differentScope(raw, target))) continue;
    const score = similarity(record.fund_name, c.fund_name);
    if (score >= SAME_HOLDING_THRESHOLD && (!best || score > best.score)) best = { candidate: c, targetKey: target, score };
  }
  return best;
}
