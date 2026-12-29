// Finds the last approved value of the same holding for the same client, to spot sharp moves.
// Works with the browser client (review screen) and the server client (file reading).
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import { accountKey } from "@/lib/client-match";

export type PreviousValue = { nav: number; currency: string | null; as_of_date: string | null };

type Candidate = { nav: number | null; currency: string | null; as_of_date: string | null; admin_id: string | null };

/** The newest value of the same account. `rows` hold one client's same holding, newest first. */
export function pickPrevious(rows: Candidate[], adminId: string | null): PreviousValue | null {
  // Same account only. When an account number is missing, compare only if the holding is in a single account.
  const mine = accountKey(adminId);
  const accounts = new Set(rows.map((d) => accountKey(d.admin_id)).filter((k) => k !== null));
  if (mine) accounts.add(mine);
  const row = rows.find((d) => accountKey(d.admin_id) === mine || (accounts.size <= 1 && (!mine || !d.admin_id)));
  return row && row.nav !== null ? { nav: row.nav, currency: row.currency, as_of_date: row.as_of_date } : null;
}

export async function previousApproved(
  db: SupabaseClient<Database>,
  h: { id?: string; entity_id: string | null; isin: string | null; fund_name: string | null; admin_id: string | null },
): Promise<PreviousValue | null> {
  if (!h.entity_id || (!h.isin && !h.fund_name)) return null;
  let q = db.from("holdings_records")
    .select("nav, currency, as_of_date, admin_id")
    .eq("entity_id", h.entity_id).eq("status", "approved").not("nav", "is", null);
  q = h.isin ? q.eq("isin", h.isin) : q.eq("fund_name", h.fund_name!);
  if (h.id) q = q.neq("id", h.id);
  const { data, error } = await q
    .order("as_of_date", { ascending: false, nullsFirst: false })
    .order("approved_at", { ascending: false, nullsFirst: false })
    .limit(50);
  if (error) throw new Error(error.message);
  return pickPrevious(data ?? [], h.admin_id);
}
