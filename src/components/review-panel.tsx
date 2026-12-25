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
import { accountKey, notAccountScope, shortAccount } from "@/lib/client-match";
import { ENTITY_TYPE_LABELS, type EntityType } from "@/lib/entities";
import { ASSET_CLASSES, type AssetClass } from "@/lib/extraction";
import { flagLabel } from "@/lib/flags";
import { suggestSameHolding } from "@/lib/holding-links";
import { LANGUAGES, ltr, useI18n } from "@/lib/i18n";
import { normalizeName, suggestClients } from "@/lib/names";
import {
  approve, createClientAndLink, linkClient, linkSameHolding, markDifferentHolding, reject, rejectSuggestion, restoreRejected, setAssetClass, setCurrency, setDate,
  setInvested, setPaidBack, setValue, toggleFlagged, undoApproval, unlinkClient, type QueueRecord,
} from "@/lib/review-actions";
import { previousApproved } from "@/lib/previous-value";
import { approvalBlockers } from "@/lib/review-rules";
import { useClientAccounts } from "@/lib/use-client-accounts";

export type PanelRecord = QueueRecord & {
  source_snippet: string | null;
  confidence: number | null;
  unfunded_commitment: number | null;
  raw_files: { filename: string } | null;
  entities: { display_name: string } | null;
};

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
  const { t, lang, dir, date: fmtDate } = useI18n();
  const locale = LANGUAGES[lang].locale;
  const clients = useClients();
  const accounts = useClientAccounts();
  // Clients that ops ruled out for this account number.
  const account = accountKey(record?.admin_id);
  const ruledOut = useQuery({
    queryKey: ["corrections", "not-this-account", account],
    enabled: !!account && !record?.entity_id,
    queryFn: async () => {
      const { data, error } = await supabase.from("corrections").select("scope_key")
        .eq("stage", "entity_match").eq("status", "active").like("scope_key", `account:${account}|not:%`);
      if (error) throw error;
      return data.map((d) => d.scope_key);
    },
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nav, setNav] = useState("");
  const [ccy, setCcy] = useState("");
  const [invested, setInvestedVal] = useState("");
  const [paidBack, setPaidBackVal] = useState("");
  const [dateVal, setDateVal] = useState("");
  const [pick, setPick] = useState("");
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<EntityType>("person");
  const [rejectReason, setRejectReason] = useState("");

  useEffect(() => {
    setNav(record?.nav?.toString() ?? "");
    setCcy(record?.currency ?? "");
    setInvestedVal(record?.contributions_cumulative?.toString() ?? "");
    setPaidBackVal(record?.distributions_cumulative?.toString() ?? "");
    setDateVal(record?.as_of_date ?? "");
    setNewName(record?.investor_name ?? "");
    setPick("");
    setError(null);
    setRejectReason("");
  }, [record?.id, record?.nav, record?.currency, record?.as_of_date, record?.investor_name,
    record?.contributions_cumulative, record?.distributions_cumulative]);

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
    }))).filter((s) => !account || !(ruledOut.data ?? []).includes(notAccountScope(account, s.entityId)));
  }, [record?.investor_name, record?.entity_id, clients.data, account, ruledOut.data]);

  // The client's current holdings and the remembered "same holding" decisions, for the suggestion below.
  const clientHoldings = useQuery({
    queryKey: ["current_positions", record?.entity_id, "same-holding"],
    enabled: !!record?.entity_id && !!record?.fund_name,
    queryFn: async () => {
      const { data, error } = await supabase.from("current_positions")
        .select("id, fund_name, isin, currency, nav, as_of_date").eq("entity_id", record!.entity_id!);
      if (error) throw error;
      return data.filter((p): p is typeof p & { id: string } => !!p.id);
    },
  });
  const holdingDecisions = useQuery({
    queryKey: ["corrections", "dedup-active"],
    enabled: !!record?.entity_id && !!record?.fund_name,
    queryFn: async () => {
      const { data, error } = await supabase.from("corrections")
        .select("scope_key, corrected_value").eq("stage", "dedup").eq("status", "active");
      if (error) throw error;
      return data;
    },
  });
  const sameHolding = useMemo(() => {
    if (!record || !clientHoldings.data || !holdingDecisions.data) return null;
    if (record.status === "approved" || record.status === "rejected") return null;
    return suggestSameHolding(record, clientHoldings.data.filter((c) => c.id !== record.id), holdingDecisions.data);
  }, [record, clientHoldings.data, holdingDecisions.data]);

  if (!record) return null;
  const r = record;
  const decided = r.status === "approved" || r.status === "rejected";
  const editable = canWrite && !decided;
  const nameOf = (id: string) => clients.data?.find((c) => c.id === id)?.display_name ?? t("panel.client");
  const blockers = approvalBlockers(r);
  // Account endings next to the name, so two clients with the same name can be told apart.
  const accountsLabel = (id: string) => {
    const list = accounts.data?.get(id) ?? [];
    return list.length ? ` · ${list.map((a) => ltr(shortAccount(a))).join(", ")}` : "";
  };
  // "Not this client" needs an account number when the name really is one of the client's own names.
  const ownName = (id: string) => !!r.investor_name && !!clients.data?.find((c) => c.id === id)?.entity_aliases
    .some((a) => a.status === "confirmed" && a.alias_key === normalizeName(r.investor_name!).exactKey);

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
    const v = s.trim();
    if (!v) return null;
    const n = Number(v.replace(/,/g, ""));
    if (!Number.isFinite(n)) throw new Error(t("panel.enterNumber"));
    return n;
  };

  return (
    <Sheet open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side={dir === "rtl" ? "left" : "right"} className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle dir="auto">{r.fund_name ?? t("panel.noName")}</SheetTitle>
          <SheetDescription>
            {t(`source.${r.source}`)} · <span dir="auto">{r.raw_files?.filename ?? t("panel.unknownFile")}</span>
            {r.confidence !== null && r.confidence < 1 && ` · ${t("panel.aiConfidence", { n: Math.round(r.confidence * 100) })}`}
          </SheetDescription>
        </SheetHeader>

        <div className="mt-4 space-y-6 text-sm">
          {r.source_snippet && (
            <div className="rounded-md bg-muted/50 p-3 text-xs text-muted-foreground" dir="auto">
              <div className="mb-1 font-medium text-foreground">{t("panel.asWritten")}</div>
              {r.source_snippet}
            </div>
          )}

          {r.flags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {r.flags.map((f) => <Badge key={f} variant="outline">{flagLabel(f, t)}</Badge>)}
            </div>
          )}

          {/* ---------- client ---------- */}
          <section className="space-y-2">
            <h3 className="font-semibold">{t("panel.client")}</h3>
            <p className="text-muted-foreground">
              {t("panel.nameInFile")} <span className="text-foreground" dir="auto">{r.investor_name ?? t("panel.noneName")}</span>
              {r.admin_id && <> · {t("panel.account")} <span className="text-foreground" dir="ltr">{r.admin_id}</span></>}
            </p>
            {!r.entity_id && r.flags.includes("new_account_for_name") && (
              <p className="rounded-md border border-amber-300 bg-amber-50 p-2 dark:bg-amber-950/30">{t("panel.newAccount")}</p>
            )}
            {!r.entity_id && r.flags.includes("same_name_clients") && (
              <p className="rounded-md border border-amber-300 bg-amber-50 p-2 dark:bg-amber-950/30">{t("panel.sameName")}</p>
            )}
            {r.entity_id ? (
              <p>{t("panel.matchedTo")} <span className="font-medium" dir="auto">{r.entities?.display_name ?? nameOf(r.entity_id)}</span>
                <span className="text-xs text-muted-foreground">{accountsLabel(r.entity_id)}</span>
                {editable && (
                  <Button size="sm" variant="ghost" className="ms-2" disabled={busy} onClick={() => void run(() => unlinkClient(r))}>{t("panel.notThis")}</Button>
                )}
              </p>
            ) : editable && r.investor_name ? (
              <div className="space-y-3">
                {suggestions.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-xs text-muted-foreground">{t("panel.possible")}</div>
                    {suggestions.map((s) => (
                      <div key={s.entityId} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
                        <span className="flex-1" dir="auto">
                          {nameOf(s.entityId)}<span className="text-xs text-muted-foreground">{accountsLabel(s.entityId)}</span> <span className="text-xs text-muted-foreground">{t("panel.similar", { n: Math.round(s.score * 100), name: s.matchedName })}</span>
                          {s.legalFormDiffers && <Badge variant="outline" className="ms-1 text-xs">{t("panel.legalForm")}</Badge>}
                        </span>
                        <Button size="sm" disabled={busy} onClick={() => void run(() => linkClient(r, s.entityId))}>{t("panel.same")}</Button>
                        {(account || !ownName(s.entityId)) && (
                          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => rejectSuggestion(r, s.entityId))}>{t("panel.notThis")}</Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-48 flex-1">
                    <Label className="text-xs">{t("panel.choose")}</Label>
                    <Select value={pick} onValueChange={setPick}>
                      <SelectTrigger><SelectValue placeholder={t("panel.select")} /></SelectTrigger>
                      <SelectContent>
                        {(clients.data ?? []).map((c) => <SelectItem key={c.id} value={c.id}>{c.display_name}{accountsLabel(c.id)}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button size="sm" variant="outline" disabled={busy || !pick} onClick={() => void run(() => linkClient(r, pick))}>{t("panel.match")}</Button>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-48 flex-1">
                    <Label className="text-xs">{t("panel.orCreate")}</Label>
                    <Input dir="auto" value={newName} onChange={(e) => setNewName(e.target.value)} />
                  </div>
                  <Select value={newType} onValueChange={(v) => setNewType(v as EntityType)}>
                    <SelectTrigger className="w-32"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(Object.keys(ENTITY_TYPE_LABELS) as EntityType[]).map((et) => <SelectItem key={et} value={et}>{t(`entity.${et}`)}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Button size="sm" variant="outline" disabled={busy || !newName.trim()}
                    onClick={() => void run(() => createClientAndLink(r, newName, newType))}>{t("panel.create")}</Button>
                </div>
                <p className="text-xs text-muted-foreground">{r.admin_id ? t("panel.rememberedAccount", { name: r.investor_name, account: ltr(r.admin_id) }) : t("panel.remembered", { name: r.investor_name })}</p>
              </div>
            ) : (
              <p className="text-muted-foreground">{t("panel.notMatched")}</p>
            )}
          </section>

          {/* ---------- same holding under another name ---------- */}
          {sameHolding && (
            <section className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:bg-amber-950/30">
              <h3 className="font-semibold">{t("panel.sameHoldingTitle")}</h3>
              <p>
                {t("panel.sameHoldingText", {
                  name: sameHolding.candidate.fund_name ?? "—",
                  date: sameHolding.candidate.as_of_date ? fmtDate(sameHolding.candidate.as_of_date) : "—",
                })}
              </p>
              <p className="text-xs text-muted-foreground">{t("panel.sameHoldingHint")}</p>
              {editable && (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={busy}
                    onClick={() => void run(() => linkSameHolding(r, sameHolding.targetKey, sameHolding.candidate.fund_name ?? sameHolding.targetKey))}>
                    {t("panel.sameHoldingYes")}
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy}
                    onClick={() => void run(() => markDifferentHolding(r, sameHolding.targetKey, sameHolding.candidate.fund_name ?? sameHolding.targetKey))}>
                    {t("panel.sameHoldingNo")}
                  </Button>
                </div>
              )}
            </section>
          )}

          {/* ---------- values ---------- */}
          <section className="space-y-3">
            <h3 className="font-semibold">{t("panel.values")}</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs" htmlFor="rv-nav">{t("panel.value")}</Label>
                <Input id="rv-nav" inputMode="decimal" dir="ltr" value={nav} disabled={!editable || busy} onChange={(e) => setNav(e.target.value)}
                  onBlur={() => void run(() => setValue(r, numOrNull(nav)))} />
                {r.extracted_nav !== null && r.extracted_nav !== r.nav && (
                  <p className="mt-1 text-xs text-muted-foreground">{t("panel.fileSaid", { value: r.extracted_nav.toLocaleString(locale) })}</p>
                )}
              </div>
              <div>
                <Label className="text-xs" htmlFor="rv-ccy">{t("panel.currency")}</Label>
                <Input id="rv-ccy" maxLength={3} dir="ltr" value={ccy} disabled={!editable || busy} onChange={(e) => setCcy(e.target.value.toUpperCase())}
                  onBlur={() => void run(() => setCurrency(r, ccy))} />
              </div>
              <div>
                <Label className="text-xs" htmlFor="rv-invested">{t("panel.invested")}</Label>
                <Input id="rv-invested" inputMode="decimal" dir="ltr" value={invested} disabled={!editable || busy || !r.entity_id}
                  onChange={(e) => setInvestedVal(e.target.value)}
                  onBlur={() => void run(() => setInvested(r, numOrNull(invested)))} />
              </div>
              <div>
                <Label className="text-xs" htmlFor="rv-paidback">{t("panel.paidBack")}</Label>
                <Input id="rv-paidback" inputMode="decimal" dir="ltr" value={paidBack} disabled={!editable || busy || !r.entity_id}
                  onChange={(e) => setPaidBackVal(e.target.value)}
                  onBlur={() => void run(() => setPaidBack(r, numOrNull(paidBack)))} />
              </div>
              <p className="col-span-2 -mt-1 text-xs text-muted-foreground">{t("panel.investedHint")}{editable && !r.entity_id ? ` ${t("panel.investedNeedsClient")}` : ""}</p>
              <div>
                <Label className="text-xs" htmlFor="rv-date">{t("panel.date")}</Label>
                <Input id="rv-date" type="date" value={dateVal} disabled={!editable || busy} onChange={(e) => setDateVal(e.target.value)}
                  onBlur={() => void run(() => setDate(r, dateVal || null))} />
              </div>
              <div>
                <Label className="text-xs">{t("panel.type")}</Label>
                <Select value={r.asset_class} disabled={!editable || busy}
                  onValueChange={(v) => void run(() => setAssetClass(r, v as AssetClass))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ASSET_CLASSES.map((c) => <SelectItem key={c} value={c}>{t(`class.${c}`)}</SelectItem>)}
                  </SelectContent>
                </Select>
                {r.isin ? (
                  <p className="mt-1 text-xs text-muted-foreground">{t("panel.locked", { isin: r.isin })}</p>
                ) : r.fund_name ? (
                  <p className="mt-1 text-xs text-muted-foreground">{t("panel.lockedByName", { name: r.fund_name })}</p>
                ) : null}
              </div>
            </div>
            {previous.data && (
              <p className="text-xs text-muted-foreground">
                {t("panel.lastApproved", { value: `${previous.data.nav.toLocaleString(locale)} ${previous.data.currency ?? ""}`.trim() })}
                {previous.data.as_of_date ? t("panel.lastApprovedAsOf", { date: fmtDate(previous.data.as_of_date) }) : ""}
                {r.nav !== null && previous.data.nav !== 0 && (!r.currency || !previous.data.currency || r.currency === previous.data.currency)
                  ? t("panel.change", { pct: ((r.nav / previous.data.nav - 1) * 100).toFixed(1) })
                  : ""}
              </p>
            )}
            {r.unfunded_commitment !== null && (
              <p className="text-xs text-muted-foreground">{t("panel.unfunded", { amount: `${r.unfunded_commitment.toLocaleString(locale)} ${r.currency ?? ""}`.trim() })}</p>
            )}
            <p className="text-xs text-muted-foreground">{t("panel.savedHint")}</p>
          </section>

          {r.notes.length > 0 && (
            <section>
              <h3 className="font-semibold">{t("panel.notes")}</h3>
              <ul className="mt-1 list-disc space-y-0.5 ps-5 text-xs text-muted-foreground">
                {r.notes.map((n, i) => <li key={i} dir="auto">{n}</li>)}
              </ul>
            </section>
          )}

          {error && <p role="alert" className="text-destructive">{error}</p>}

          {/* ---------- undo for decided holdings ---------- */}
          {canWrite && decided && (
            <section className="space-y-2 border-t pt-4">
              <p className="text-xs text-muted-foreground">
                {r.status === "approved" ? t("panel.decidedApproved") : t("panel.decidedRejected")}
              </p>
              <Button variant="outline" disabled={busy}
                onClick={() => void run(() => (r.status === "approved" ? undoApproval(r.id) : restoreRejected(r.id)), true)}>
                {r.status === "approved" ? t("panel.undo") : t("panel.restore")}
              </Button>
            </section>
          )}

          {/* ---------- decision ---------- */}
          {editable && (
            <section className="space-y-3 border-t pt-4">
              {blockers.length > 0 && (
                <p className="text-xs text-muted-foreground">{t("panel.before", { items: blockers.map((b) => t(`blocker.${b}`)).join(" · ") })}</p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy || blockers.length > 0} onClick={() => void run(() => approve(r), true)}>
                  <Check className="me-1 h-4 w-4" aria-hidden /> {t("panel.approve")}
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => void run(() => toggleFlagged(r))}>
                  <Flag className="me-1 h-4 w-4" aria-hidden /> {r.status === "flagged" ? t("panel.unflag") : t("panel.flag")}
                </Button>
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-48 flex-1">
                  <Label className="text-xs" htmlFor="rv-reason">{t("panel.rejectLabel")}</Label>
                  <Input id="rv-reason" dir="auto" placeholder={t("panel.reason")} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} />
                </div>
                <Button variant="outline" className="text-destructive" disabled={busy}
                  onClick={() => void run(() => reject(r, rejectReason), true)}>
                  <X className="me-1 h-4 w-4" aria-hidden /> {t("panel.reject")}
                </Button>
              </div>
            </section>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
