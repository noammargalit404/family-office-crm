// Decides which client a statement belongs to: by name, and by account number so that two
// clients with the same name are never mixed. Never guesses; when unsure, ops decide.

/** Account number without separators, so "318-123921" and "318 123921" are the same. Null when empty. */
export function accountKey(raw: string | null | undefined): string | null {
  const k = (raw ?? "").normalize("NFKC").toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
  return k || null;
}

/** Last 4 characters, to tell clients apart on screen. */
export function shortAccount(raw: string): string {
  return `…${(accountKey(raw) ?? raw).slice(-4)}`;
}

/** Corrections-ledger scopes (stage "entity_match"). */
export const accountScope = (key: string) => `account:${key}`;
export const notAccountScope = (key: string, entityId: string) => `account:${key}|not:${entityId}`;

export type MatchReason = "account" | "name" | "same_name" | "new_account" | "unknown";

/** Review flags set when the name alone isn't enough. */
export const MATCH_FLAGS: Partial<Record<MatchReason, string>> = {
  same_name: "same_name_clients",
  new_account: "new_account_for_name",
};

export function decideClient(input: {
  /** Clients whose confirmed names include the name on the statement. */
  candidates: string[];
  account: string | null;
  /** Known account keys per client (approved holdings and ops decisions). */
  accountsOf: Map<string, Set<string>>;
  /** Clients that ops said this account does NOT belong to. */
  notThese?: Set<string>;
}): { entityId: string | null; reason: MatchReason } {
  const candidates = [...new Set(input.candidates)].filter((id) => !input.notThese?.has(id));
  if (candidates.length === 0) return { entityId: null, reason: "unknown" };
  const only = candidates.length === 1 ? candidates[0]! : null;
  const key = input.account;
  if (key === null) return only ? { entityId: only, reason: "name" } : { entityId: null, reason: "same_name" };

  const owners = candidates.filter((id) => input.accountsOf.get(id)?.has(key));
  if (owners.length === 1) return { entityId: owners[0]!, reason: "account" };
  if (!only) return { entityId: null, reason: "same_name" };
  // First account ever seen for this client: the name is enough. A further account needs a yes from ops.
  if (!input.accountsOf.get(only)?.size) return { entityId: only, reason: "name" };
  return { entityId: null, reason: "new_account" };
}

/** Accounts per client, as printed, without repeats. */
export function groupAccounts(rows: { entity_id: string | null; admin_id: string | null }[]): Map<string, string[]> {
  const seen = new Map<string, Map<string, string>>();
  for (const r of rows) {
    const k = accountKey(r.admin_id);
    if (!r.entity_id || !k || !r.admin_id) continue;
    const m = seen.get(r.entity_id) ?? new Map<string, string>();
    if (!m.has(k)) m.set(k, r.admin_id.trim());
    seen.set(r.entity_id, m);
  }
  return new Map([...seen].map(([id, m]) => [id, [...m.values()]]));
}

/**
 * Account of each row of ONE client, by the same rule as the current_positions view. A row without an account
 * number takes the client's only account for that source, else the only account that holds the asset, else "".
 */
export function resolveAccounts<T extends { id: string; source: string | null; admin_id?: string | null }>(
  rows: T[],
  assetOf: (r: T) => string,
): Map<string, string> {
  const bySource = new Map<string, Set<string>>();
  const byAsset = new Map<string, Set<string>>();
  const add = (m: Map<string, Set<string>>, k: string, v: string) => m.set(k, (m.get(k) ?? new Set<string>()).add(v));
  for (const r of rows) {
    const k = accountKey(r.admin_id);
    if (!k) continue;
    add(bySource, r.source ?? "", k);
    add(byAsset, assetOf(r), k);
  }
  const single = (s: Set<string> | undefined) => (s?.size === 1 ? [...s][0] : undefined);
  return new Map(rows.map((r) => [r.id, accountKey(r.admin_id) ?? single(bySource.get(r.source ?? "")) ?? single(byAsset.get(assetOf(r))) ?? ""]));
}
