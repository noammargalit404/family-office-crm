import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { PagePlaceholder } from "@/components/page-placeholder";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_app/corrections")({
  head: () => ({ meta: [{ title: "Corrections | Family Office CRM" }] }),
  component: CorrectionsPage,
});

const STAGE_LABELS: Record<string, string> = {
  entity_match: "Client name",
  extraction: "Value / date / currency",
  classification: "Asset type",
  dedup: "Duplicate rule",
};

const STATUS_LABELS: Record<string, string> = {
  active: "In use",
  superseded: "Replaced by a newer fix",
  revoked: "Revoked",
};

function CorrectionsPage() {
  const rows = useQuery({
    queryKey: ["corrections"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("corrections")
        .select("id, stage, scope_key, original_value, corrected_value, reason, status, created_at")
        .order("created_at", { ascending: false })
        .limit(300);
      if (error) throw error;
      return data;
    },
  });

  return (
    <PagePlaceholder
      title="Corrections"
      description="Every manual fix made in the Review queue. Fixes in use are applied automatically when the same mistake appears in a later file."
    >
      {rows.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.error ? (
        <p role="alert" className="text-sm text-destructive">Couldn't load corrections: {rows.error.message}</p>
      ) : (rows.data ?? []).length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          No corrections yet. They appear here when you match a client, fix a value or set an asset type in the Review queue.
        </div>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>What</TableHead>
                <TableHead>Fix</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.data!.map((c) => (
                <TableRow key={c.id} className={c.status === "active" ? "" : "text-muted-foreground"}>
                  <TableCell className="whitespace-nowrap">{new Date(c.created_at).toLocaleString()}</TableCell>
                  <TableCell className="max-w-72">
                    <div>{STAGE_LABELS[c.stage] ?? c.stage}</div>
                    <div className="truncate text-xs text-muted-foreground" dir="auto" title={c.reason ?? c.scope_key}>{c.reason ?? c.scope_key}</div>
                  </TableCell>
                  <TableCell className="max-w-48 truncate tabular-nums" dir="auto">
                    {c.original_value ?? "—"} → {c.corrected_value ?? "—"}
                  </TableCell>
                  <TableCell>
                    <Badge variant={c.status === "active" ? "secondary" : "outline"}>{STATUS_LABELS[c.status] ?? c.status}</Badge>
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
