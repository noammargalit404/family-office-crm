// Pure rules for the review queue: which flags apply and what blocks approval.
import type { AssetClass } from "./extraction";

export type ReviewRecord = {
  entity_id: string | null;
  nav: number | null;
  as_of_date: string | null;
  currency: string | null;
  asset_class: AssetClass;
  fund_name: string | null;
  source: string;
  flags: string[];
};

const STRUCTURED_NOTE_WORDS = /barrier|autocall|auto-call|reverse convertible|(equity|index)[- ]linked|yield note|structured|\bnote\b/i;

/** Flags that depend on the record's current values; recomputed after every edit. Others are kept. */
const RECOMPUTED = /^(client_not_linked|missing_nav|missing_as_of_date|missing_currency|stale_\d+d|as_of_date_in_future|classification_unknown|possible_structured_note)$/;
/** Set by the reader when the name alone isn't enough; gone once a client is matched. */
const MATCH = /^(same_name_clients|new_account_for_name)$/;
const JUMP = /^nav_jump_[+-]?\d+pct$/;

/** A move larger than this (as a fraction) from the last approved value is flagged. */
export const JUMP_THRESHOLD = 0.25;

/** "nav_jump_+40pct" when the value moved more than the threshold, else null. Different currencies aren't compared. */
export function jumpFlag(
  nav: number | null, currency: string | null,
  previous: { nav: number; currency: string | null } | null,
): string | null {
  if (nav === null || !previous || previous.nav === 0) return null;
  if (currency && previous.currency && currency !== previous.currency) return null;
  const change = nav / previous.nav - 1;
  if (Math.abs(change) <= JUMP_THRESHOLD) return null;
  const pct = Math.round(change * 100);
  return `nav_jump_${pct > 0 ? "+" : ""}${pct}pct`;
}

/**
 * Recalculates the value-based flags. Pass `previous` (the last approved value, or null if there is none)
 * to recalculate the value-jump flag too; leave it out to keep the existing one.
 */
export function recomputeFlags(
  r: ReviewRecord, today = new Date(), previous?: { nav: number; currency: string | null } | null,
): string[] {
  const kept = r.flags.filter((f) => !RECOMPUTED.test(f) && !(r.entity_id && MATCH.test(f)) && (previous === undefined || !JUMP.test(f)));
  const flags: string[] = [];
  if (!r.entity_id) flags.push("client_not_linked");
  if (r.nav === null) flags.push("missing_nav");
  if (!r.as_of_date) flags.push("missing_as_of_date");
  else {
    const lag = Math.floor((today.getTime() - Date.parse(r.as_of_date)) / 86_400_000);
    if (lag > (r.source === "sanapir" ? 5 : 120)) flags.push(`stale_${lag}d`);
    if (lag < -1) flags.push("as_of_date_in_future");
  }
  if (r.asset_class === "unknown") flags.push("classification_unknown");
  else if (r.asset_class === "bond" && r.fund_name && STRUCTURED_NOTE_WORDS.test(r.fund_name)) flags.push("possible_structured_note");
  if (!r.currency) flags.push("missing_currency");
  if (previous !== undefined) {
    const j = jumpFlag(r.nav, r.currency, previous);
    if (j) flags.push(j);
  }
  return [...flags, ...kept];
}

export type Blocker = "client" | "value" | "date" | "currency" | "type";

/** What must be fixed before a holding can be approved (codes; the screen translates them). Other flags are warnings only. */
export function approvalBlockers(r: ReviewRecord): Blocker[] {
  const b: Blocker[] = [];
  if (!r.entity_id) b.push("client");
  if (r.nav === null) b.push("value");
  if (!r.as_of_date) b.push("date");
  if (!r.currency) b.push("currency");
  if (r.asset_class === "unknown") b.push("type");
  return b;
}

/** Ready for one-click approval: nothing blocking and no warnings left. */
export function isClean(r: ReviewRecord): boolean {
  return approvalBlockers(r).length === 0 && r.flags.length === 0;
}
