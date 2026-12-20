import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import type { AssetClass } from "@/lib/extraction";
import { SOURCE_LABELS, type SourceKind } from "@/lib/files";
import { flagLabel } from "@/lib/flags";
import { formatTotals, groupHoldings, type HoldingLike } from "@/lib/holdings";
import { undoApproval } from "@/lib/review-actions";

type Row = HoldingLike & {
  source: SourceKind | null;
  lag_days?: number | null;
  unfunded_commitment: number | null;
  flags?: string[];
};

function money(n: number | null, ccy: string | null) {
  if (n === null) return "—";
  return `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}${ccy ? ` ${ccy}` : ""}`;
}

function lagDays(r: Row): number | null {
  if (r.lag_days !== undefined && r.lag_days !== null) return r.lag_days;
  return r.as_of_date ? Math.floor((Date.now() - Date.parse(r.as_of_date)) / 86_400_000) : null;
}

function UndoButton({ id }: { id: string }) {
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!confirming) {
    return <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setConfirming(true)}>Undo approval</Button>;
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex gap-1">
        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await undoApproval(id);
              await Promise.all([
                qc.invalidateQueries({ queryKey: ["current_positions"] }),
                qc.invalidateQueries({ queryKey: ["holdings_records"] }),
              ]);
            } catch (e) {
              setError(e instanceof Error ? e.message : String(e));
              setBusy(false);
            }
          }}>
          {busy ? "Undoing…" : "Back to review"}
        </Button>
        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
      </div>
      {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
    </div>
  );
}

function GroupedTable({ rows, pending }: { rows: Row[]; pending?: boolean }) {
  const { canWrite } = useAuth();
  const { groups, totals } = groupHoldings(rows);
  return (
    <div className="space-y-4">
      <p className="text-sm">
        <span className="text-muted-foreground">Total: </span>
        <span className="font-medium tabular-nums">{formatTotals(totals)}</span>
        {Object.keys(totals).length > 1 && <span className="text-muted-foreground"> (currencies are not converted)</span>}
      </p>
      {groups.map((g) => (
        <section key={g.key} className="rounded-lg border">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b bg-muted/30 px-4 py-2">
            <h3 className="text-sm font-semibold">{g.label}</h3>
            <span className="text-xs text-muted-foreground">{g.description}</span>
            <span className="ml-auto text-sm tabular-nums">
              {formatTotals(g.totals)}
              {g.share !== null && <span className="ml-2 text-muted-foreground">{Math.round(g.share * 100)}%</span>}
            </span>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Holding</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>As of</TableHead>
                <TableHead className="text-right">Value</TableHead>
                {!pending && canWrite && <TableHead><span className="sr-only">Undo</span></TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {g.items.map((r) => {
                const lag = lagDays(r);
                return (
                  <TableRow key={r.id} className="align-top">
                    <TableCell className="max-w-72">
                      <div dir="auto">{r.fund_name ?? "—"}</div>
                      {r.isin && <div className="text-xs text-muted-foreground">{r.isin}</div>}
                      {pending && (r.flags?.length ?? 0) > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {r.flags!.map((f) => <Badge key={f} variant="outline" className="text-xs">{flagLabel(f)}</Badge>)}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{r.source ? SOURCE_LABELS[r.source] : "—"}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {r.as_of_date ?? "—"}
                      {lag !== null && <div className="text-xs text-muted-foreground">{lag} days ago</div>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">
                      {money(r.nav, r.currency)}
                      {r.unfunded_commitment !== null && (
                        <div className="text-xs text-muted-foreground">Unfunded {money(r.unfunded_commitment, r.currency)}</div>
                      )}
                    </TableCell>
                    {!pending && canWrite && <TableCell className="text-right"><UndoButton id={r.id} /></TableCell>}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </section>
      ))}
    </div>
  );
}

export function ClientHoldings({ clientId }: { clientId: string }) {
  const approved = useQuery({
    queryKey: ["current_positions", clientId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("current_positions")
        .select("id, fund_name, isin, currency, nav, as_of_date, effective_class, source, lag_days, unfunded_commitment, suppressed")
        .eq("entity_id", clientId);
      if (error) throw error;
      return data;
    },
  });

  const pending = useQuery({
    queryKey: ["holdings_records", "client", clientId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("holdings_records")
        .select("id, fund_name, isin, currency, nav, as_of_date, asset_class, source, unfunded_commitment, flags")
        .eq("entity_id", clientId)
        .in("status", ["pending_ops_review", "flagged"]);
      if (error) throw error;
      return data;
    },
  });

  const live: Row[] = (approved.data ?? [])
    .filter((p) => !p.suppressed && p.id)
    .map((p) => ({
      id: p.id!, fund_name: p.fund_name, isin: p.isin, currency: p.currency, nav: p.nav, as_of_date: p.as_of_date,
      asset_class: (p.effective_class ?? "unknown") as AssetClass, source: p.source, lag_days: p.lag_days,
      unfunded_commitment: p.unfunded_commitment,
    }));
  const hidden = (approved.data ?? []).filter((p) => p.suppressed).length;
  const waiting: Row[] = (pending.data ?? []).map((p) => ({ ...p, asset_class: p.asset_class }));

  return (
    <div className="mt-8">
      <h2 className="text-base font-semibold">Holdings by investment type</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Approved figures only, each with its own valuation date. When a fund appears in both the bank feed and a fund
        statement, the statement is used and the bank row is not counted.
      </p>
      <div className="mt-3">
        {approved.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : approved.error ? (
          <p role="alert" className="text-sm text-destructive">Couldn't load holdings: {approved.error.message}</p>
        ) : live.length === 0 ? (
          <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
            No approved holdings yet.
          </div>
        ) : (
          <GroupedTable rows={live} />
        )}
        {hidden > 0 && (
          <p className="mt-2 text-xs text-muted-foreground">
            {hidden} bank-feed row{hidden === 1 ? " is" : "s are"} not counted because a fund statement covers the same holding.
          </p>
        )}
      </div>

      {waiting.length > 0 && (
        <div className="mt-8">
          <h2 className="text-base font-semibold">Waiting for approval</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Read from files for this client but not approved yet, so not included above. Check them in the{" "}
            <Link to="/review" className="underline">Review queue</Link>.
          </p>
          <div className="mt-3">
            <GroupedTable rows={waiting} pending />
          </div>
        </div>
      )}
    </div>
  );
}
