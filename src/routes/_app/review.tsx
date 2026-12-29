import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";

import { PagePlaceholder } from "@/components/page-placeholder";
import { ReviewPanel, type PanelRecord } from "@/components/review-panel";
import { TotalCheck } from "@/components/total-check";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { allPages } from "@/lib/db-pages";
import { useAuth } from "@/lib/auth";
import { flagLabel } from "@/lib/flags";
import { LANGUAGES, useI18n } from "@/lib/i18n";
import { approve } from "@/lib/review-actions";
import { isClean } from "@/lib/review-rules";

export const Route = createFileRoute("/_app/review")({
  head: () => ({ meta: [{ title: "Review queue | Family Office CRM" }] }),
  component: ReviewPage,
});

type Filter = "attention" | "ready" | "all" | "approved" | "rejected";

function money(n: number | null, ccy: string | null, locale: string) {
  if (n === null) return "—";
  return `${n.toLocaleString(locale, { maximumFractionDigits: 2 })}${ccy ? ` ${ccy}` : ""}`;
}

/** Rows drawn at a time; the counts, the search and "approve all" always cover everything. */
const SHOW = 200;

function ReviewPage() {
  const { canWrite } = useAuth();
  const { t, lang, date } = useI18n();
  const locale = LANGUAGES[lang].locale;
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [filter, setFilter] = useState<Filter>("attention");
  const [openId, setOpenId] = useState<string | null>(null);
  const [shown, setShown] = useState(SHOW);
  const [bulk, setBulk] = useState<string | null>(null);

  const records = useQuery({
    queryKey: ["holdings_records", "queue"],
    queryFn: async () => {
      const data = await allPages((from, to) => supabase
        .from("holdings_records")
        .select(
          "id, source, investor_name, entity_id, fund_name, isin, admin_id, currency, as_of_date, nav, extracted_nav, unfunded_commitment, " +
            "contributions_cumulative, distributions_cumulative, " +
            "asset_class, extracted_asset_class, confidence, flags, notes, source_snippet, status, created_at, " +
            "entities(display_name), raw_files(filename)",
        )
        .in("status", ["pending_ops_review", "flagged"])
        .order("created_at", { ascending: false }).order("id")
        .range(from, to));
      return data as unknown as (PanelRecord & { created_at: string })[];
    },
  });

  const done = useQuery({
    queryKey: ["holdings_records", "done"],
    enabled: filter === "approved" || filter === "rejected",
    queryFn: async () => {
      const { data, error } = await supabase
        .from("holdings_records")
        .select(
          "id, source, investor_name, entity_id, fund_name, isin, admin_id, currency, as_of_date, nav, extracted_nav, unfunded_commitment, " +
            "contributions_cumulative, distributions_cumulative, " +
            "asset_class, extracted_asset_class, confidence, flags, notes, source_snippet, status, created_at, approved_at, " +
            "entities(display_name), raw_files(filename)",
        )
        .in("status", ["approved", "rejected"])
        .order("approved_at", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false })
        .limit(300);
      if (error) throw error;
      return data as unknown as (PanelRecord & { created_at: string; approved_at: string | null })[];
    },
  });

  // A holding opened from the total check may not be in the lists loaded above.
  const listed = [...(records.data ?? []), ...(done.data ?? [])];
  const single = useQuery({
    queryKey: ["holdings_records", "one", openId],
    enabled: !!openId && !listed.some((r) => r.id === openId),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("holdings_records")
        .select(
          "id, source, investor_name, entity_id, fund_name, isin, admin_id, currency, as_of_date, nav, extracted_nav, unfunded_commitment, " +
            "contributions_cumulative, distributions_cumulative, " +
            "asset_class, extracted_asset_class, confidence, flags, notes, source_snippet, status, created_at, " +
            "entities(display_name), raw_files(filename)",
        )
        .eq("id", openId!).single();
      if (error) throw error;
      return data as unknown as PanelRecord & { created_at: string };
    },
  });

  const all = records.data ?? [];
  const approvedRows = (done.data ?? []).filter((r) => r.status === "approved");
  const rejectedRows = (done.data ?? []).filter((r) => r.status === "rejected");
  const ready = all.filter((r) => r.status !== "flagged" && isClean(r));
  const attention = all.filter((r) => r.status === "flagged" || !isClean(r));
  const rows = useMemo(() => {
    const base = filter === "ready" ? ready : filter === "attention" ? attention : filter === "approved" ? approvedRows
      : filter === "rejected" ? rejectedRows : all;
    const q = search.trim().toLowerCase();
    return q
      ? base.filter((r) => [r.investor_name, r.fund_name, r.isin, r.entities?.display_name, r.raw_files?.filename]
          .some((v) => v?.toLowerCase().includes(q)))
      : base;
  }, [all, ready, attention, approvedRows, rejectedRows, filter, search]);
  const open = listed.find((r) => r.id === openId) ?? (single.data?.id === openId ? single.data : null) ?? null;

  async function approveAllReady() {
    let done = 0;
    const errors: string[] = [];
    setBulkBusy(true);
    for (const r of ready) {
      setBulk(t("review.approving", { i: done + 1, n: ready.length }));
      try { await approve(r); done++; } catch (e) { errors.push(`${r.fund_name}: ${e instanceof Error ? e.message : e}`); }
    }
    setBulkBusy(false);
    setBulk(errors.length
      ? t("review.approvedSome", { n: done, failed: errors.length, errors: errors.join("; ") })
      : t("review.approvedN", { n: done }));
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["holdings_records"] }),
      qc.invalidateQueries({ queryKey: ["current_positions"] }),
    ]);
  }

  const tab = (key: Filter, label: string) => (
    <Button key={key} size="sm" variant={filter === key ? "default" : "outline"} onClick={() => setFilter(key)}>
      {label}
    </Button>
  );

  return (
    <PagePlaceholder
      title={t("review.title")}
      description={t("review.desc")}
    >
      <TotalCheck onOpen={setOpenId} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {tab("attention", t("review.tabAttention", { n: attention.length }))}
        {tab("ready", t("review.tabReady", { n: ready.length }))}
        {tab("all", t("review.tabAll", { n: all.length }))}
        {tab("approved", t("review.tabApproved"))}
        {tab("rejected", t("review.tabRejected"))}
        <Input placeholder={t("review.search")} value={search} onChange={(e) => setSearch(e.target.value)}
          className="ms-auto max-w-xs" aria-label={t("review.search")} />
      </div>

      {canWrite && filter === "ready" && ready.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm">
          <span className="flex-1">{t("review.readyNote")}</span>
          <Button size="sm" disabled={bulkBusy} onClick={() => void approveAllReady()}>
            {t("review.approveAll", { n: ready.length })}
          </Button>
        </div>
      )}
      {bulk && <p className="mb-3 text-sm" aria-live="polite">{bulk}</p>}

      {(filter === "approved" || filter === "rejected") && (
        <p className="mb-3 text-sm text-muted-foreground">
          {filter === "approved" ? t("review.approvedHint") : t("review.rejectedHint")}
        </p>
      )}
      {records.isLoading || ((filter === "approved" || filter === "rejected") && done.isLoading) ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : records.error ? (
        <p role="alert" className="text-sm text-destructive">{t("common.couldntLoad", { error: records.error.message })}</p>
      ) : rows.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          {all.length === 0
            ? <Link to="/inbox" className="underline">{t("review.empty")}</Link>
            : t("review.emptyView")}
        </div>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("review.colClient")}</TableHead>
                <TableHead>{t("review.colHolding")}</TableHead>
                <TableHead className="text-end">{t("review.colValue")}</TableHead>
                <TableHead>{t("review.colAsOf")}</TableHead>
                <TableHead>{t("review.colCheck")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.slice(0, shown).map((r) => (
                <TableRow key={r.id} className="cursor-pointer align-top" onClick={() => setOpenId(r.id)}
                  tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") setOpenId(r.id); }}>
                  <TableCell className="max-w-48">
                    <div className="font-medium" dir="auto">{r.entities?.display_name ?? r.investor_name ?? "—"}</div>
                    <div className="text-xs text-muted-foreground" dir="auto">
                      {r.entities
                        ? (r.investor_name !== r.entities.display_name ? t("review.asWritten", { name: r.investor_name ?? "" }) : "")
                        : t("review.notMatched")}
                    </div>
                  </TableCell>
                  <TableCell className="max-w-64">
                    <div dir="auto">{r.fund_name ?? "—"}</div>
                    <div className="text-xs text-muted-foreground">
                      {[r.isin, t(`class.${r.asset_class}`)].filter(Boolean).join(" · ")}
                    </div>
                    <div className="truncate text-xs text-muted-foreground" dir="auto">{t(`source.${r.source}`)} · {r.raw_files?.filename ?? ""}</div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-end tabular-nums">{money(r.nav, r.currency, locale)}</TableCell>
                  <TableCell className="whitespace-nowrap">{date(r.as_of_date)}</TableCell>
                  <TableCell className="max-w-56">
                    <div className="flex flex-wrap gap-1">
                      {r.status === "approved" && <Badge variant="secondary">{t("review.badge.approved")}</Badge>}
                      {r.status === "rejected" && <Badge variant="outline">{t("review.badge.rejected")}</Badge>}
                      {r.status === "flagged" && <Badge variant="destructive">{t("review.badge.flagged")}</Badge>}
                      {r.status === "approved" || r.status === "rejected" ? null : r.flags.length === 0 && r.status !== "flagged"
                        ? <Badge variant="secondary">{t("review.badge.ready")}</Badge>
                        : r.flags.map((f) => <Badge key={f} variant="outline">{flagLabel(f, t)}</Badge>)}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {rows.length > shown && (
            <div className="flex items-center justify-center gap-3 border-t p-3 text-sm">
              <span className="text-muted-foreground">{t("review.shown", { n: shown, total: rows.length })}</span>
              <Button size="sm" variant="outline" onClick={() => setShown(shown + SHOW)}>{t("review.showMore")}</Button>
            </div>
          )}
        </div>
      )}

      <ReviewPanel record={open} onClose={() => setOpenId(null)} />
    </PagePlaceholder>
  );
}
