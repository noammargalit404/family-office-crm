import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { AllocationCard } from "@/components/allocation-chart";
import { InvestedEditor } from "@/components/invested-editor";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import type { AssetClass } from "@/lib/extraction";
import type { SourceKind } from "@/lib/files";
import { allocate } from "@/lib/allocation";
import { flagLabel } from "@/lib/flags";
import { isCounted, isMissingFromBankFile } from "@/lib/positions";
import { formatTotals, groupHoldings, type HoldingLike } from "@/lib/holdings";
import { LANGUAGES, ltr, useI18n } from "@/lib/i18n";
import { undoApproval } from "@/lib/review-actions";

type Row = HoldingLike & {
  source: SourceKind | null;
  lag_days?: number | null;
  unfunded_commitment: number | null;
  flags?: string[];
};

function money(n: number | null, ccy: string | null, locale: string) {
  if (n === null) return "—";
  return ltr(`${n.toLocaleString(locale, { maximumFractionDigits: 2 })}${ccy ? ` ${ccy}` : ""}`);
}

function lagDays(r: Row): number | null {
  if (r.lag_days !== undefined && r.lag_days !== null) return r.lag_days;
  return r.as_of_date ? Math.floor((Date.now() - Date.parse(r.as_of_date)) / 86_400_000) : null;
}

function UndoButton({ id }: { id: string }) {
  const qc = useQueryClient();
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!confirming) {
    return <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setConfirming(true)}>{t("holdings.undo")}</Button>;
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
          {busy ? t("holdings.undoing") : t("holdings.backToReview")}
        </Button>
        <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={busy} onClick={() => setConfirming(false)}>{t("common.cancel")}</Button>
      </div>
      {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
    </div>
  );
}

