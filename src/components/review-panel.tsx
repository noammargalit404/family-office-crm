import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Flag, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { ENTITY_TYPE_LABELS, type EntityType } from "@/lib/entities";
import { ASSET_CLASSES, type AssetClass } from "@/lib/extraction";
import { SOURCE_LABELS } from "@/lib/files";
import { flagLabel } from "@/lib/flags";
import { GROUPS } from "@/lib/holdings";
import { suggestClients } from "@/lib/names";
import {
  approve, createClientAndLink, linkClient, reject, rejectSuggestion, restoreRejected, setAssetClass, setCurrency, setDate,
  setValue, toggleFlagged, undoApproval, type QueueRecord,
} from "@/lib/review-actions";
import { previousApproved } from "@/lib/previous-value";
import { approvalBlockers } from "@/lib/review-rules";

export type PanelRecord = QueueRecord & {
  source_snippet: string | null;
  confidence: number | null;
  unfunded_commitment: number | null;
  raw_files: { filename: string } | null;
  entities: { display_name: string } | null;
};

const CLASS_LABEL = Object.fromEntries(GROUPS.map((g) => [g.key, g.label])) as Record<AssetClass, string>;

function useClients() {
  return useQuery({
    queryKey: ["entities", "with-aliases"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("entities").select("id, display_name, type, entity_aliases(alias_raw, alias_key, status)").order("display_name");
      if (error) throw error;
      return data;
    },
  });
}

