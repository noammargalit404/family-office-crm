import type { MessageKey } from "./i18n/en";

type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

const FIXED = [
  "client_not_linked", "missing_nav", "missing_as_of_date", "missing_currency",
  "as_of_date_in_future", "classification_unknown", "possible_structured_note", "invested_carried_forward",
  "same_name_clients", "new_account_for_name",
] as const;

/** Readable label for a holdings_records flag, in the current language. */
export function flagLabel(flag: string, t: T): string {
  const stale = flag.match(/^stale_(\d+)d$/);
  if (stale) return t("flag.stale", { n: stale[1] ?? "" });
  const low = flag.match(/^low_confidence_([\d.]+)$/);
  if (low) return t("flag.lowConfidence", { n: Math.round(Number(low[1]) * 100) });
  const jump = flag.match(/^nav_jump_([+-]?\d+)pct$/);
  if (jump) return t("flag.jump", { n: jump[1] ?? "" });
  return (FIXED as readonly string[]).includes(flag) ? t(`flag.${flag as (typeof FIXED)[number]}`) : flag.replace(/_/g, " ");
}