function GroupedTable({ rows, pending }: { rows: Row[]; pending?: boolean }) {
  const { canWrite } = useAuth();
  const { t, lang, date } = useI18n();
  const locale = LANGUAGES[lang].locale;
  const { groups, totals } = groupHoldings(rows);
  return (
    <div className="space-y-4">
      <p className="text-sm">
        <span className="text-muted-foreground">{t("holdings.total")} </span>
        <span className="font-medium tabular-nums">{ltr(formatTotals(totals, locale))}</span>
        {Object.keys(totals).length > 1 && <span className="text-muted-foreground"> {t("holdings.notConverted")}</span>}
      </p>
      {groups.map((g) => (
        <section key={g.key} className="rounded-lg border">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b bg-muted/30 px-4 py-2">
            <h3 className="text-sm font-semibold">{t(`class.${g.key}`)}</h3>
            <span className="text-xs text-muted-foreground">{t(`classDesc.${g.key}`)}</span>
            <span className="ms-auto text-sm tabular-nums">
              {ltr(formatTotals(g.totals, locale))}
              {g.share !== null && <span className="ms-2 text-muted-foreground">{Math.round(g.share * 100)}%</span>}
            </span>
          </div>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("holdings.colHolding")}</TableHead>
                <TableHead>{t("holdings.colSource")}</TableHead>
                <TableHead>{t("holdings.colAsOf")}</TableHead>
                <TableHead className="text-end">{t("holdings.colValue")}</TableHead>
                {!pending && canWrite && <TableHead><span className="sr-only">{t("holdings.undo")}</span></TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {g.items.map((r) => {
                const lag = lagDays(r);
                return (
                  <TableRow key={r.id} className="align-top">
                    <TableCell className="max-w-72">
                      <div dir="auto">{r.fund_name ?? "—"}</div>
                      {r.isin && <div className="text-xs text-muted-foreground" dir="ltr">{r.isin}</div>}
                      {pending && (r.flags?.length ?? 0) > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {r.flags!.map((f) => <Badge key={f} variant="outline" className="text-xs">{flagLabel(f, t)}</Badge>)}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{r.source ? t(`source.${r.source}`) : "—"}</TableCell>
                    <TableCell className="whitespace-nowrap">
                      {date(r.as_of_date)}
                      {lag !== null && lag >= 0 && <div className="text-xs text-muted-foreground">{t("common.daysAgo", { n: lag })}</div>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-end tabular-nums">
                      {money(r.nav, r.currency, locale)}
                      {r.unfunded_commitment !== null && (
                        <div className="text-xs text-muted-foreground">{t("holdings.unfunded", { amount: money(r.unfunded_commitment, r.currency, locale) })}</div>
                      )}
                    </TableCell>
                    {!pending && canWrite && <TableCell className="text-end"><UndoButton id={r.id} /></TableCell>}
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
  const { t, date } = useI18n();
  const { canWrite } = useAuth();
  const approved = useQuery({
    queryKey: ["current_positions", clientId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("current_positions")
        .select("id, fund_name, isin, currency, nav, as_of_date, effective_class, source, lag_days, unfunded_commitment, suppressed, not_in_latest_bank_file, bank_snapshot_date, admin_id, contributions_cumulative, distributions_cumulative")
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

  const toRow = (p: NonNullable<typeof approved.data>[number]): Row => ({
    id: p.id!, fund_name: p.fund_name, isin: p.isin, currency: p.currency, nav: p.nav, as_of_date: p.as_of_date,
    asset_class: (p.effective_class ?? "unknown") as AssetClass, source: p.source, lag_days: p.lag_days,
    unfunded_commitment: p.unfunded_commitment,
  });
  const live: Row[] = (approved.data ?? []).filter((p) => isCounted(p) && p.id).map(toRow);
  const missingRows = (approved.data ?? []).filter((p) => isMissingFromBankFile(p) && p.id);
  const missing: Row[] = missingRows.map(toRow);
  const latestBankFile = missingRows.map((p) => p.bank_snapshot_date).filter((d): d is string => !!d).sort().at(-1) ?? null;
  const hidden = (approved.data ?? []).filter((p) => p.suppressed).length;
  const waiting: Row[] = (pending.data ?? []).map((p) => ({ ...p, asset_class: p.asset_class }));

  const allocations = allocate(live);

  return (
    <div className="mt-8">
      {!approved.isLoading && !approved.error && live.length > 0 && (
        <div className="mb-8"><AllocationCard allocations={allocations} /></div>
      )}
      {canWrite && (
        <InvestedEditor rows={(approved.data ?? []).filter((p) => isCounted(p) && p.id).map((p) => ({
          id: p.id!, fund_name: p.fund_name, asset_class: p.effective_class, nav: p.nav, currency: p.currency, admin_id: p.admin_id,
          invested: p.contributions_cumulative, paidBack: p.distributions_cumulative,
        }))} />
      )}
      <h2 className="text-base font-semibold">{t("holdings.title")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("holdings.desc")}</p>
      <div className="mt-3">
        {approved.isLoading ? (
          <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
        ) : approved.error ? (
          <p role="alert" className="text-sm text-destructive">{t("common.couldntLoad", { error: approved.error.message })}</p>
        ) : live.length === 0 ? (
          <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
            {t("holdings.none")}
          </div>
        ) : (
          <GroupedTable rows={live} />
        )}
        {hidden > 0 && (
          <p className="mt-2 text-xs text-muted-foreground">
            {t("holdings.hidden", { n: hidden })}
          </p>
        )}
      </div>

      {missing.length > 0 && (
        <div className="mt-8">
          <h2 className="text-base font-semibold">{t("holdings.missingTitle")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("holdings.missingDesc", { date: latestBankFile ? date(latestBankFile) : "—" })}
          </p>
          <div className="mt-3 opacity-80">
            <GroupedTable rows={missing} />
          </div>
        </div>
      )}

      {waiting.length > 0 && (
        <div className="mt-8">
          <h2 className="text-base font-semibold">{t("holdings.waitingTitle")}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("holdings.waitingDesc")}{" "}
            <Link to="/review" className="underline">{t("nav.review")}</Link>
          </p>
          <div className="mt-3">
            <GroupedTable rows={waiting} pending />
          </div>
        </div>
      )}
    </div>
  );
}