export function ReviewPanel({ record, onClose }: { record: PanelRecord | null; onClose: () => void }) {
  const qc = useQueryClient();
  const { canWrite } = useAuth();
  const clients = useClients();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nav, setNav] = useState("");
  const [ccy, setCcy] = useState("");
  const [date, setDateVal] = useState("");
  const [pick, setPick] = useState("");
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<EntityType>("person");
  const [rejectReason, setRejectReason] = useState("");

  useEffect(() => {
    setNav(record?.nav?.toString() ?? "");
    setCcy(record?.currency ?? "");
    setDateVal(record?.as_of_date ?? "");
    setNewName(record?.investor_name ?? "");
    setPick("");
    setError(null);
    setRejectReason("");
  }, [record?.id, record?.nav, record?.currency, record?.as_of_date, record?.investor_name]);

  const previous = useQuery({
    queryKey: ["holdings_records", "previous", record?.id, record?.entity_id, record?.isin, record?.fund_name],
    enabled: !!record?.entity_id,
    queryFn: () => previousApproved(supabase, record!),
  });

  const suggestions = useMemo(() => {
    if (!record?.investor_name || record.entity_id || !clients.data) return [];
    return suggestClients(record.investor_name, clients.data.map((c) => ({
      id: c.id,
      names: [c.display_name, ...c.entity_aliases.filter((a) => a.status === "confirmed").map((a) => a.alias_raw)],
      rejectedKeys: c.entity_aliases.filter((a) => a.status === "rejected").map((a) => a.alias_key),
    })));
  }, [record?.investor_name, record?.entity_id, clients.data]);

  if (!record) return null;
  const r = record;
  const decided = r.status === "approved" || r.status === "rejected";
  const editable = canWrite && !decided;
  const nameOf = (id: string) => clients.data?.find((c) => c.id === id)?.display_name ?? "client";
  const blockers = approvalBlockers(r);

  async function run(action: () => Promise<unknown>, close = false) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["holdings_records"] }),
        qc.invalidateQueries({ queryKey: ["entities"] }),
        qc.invalidateQueries({ queryKey: ["current_positions"] }),
        qc.invalidateQueries({ queryKey: ["corrections"] }),
      ]);
      if (close) onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const numOrNull = (s: string) => {
    const t = s.trim();
    if (!t) return null;
    const n = Number(t.replace(/,/g, ""));
    if (!Number.isFinite(n)) throw new Error("Enter a number, e.g. 1250000.50");
    return n;
  };

  return (
    <Sheet open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle dir="auto">{r.fund_name ?? "Holding without a name"}</SheetTitle>
          <SheetDescription>
            {SOURCE_LABELS[r.source]} · {r.raw_files?.filename ?? "unknown file"}
            {r.confidence !== null && r.confidence < 1 && ` · read by AI, ${Math.round(r.confidence * 100)}% confident`}
          </SheetDescription>
        </SheetHeader>

        <div className="mt-4 space-y-6 text-sm">
          {r.source_snippet && (
            <div className="rounded-md bg-muted/50 p-3 text-xs text-muted-foreground" dir="auto">
              <div className="mb-1 font-medium text-foreground">As written in the file</div>
              {r.source_snippet}
            </div>
          )}

          {r.flags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {r.flags.map((f) => <Badge key={f} variant="outline">{flagLabel(f)}</Badge>)}
            </div>
          )}

          {/* ---------- client ---------- */}
          <section className="space-y-2">
            <h3 className="font-semibold">Client</h3>
            <p className="text-muted-foreground">
              Name in the file: <span className="text-foreground" dir="auto">{r.investor_name ?? "none"}</span>
            </p>
            {r.entity_id ? (
              <p>Matched to <span className="font-medium" dir="auto">{r.entities?.display_name ?? nameOf(r.entity_id)}</span></p>
            ) : editable && r.investor_name ? (
              <div className="space-y-3">
                {suggestions.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-xs text-muted-foreground">Possible matches</div>
                    {suggestions.map((s) => (
                      <div key={s.entityId} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
                        <span className="flex-1" dir="auto">
                          {nameOf(s.entityId)} <span className="text-xs text-muted-foreground">({Math.round(s.score * 100)}% similar to "{s.matchedName}")</span>
                          {s.legalFormDiffers && <Badge variant="outline" className="ml-1 text-xs">company/trust vs person?</Badge>}
                        </span>
                        <Button size="sm" disabled={busy} onClick={() => void run(() => linkClient(r, s.entityId))}>Same client</Button>
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => rejectSuggestion(r, s.entityId))}>Not this one</Button>
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-48 flex-1">
                    <Label className="text-xs">Choose a client</Label>
                    <Select value={pick} onValueChange={setPick}>
                      <SelectTrigger><SelectValue placeholder="Select…" /></SelectTrigger>
                      <SelectContent>
                        {(clients.data ?? []).map((c) => <SelectItem key={c.id} value={c.id}>{c.display_name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button size="sm" variant="outline" disabled={busy || !pick} onClick={() => void run(() => linkClient(r, pick))}>Match</Button>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-48 flex-1">
                    <Label className="text-xs">Or create a new client</Label>
                    <Input dir="auto" value={newName} onChange={(e) => setNewName(e.target.value)} />
                  </div>
                  <Select value={newType} onValueChange={(v) => setNewType(v as EntityType)}>
                    <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(Object.keys(ENTITY_TYPE_LABELS) as EntityType[]).map((t) => <SelectItem key={t} value={t}>{ENTITY_TYPE_LABELS[t]}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Button size="sm" variant="outline" disabled={busy || !newName.trim()}
                    onClick={() => void run(() => createClientAndLink(r, newName, newType))}>Create</Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  The match is remembered: future files with the name "{r.investor_name}" link to this client automatically.
                </p>
              </div>
            ) : (
              <p className="text-muted-foreground">Not matched.</p>
            )}
          </section>

          {/* ---------- values ---------- */}
          <section className="space-y-3">
            <h3 className="font-semibold">Values</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs" htmlFor="rv-nav">Value</Label>
                <Input id="rv-nav" inputMode="decimal" value={nav} disabled={!editable || busy} onChange={(e) => setNav(e.target.value)}
                  onBlur={() => void run(() => setValue(r, numOrNull(nav)))} />
                {r.extracted_nav !== null && r.extracted_nav !== r.nav && (
                  <p className="mt-1 text-xs text-muted-foreground">File said {r.extracted_nav.toLocaleString("en-US")}</p>
                )}
              </div>
              <div>
                <Label className="text-xs" htmlFor="rv-ccy">Currency</Label>
                <Input id="rv-ccy" maxLength={3} value={ccy} disabled={!editable || busy} onChange={(e) => setCcy(e.target.value.toUpperCase())}
                  onBlur={() => void run(() => setCurrency(r, ccy))} />
              </div>
              <div>
                <Label className="text-xs" htmlFor="rv-date">Valuation date</Label>
                <Input id="rv-date" type="date" value={date} disabled={!editable || busy} onChange={(e) => setDateVal(e.target.value)}
                  onBlur={() => void run(() => setDate(r, date || null))} />
              </div>
              <div>
                <Label className="text-xs">Asset type</Label>
                <Select value={r.asset_class} disabled={!editable || busy}
                  onValueChange={(v) => void run(() => setAssetClass(r, v as AssetClass))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ASSET_CLASSES.map((c) => <SelectItem key={c} value={c}>{CLASS_LABEL[c]}</SelectItem>)}
                  </SelectContent>
                </Select>
                {r.isin && <p className="mt-1 text-xs text-muted-foreground">Locked for {r.isin} in every future file</p>}
              </div>
            </div>
            {previous.data && (
              <p className="text-xs text-muted-foreground">
                Last approved value: {previous.data.nav.toLocaleString("en-US")} {previous.data.currency ?? ""}
                {previous.data.as_of_date ? ` (as of ${previous.data.as_of_date})` : ""}
                {r.nav !== null && previous.data.nav !== 0 && (!r.currency || !previous.data.currency || r.currency === previous.data.currency)
                  ? `, change ${((r.nav / previous.data.nav - 1) * 100).toFixed(1)}%`
                  : ""}
              </p>
            )}
            {r.unfunded_commitment !== null && (
              <p className="text-xs text-muted-foreground">Unfunded commitment: {r.unfunded_commitment.toLocaleString("en-US")} {r.currency ?? ""}</p>
            )}
            <p className="text-xs text-muted-foreground">Changes are saved when you leave a field, and remembered for the same holding in future files.</p>
          </section>

          {r.notes.length > 0 && (
            <section>
              <h3 className="font-semibold">Notes</h3>
              <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
                {r.notes.map((n, i) => <li key={i} dir="auto">{n}</li>)}
              </ul>
            </section>
          )}

          {error && <p role="alert" className="text-destructive">{error}</p>}

          {/* ---------- undo for decided holdings ---------- */}
          {canWrite && decided && (
            <section className="space-y-2 border-t pt-4">
              <p className="text-xs text-muted-foreground">
                {r.status === "approved"
                  ? "This holding is approved and shown on the client's page and reports. Undoing sends it back to the review queue so you can fix it."
                  : "This holding was rejected. Restoring sends it back to the review queue."}
              </p>
              <Button variant="outline" disabled={busy}
                onClick={() => void run(() => (r.status === "approved" ? undoApproval(r.id) : restoreRejected(r.id)), true)}>
                {r.status === "approved" ? "Undo approval" : "Restore to review"}
              </Button>
            </section>
          )}

          {/* ---------- decision ---------- */}
          {editable && (
            <section className="space-y-3 border-t pt-4">
              {blockers.length > 0 && (
                <p className="text-xs text-muted-foreground">Before approving: {blockers.join(" · ")}</p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy || blockers.length > 0} onClick={() => void run(() => approve(r), true)}>
                  <Check className="mr-1 h-4 w-4" aria-hidden /> Approve
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => void run(() => toggleFlagged(r))}>
                  <Flag className="mr-1 h-4 w-4" aria-hidden /> {r.status === "flagged" ? "Remove flag" : "Flag for follow-up"}
                </Button>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-48 flex-1">
                  <Label className="text-xs" htmlFor="rv-reason">Reject (not a real holding, duplicate, wrong file…)</Label>
                  <Input id="rv-reason" placeholder="Reason (optional)" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} />
                </div>
                <Button variant="outline" className="text-destructive" disabled={busy}
                  onClick={() => void run(() => reject(r, rejectReason), true)}>
                  <X className="mr-1 h-4 w-4" aria-hidden /> Reject
                </Button>
              </div>
            </section>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
