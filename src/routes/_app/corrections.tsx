import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { PagePlaceholder } from "@/components/page-placeholder";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import type { MessageKey } from "@/lib/i18n/en";
import { CanonicalNameError, revokeCorrection, type CorrectionRow, type RevokeEffect } from "@/lib/review-actions";

export const Route = createFileRoute("/_app/corrections")({
  head: () => ({ meta: [{ title: "Corrections | Family Office CRM" }] }),
  component: CorrectionsPage,
});

const STAGES = ["entity_match", "extraction", "classification", "dedup"];
const STATUSES = ["active", "superseded", "revoked"];

function effectText(e: RevokeEffect, t: (k: MessageKey, v?: Record<string, string | number>) => string): string {
  if (e.kind === "unlinked") return e.waiting ? t("corr.effect.unlinkedWaiting", { n: e.waiting }) : t("corr.effect.unlinked");
  if (e.kind === "accountUnlinked") return t("corr.effect.accountUnlinked", { n: e.waiting });
  return t(`corr.effect.${e.kind}`);
}

function RevokeButton({ c, onDone }: { c: CorrectionRow; onDone: (msg: string) => void }) {
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!confirming) return <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setConfirming(true)}>{t("corr.revoke")}</Button>;
  return (
    <div className="flex justify-end gap-1">
      <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            onDone(`${t("corr.revoked")} ${effectText(await revokeCorrection(c), t)}`);
          } catch (e) {
            onDone(t("corr.revokeFailed", { error: e instanceof CanonicalNameError ? t("corr.canonical") : e instanceof Error ? e.message : String(e) }));
            setBusy(false);
            setConfirming(false);
          }
        }}>
        {busy ? t("corr.revoking") : t("corr.confirm")}
      </Button>
      <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={busy} onClick={() => setConfirming(false)}>{t("common.cancel")}</Button>
    </div>
  );
}

function CorrectionsPage() {
  const { canWrite } = useAuth();
  const { t, dateTime } = useI18n();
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
      title={t("corr.title")}
      description={t("corr.desc")}
    >
      {message && <p className="mb-3 text-sm" role="status">{message}</p>}
      {rows.isLoading ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : rows.error ? (
        <p role="alert" className="text-sm text-destructive">{t("common.couldntLoad", { error: rows.error.message })}</p>
      ) : (rows.data ?? []).length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          {t("corr.none")}
        </div>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("corr.colWhen")}</TableHead>
                <TableHead>{t("corr.colWhat")}</TableHead>
                <TableHead>{t("corr.colFix")}</TableHead>
                <TableHead>{t("corr.colStatus")}</TableHead>
                {canWrite && <TableHead><span className="sr-only">{t("corr.revoke")}</span></TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.data!.map((c) => (
                <TableRow key={c.id} className={c.status === "active" ? "" : "text-muted-foreground"}>
                  <TableCell className="whitespace-nowrap">{dateTime(c.created_at)}</TableCell>
                  <TableCell className="max-w-72">
                    <div>{STAGES.includes(c.stage) ? t(`corr.stage.${c.stage}` as MessageKey) : c.stage}</div>
                    <div className="truncate text-xs text-muted-foreground" dir="auto" title={c.reason ?? c.scope_key}>{c.reason ?? c.scope_key}</div>
                  </TableCell>
                  <TableCell className="max-w-48 truncate tabular-nums" dir="auto">
                    {c.original_value ?? "—"} → {c.corrected_value ?? "—"}
                  </TableCell>
                  <TableCell>
                    <Badge variant={c.status === "active" ? "secondary" : "outline"}>{STATUSES.includes(c.status) ? t(`corr.status.${c.status}` as MessageKey) : c.status}</Badge>
                  </TableCell>
                  {canWrite && (
                    <TableCell className="text-end">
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
