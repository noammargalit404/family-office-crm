import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { PagePlaceholder } from "@/components/page-placeholder";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { revokeCorrection, type CorrectionRow } from "@/lib/review-actions";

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

function RevokeButton({ c, onDone }: { c: CorrectionRow; onDone: (msg: string) => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!confirming) return <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setConfirming(true)}>Revoke</Button>;
  return (
    <div className="flex justify-end gap-1">
      <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            onDone(`Revoked. ${await revokeCorrection(c)}`);
          } catch (e) {
            onDone(`Couldn't revoke: ${e instanceof Error ? e.message : String(e)}`);
            setBusy(false);
            setConfirming(false);
          }
        }}>
        {busy ? "Revoking…" : "Confirm revoke"}
      </Button>
      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={busy} onClick={() => setConfirming(false)}>Cancel</Button>
    </div>
  );
}

function CorrectionsPage() {
  const { canWrite } = useAuth();
  const qc = useQueryClient();
  const [message, setMessage] = useState<string | null>(null);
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
      description="Every manual fix made in the Review queue. Fixes in use are applied automatically when the same mistake appears in a later file. Revoke a fix that was a mistake."
    >
      {message && <p className="mb-3 text-sm" role="status">{message}</p>}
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
                {canWrite && <TableHead><span className="sr-only">Revoke</span></TableHead>}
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
                  {canWrite && (
                    <TableCell className="text-right">
                      {c.status === "active" && (
                        <RevokeButton c={c} onDone={(msg) => {
                          setMessage(msg);
                          void Promise.all([
                            qc.invalidateQueries({ queryKey: ["corrections"] }),
                            qc.invalidateQueries({ queryKey: ["holdings_records"] }),
                            qc.invalidateQueries({ queryKey: ["entities"] }),
                            qc.invalidateQueries({ queryKey: ["entity"] }),
                          ]);
                        }} />
                      )}
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </PagePlaceholder>
  );
}
