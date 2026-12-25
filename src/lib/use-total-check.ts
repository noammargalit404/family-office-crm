import { useQuery } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { accountKey } from "@/lib/client-match";
import { isCounted } from "@/lib/positions";
import { canCompare, checkStatement, newestStatements, rowsOfTotal, type CheckRow, type NewestStatement, type StatementCheck } from "@/lib/statement-totals";

export type StillCounted = { id: string; fund_name: string | null; nav: number | null; currency: string | null; as_of_date: string | null };
export type TotalCheckItem = NewestStatement & {
  entityId: string | null;
  clientName: string | null;
  /** Null when the statement prints no total or holds several currencies. */
  check: StatementCheck | null;
  /** Holdings from older statements of the same account and source that this statement doesn't list but totals still count. */
  stillCounted: StillCounted[];
};

const PAGE = 1000;
/** The database returns at most 1,000 rows per request. */
async function allPages<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return out;
  }
}

/** Compares the newest statement of every account with what was approved from it and with what is counted today. */
export function useTotalCheck() {
  return useQuery({
    // Under "holdings_records" so that approving, rejecting and matching refresh it.
    queryKey: ["holdings_records", "total-check"],
    queryFn: async () => {
      const files = await allPages((a, b) => supabase.from("raw_files")
        .select("id, filename, source, received_at, statement_totals").eq("status", "extracted").order("id").range(a, b));
      const notChecked = files.filter((f) => f.statement_totals === null).map((f) => ({ id: f.id, filename: f.filename }));
      const newest = newestStatements(files);
      const ids = [...new Set(newest.map((n) => n.file.id))];
      const rows: (CheckRow & { raw_file_id: string | null; entity_id: string | null })[] = [];
      for (let i = 0; i < ids.length; i += 50) {
        rows.push(...(await allPages((a, b) => supabase.from("holdings_records")
          .select("id, raw_file_id, entity_id, investor_name, admin_id, fund_name, isin, currency, nav, extracted_nav, status, notes")
          .in("raw_file_id", ids.slice(i, i + 50)).order("id").range(a, b))));
      }
      const [positions, clients] = await Promise.all([
        allPages((a, b) => supabase.from("current_positions")
          .select("id, entity_id, source, account_key, fund_name, nav, currency, as_of_date, suppressed, not_in_latest_bank_file").order("id").range(a, b)),
        allPages((a, b) => supabase.from("entities").select("id, display_name").order("id").range(a, b)),
      ]);
      const items: TotalCheckItem[] = newest.map((n) => {
        const mine = rowsOfTotal(n.total, rows.filter((r) => r.raw_file_id === n.file.id), n.totalsInFile);
        const entityId = mine.find((r) => r.entity_id)?.entity_id ?? null;
        const own = new Set(mine.map((r) => r.id));
        const account = accountKey(n.total.account ?? mine.find((r) => r.admin_id)?.admin_id) ?? "";
        const day = n.total.as_of_date;
        const stillCounted = entityId && mine.some((r) => r.status === "approved")
          ? positions.filter((p) => p.id && isCounted(p) && p.entity_id === entityId && p.source === n.file.source && (p.account_key ?? "") === account
              && !own.has(p.id) && (!day || !p.as_of_date || p.as_of_date <= day))
              .map((p) => ({ id: p.id!, fund_name: p.fund_name, nav: p.nav, currency: p.currency, as_of_date: p.as_of_date }))
          : [];
        return {
          ...n, entityId, clientName: clients.find((c) => c.id === entityId)?.display_name ?? null,
          check: canCompare(n.total, mine) ? checkStatement(n.total.total!, mine) : null, stillCounted,
        };
      });
      return { items, notChecked };
    },
  });
}

export const hasProblem = (i: TotalCheckItem) => (i.check !== null && !i.check.ok) || i.stillCounted.length > 0;
