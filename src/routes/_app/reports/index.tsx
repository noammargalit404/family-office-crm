import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { FileText } from "lucide-react";

import { PagePlaceholder } from "@/components/page-placeholder";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { formatTotals, type Totals } from "@/lib/holdings";

export const Route = createFileRoute("/_app/reports/")({
  head: () => ({ meta: [{ title: "Reports | Family Office CRM" }] }),
  component: ReportsPage,
});

type Summary = { id: string; name: string; holdings: number; totals: Totals; oldest: string | null; newest: string | null };

function ReportsPage() {
  const data = useQuery({
    queryKey: ["reports", "summary"],
    queryFn: async () => {
      const [ents, pos] = await Promise.all([
        supabase.from("entities").select("id, display_name").order("display_name"),
        supabase.from("current_positions").select("entity_id, nav, currency, as_of_date, suppressed"),
      ]);
      if (ents.error) throw ents.error;
      if (pos.error) throw pos.error;
      const by = new Map<string, Summary>();
      for (const e of ents.data) by.set(e.id, { id: e.id, name: e.display_name, holdings: 0, totals: {}, oldest: null, newest: null });
      for (const p of pos.data) {
        if (p.suppressed || !p.entity_id) continue;
        const s = by.get(p.entity_id);
        if (!s) continue;
        s.holdings++;
        if (p.nav !== null) s.totals[p.currency ?? "?"] = (s.totals[p.currency ?? "?"] ?? 0) + p.nav;
        if (p.as_of_date) {
          if (!s.oldest || p.as_of_date < s.oldest) s.oldest = p.as_of_date;
          if (!s.newest || p.as_of_date > s.newest) s.newest = p.as_of_date;
        }
      }
      return [...by.values()];
    },
  });

  return (
    <PagePlaceholder
      title="Reports"
      description="Create a report for a client from approved figures only. Choose what to include, add a note, then print or save it as a PDF."
    >
      {data.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : data.error ? (
        <p role="alert" className="text-sm text-destructive">Couldn't load clients: {data.error.message}</p>
      ) : (data.data ?? []).length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">No clients yet.</div>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Client</TableHead>
                <TableHead className="text-right">Approved holdings</TableHead>
                <TableHead>Total</TableHead>
                <TableHead>Valuation dates</TableHead>
                <TableHead><span className="sr-only">Report</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.data!.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="font-medium" dir="auto">{s.name}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.holdings}</TableCell>
                  <TableCell className="tabular-nums">{s.holdings ? formatTotals(s.totals) : "—"}</TableCell>
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                    {s.oldest ? (s.oldest === s.newest ? s.oldest : `${s.oldest} to ${s.newest}`) : "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    {s.holdings > 0 ? (
                      <Button asChild size="sm" variant="outline">
                        <Link to="/reports/$clientId" params={{ clientId: s.id }}>
                          <FileText className="mr-1 h-4 w-4" aria-hidden /> Create report
                        </Link>
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">Nothing approved yet</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </PagePlaceholder>
  );
}
