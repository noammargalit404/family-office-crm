// Finds the last approved value of the same holding for the same client, to spot sharp moves.
// Works with the browser client (review screen) and the server client (file reading).
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";

export type PreviousValue = { nav: number; currency: string | null; as_of_date: string | null };

export async function previousApproved(
  db: SupabaseClient<Database>,
  h: { id?: string; entity_id: string | null; isin: string | null; fund_name: string | null },
): Promise<PreviousValue | null> {
  if (!h.entity_id || (!h.isin && !h.fund_name)) return null;
  let q = db.from("holdings_records")
    .select("nav, currency, as_of_date")
    .eq("entity_id", h.entity_id).eq("status", "approved").not("nav", "is", null);
  q = h.isin ? q.eq("isin", h.isin) : q.eq("fund_name", h.fund_name!);
  if (h.id) q = q.neq("id", h.id);
  const { data, error } = await q
    .order("as_of_date", { ascending: false, nullsFirst: false })
    .order("approved_at", { ascending: false, nullsFirst: false })
    .limit(1);
  if (error) throw new Error(error.message);
  const row = data?.[0];
  return row && row.nav !== null ? { nav: row.nav, currency: row.currency, as_of_date: row.as_of_date } : null;
}
