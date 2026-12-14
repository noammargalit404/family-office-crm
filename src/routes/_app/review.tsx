import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";

import { PagePlaceholder } from "@/components/page-placeholder";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { SOURCE_LABELS } from "@/lib/files";
import { flagLabel } from "@/lib/flags";

export const Route = createFileRoute("/_app/review")({
  head: () => ({ meta: [{ title: "Review queue | Family Office CRM" }] }),
  component: ReviewPage,
});

const CLASS_LABELS: Record<string, string> = {
  bond: "Bond",
  structured_note: "Structured note",
  fund_open: "Open fund / listed",
  fund_closed: "Closed fund (PE/VC/RE)",
  cash: "Cash",
  unknown: "Unknown",
};

function money(n: number | null, ccy: string | null) {
  if (n === null) return "—";
  return `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}${ccy ? ` ${ccy}` : ""}`;
}

function ReviewPage() {
  const [search, setSearch] = useState("");
  const records = useQuery({
    queryKey: ["holdings_records", "queue"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("holdings_records")
        .select(
          "id, source, investor_name, entity_id, fund_name, isin, currency, as_of_date, nav, unfunded_commitment, " +
            "asset_class, confidence, flags, notes, source_snippet, status, created_at, " +
            "entities(display_name), raw_files(filename)",
        )
        .in("status", ["pending_ops_review", "flagged"])
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      return data as unknown as Array<{
        id: string; source: keyof typeof SOURCE_LABELS; investor_name: string | null; entity_id: string | null;
        fund_name: string | null; isin: string | null; currency: string | null; as_of_date: string | null;
        nav: number | null; unfunded_commitment: number | null; asset_class: string; confidence: number | null;
        flags: string[]; notes: string[]; source_snippet: string | null; status: string; created_at: string;
        entities: { display_name: string } | null; raw_files: { filename: string } | null;
      }>;
    },
  });

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const all = records.data ?? [];
    return q
      ? all.filter((r) =>
          [r.investor_name, r.fund_name, r.isin, r.entities?.display_name, r.raw_files?.filename]
            .some((v) => v?.toLowerCase().includes(q)))
      : all;
  }, [records.data, search]);

  const flagged = rows.filter((r) => r.flags.length > 0).length;

  return (
    <PagePlaceholder
      title="Review queue"
      description="Holdings read from files and emails, waiting for ops to check. Nothing here reaches client reports until it is approved."
    >
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Input placeholder="Search client, fund, ISIN or file" value={search} onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs" aria-label="Search the review queue" />
        {records.data && (
          <span className="text-sm text-muted-foreground">
            {rows.length} waiting · {flagged} with something to check
          </span>
        )}
      </div>

      {records.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : records.error ? (
        <p role="alert" className="text-sm text-destructive">Couldn't load the queue: {records.error.message}</p>
      ) : rows.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          Nothing to review. Upload a file or check email in the <Link to="/inbox" className="underline">Inbox</Link>.
        </div>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Client (as written)</TableHead>
                <TableHead>Holding</TableHead>
                <TableHead className="text-right">Value</TableHead>
                <TableHead>As of</TableHead>
                <TableHead>Check</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id} className="align-top">
                  <TableCell className="max-w-48">
                    <div className="font-medium" dir="auto">{r.investor_name ?? "—"}</div>
                    <div className="text-xs text-muted-foreground">
                      {r.entities ? (
                        <>Matched: <Link to="/clients/$clientId" params={{ clientId: r.entity_id! }} className="underline" dir="auto">{r.entities.display_name}</Link></>
                      ) : "Not matched yet"}
                    </div>
                  </TableCell>
                  <TableCell className="max-w-64">
                    <div dir="auto">{r.fund_name ?? "—"}</div>
                    <div className="text-xs text-muted-foreground">
                      {[r.isin, CLASS_LABELS[r.asset_class] ?? r.asset_class].filter(Boolean).join(" · ")}
                    </div>
                    <div className="truncate text-xs text-muted-foreground" title={r.source_snippet ?? ""}>
                      {SOURCE_LABELS[r.source]} · {r.raw_files?.filename ?? ""}
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-right tabular-nums">
                    {money(r.nav, r.currency)}
                    {r.unfunded_commitment !== null && (
                      <div className="text-xs text-muted-foreground">Unfunded {money(r.unfunded_commitment, r.currency)}</div>
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">{r.as_of_date ?? "—"}</TableCell>
                  <TableCell className="max-w-56">
                    <div className="flex flex-wrap gap-1">
                      {r.flags.length === 0 ? (
                        <Badge variant="secondary">Looks complete</Badge>
                      ) : r.flags.map((f) => <Badge key={f} variant="outline">{flagLabel(f)}</Badge>)}
                    </div>
                    {r.notes.length > 0 && (
                      <div className="mt-1 text-xs text-muted-foreground" title={r.notes.join("\n")}>
                        {r.notes.slice(0, 2).join("; ")}{r.notes.length > 2 ? "…" : ""}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        Approving, correcting and matching clients from this screen comes in the next step.
      </p>
    </PagePlaceholder>
  );
}
