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

export function recomputeFlags(r: ReviewRecord, today = new Date()): string[] {
  const kept = r.flags.filter((f) => !RECOMPUTED.test(f));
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
  return [...flags, ...kept];
}

/** What must be fixed before a holding can be approved. Other flags are warnings only. */
export function approvalBlockers(r: ReviewRecord): string[] {
  const b: string[] = [];
  if (!r.entity_id) b.push("Match it to a client");
  if (r.nav === null) b.push("Enter the value");
  if (!r.as_of_date) b.push("Enter the valuation date");
  if (!r.currency) b.push("Enter the currency");
  if (r.asset_class === "unknown") b.push("Set the asset type");
  return b;
}

/** Ready for one-click approval: nothing blocking and no warnings left. */
export function isClean(r: ReviewRecord): boolean {
  return approvalBlockers(r).length === 0 && r.flags.length === 0;
}
