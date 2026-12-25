import { accountKey } from "./client-match";

/** Correction scope for value fixes: same source + same holding name + field. Shared by the reader and the review screen. */
export function valueScope(r: { source: string; fund_name: string | null }, field: "nav" | "as_of_date" | "currency" | "contributions_cumulative" | "distributions_cumulative") {
  return `${r.source}|${(r.fund_name ?? "").trim().toLowerCase()}|${field}`;
}

/**
 * Scope for the amount invested / paid back. These belong to one client's holding, so they are remembered
 * per client and account, never copied to another client in the same fund. Null until a client is matched.
 */
export function investedScope(
  r: { source: string; fund_name: string | null; entity_id: string | null; admin_id: string | null },
  field: "contributions_cumulative" | "distributions_cumulative",
): string | null {
  if (!r.entity_id) return null;
  return `${valueScope(r, field)}|client:${r.entity_id}|account:${accountKey(r.admin_id) ?? ""}`;
}
