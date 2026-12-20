import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";

import { PagePlaceholder } from "@/components/page-placeholder";
import { ReviewPanel, type PanelRecord } from "@/components/review-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { SOURCE_LABELS } from "@/lib/files";
import { flagLabel } from "@/lib/flags";
import { GROUPS } from "@/lib/holdings";
import { approve } from "@/lib/review-actions";
import { isClean } from "@/lib/review-rules";

export const Route = createFileRoute("/_app/review")({
  head: () => ({ meta: [{ title: "Review queue | Family Office CRM" }] }),
  component: ReviewPage,
});

const CLASS_LABEL: Record<string, string> = Object.fromEntries(GROUPS.map((g) => [g.key, g.label]));
type Filter = "attention" | "ready" | "all" | "approved" | "rejected";

function money(n: number | null, ccy: string | null) {
  if (n === null) return "—";
  return `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}${ccy ? ` ${ccy}` : ""}`;
}

function ReviewPage() {
  const { canWrite } = useAuth();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("attention");
  const [openId, setOpenId] = useState<string | null>(null);
  const [bulk, setBulk] = useState<string | null>(null);

  const records = useQuery({
    queryKey: ["holdings_records", "queue"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("holdings_records")
        .select(
          "id, source, investor_name, entity_id, fund_name, isin, currency, as_of_date, nav, extracted_nav, unfunded_commitment, " +
            "asset_class, extracted_asset_class, confidence, flags, notes, source_snippet, status, created_at, " +
            "entities(display_name), raw_files(filename)",
        )
        .in("status", ["pending_ops_review", "flagged"])
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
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
          "id, source, investor_name, entity_id, fund_name, isin, currency, as_of_date, nav, extracted_nav, unfunded_commitment, " +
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
  const open = [...all, ...(done.data ?? [])].find((r) => r.id === openId) ?? null;

  async function approveAllReady() {
    let done = 0;
    const errors: string[] = [];
    for (const r of ready) {
      setBulk(`Approving ${done + 1} of ${ready.length}…`);
      try { await approve(r); done++; } catch (e) { errors.push(`${r.fund_name}: ${e instanceof Error ? e.message : e}`); }
    }
    setBulk(errors.length ? `Approved ${done}; ${errors.length} failed: ${errors.join("; ")}` : `Approved ${done}.`);
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["holdings_records"] }),
      qc.invalidateQueries({ queryKey: ["current_positions"] }),
    ]);
  }

  const tab = (key: Filter, label: string, count: number) => (
    <Button key={key} size="sm" variant={filter === key ? "default" : "outline"} onClick={() => setFilter(key)}>
      {label} ({count})
    </Button>
  );

  return (
    <PagePlaceholder
      title="Review queue"
      description="Holdings read from files and emails. Click a row to match the client, fix values and approve. Only approved holdings appear on client pages and reports."
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {tab("attention", "Needs attention", attention.length)}
        {tab("ready", "Ready to approve", ready.length)}
        {tab("all", "All waiting", all.length)}
        <Button size="sm" variant={filter === "approved" ? "default" : "outline"} onClick={() => setFilter("approved")}>Approved</Button>
        <Button size="sm" variant={filter === "rejected" ? "default" : "outline"} onClick={() => setFilter("rejected")}>Rejected</Button>
        <Input placeholder="Search client, fund, ISIN or file" value={search} onChange={(e) => setSearch(e.target.value)}
          className="ml-auto max-w-xs" aria-label="Search the review queue" />
      </div>

      {canWrite && filter === "ready" && ready.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm">
          <span className="flex-1">These have a matched client, value, date, currency and type, and nothing flagged.</span>
          <Button size="sm" disabled={!!bulk && bulk.startsWith("Approving")} onClick={() => void approveAllReady()}>
            Approve all {ready.length}
          </Button>
        </div>
      )}
      {bulk && <p className="mb-3 text-sm" aria-live="polite">{bulk}</p>}

      {(filter === "approved" || filter === "rejected") && (
        <p className="mb-3 text-sm text-muted-foreground">
          {filter === "approved"
            ? "Approved holdings, newest first. Open one and click Undo approval to send it back to review."
            : "Rejected holdings. Open one and click Restore to send it back to review."}
        </p>
      )}
      {records.isLoading || ((filter === "approved" || filter === "rejected") && done.isLoading) ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : records.error ? (
        <p role="alert" className="text-sm text-destructive">Couldn't load the queue: {records.error.message}</p>
      ) : rows.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          {all.length === 0
            ? <>Nothing to review. Upload a file or check email in the <Link to="/inbox" className="underline">Inbox</Link>.</>
            : "Nothing in this view."}
        </div>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Client</TableHead>
                <TableHead>Holding</TableHead>
                <TableHead className="text-right">Value</TableHead>
                <TableHead>As of</TableHead>
                <TableHead>Check</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} className="cursor-pointer align-top" onClick={() => setOpenId(r.id)}
                  tabIndex={0} onKeyDown={(e) => { if (e.key === "Enter") setOpenId(r.id); }}>
                  <TableCell className="max-w-48">
                    <div className="font-medium" dir="auto">{r.entities?.display_name ?? r.investor_name ?? "—"}</div>
                    <div className="text-xs text-muted-foreground" dir="auto">
                      {r.entities ? (r.investor_name !== r.entities.display_name ? `as "${r.investor_name}"` : "") : "Not matched"}
                    </div>
                  </TableCell>
                  <TableCell className="max-w-64">
                    <div dir="auto">{r.fund_name ?? "—"}</div>
                    <div className="text-xs text-muted-foreground">
                      {[r.isin, CLASS_LABEL[r.asset_class]].filter(Boolean).join(" · ")}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">{SOURCE_LABELS[r.source]} · {r.raw_files?.filename ?? ""}</div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">{money(r.nav, r.currency)}</TableCell>
                  <TableCell className="whitespace-nowrap">{r.as_of_date ?? "—"}</TableCell>
                  <TableCell className="max-w-56">
                    <div className="flex flex-wrap gap-1">
                      {r.status === "approved" && <Badge variant="secondary">Approved</Badge>}
                      {r.status === "rejected" && <Badge variant="outline">Rejected</Badge>}
                      {r.status === "flagged" && <Badge variant="destructive">Flagged</Badge>}
                      {r.status === "approved" || r.status === "rejected" ? null : r.flags.length === 0 && r.status !== "flagged"
                        ? <Badge variant="secondary">Ready</Badge>
                        : r.flags.map((f) => <Badge key={f} variant="outline">{flagLabel(f)}</Badge>)}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <ReviewPanel record={open} onClose={() => setOpenId(null)} />
    </PagePlaceholder>
  );
}
