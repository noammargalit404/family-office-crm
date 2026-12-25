import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { LANGUAGES, ltr, useI18n } from "@/lib/i18n";
import { readTotals } from "@/lib/read.functions";
import { hasProblem, useTotalCheck, type TotalCheckItem } from "@/lib/use-total-check";

/** Compares every account's newest statement with what was approved, and lists what to do about each difference. */
export function TotalCheck({ onOpen }: { onOpen: (recordId: string) => void }) {
  const { canWrite } = useAuth();
  const { t, lang, date } = useI18n();
  const locale = LANGUAGES[lang].locale;
  const qc = useQueryClient();
  const q = useTotalCheck();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (q.isLoading) return null;
  if (q.error) return <p role="alert" className="mb-4 text-sm text-destructive">{t("common.couldntLoad", { error: q.error.message })}</p>;
  const { items, notChecked } = q.data!;
  const problems = items.filter(hasProblem);
  const notComparable = items.filter((i) => !i.check).length;
  if (items.length === 0 && notChecked.length === 0) return null;

  const money = (n: number | null, ccy: string | null) =>
    n === null ? "—" : ltr(`${n.toLocaleString(locale, { maximumFractionDigits: 0 })}${ccy ? ` ${ccy}` : ""}`);

  async function checkOld() {
    setError(null);
    const failed: string[] = [];
    for (const [i, f] of notChecked.entries()) {
      setBusy(t("total.checking", { i: i + 1, n: notChecked.length }));
      try { await readTotals({ data: { rawFileId: f.id } }); } catch (e) { failed.push(`${f.filename}: ${e instanceof Error ? e.message : String(e)}`); }
    }
    await qc.invalidateQueries({ queryKey: ["holdings_records"] });
    await qc.invalidateQueries({ queryKey: ["raw_files"] });
    if (failed.length) setError(failed.join("; "));
    setBusy(null);
  }

  async function markFull(fileId: string) {
    setError(null);
    setBusy(t("common.saving"));
    const { error: e } = await supabase.from("raw_files").update({ full_snapshot: true }).eq("id", fileId);
    if (e) setError(e.message);
    await Promise.all([["raw_files"], ["current_positions"], ["holdings_records"]].map((queryKey) => qc.invalidateQueries({ queryKey })));
    setBusy(null);
  }

  const card = (i: TotalCheckItem) => {
    const c = i.check;
    const ccy = i.total.currency;
    return (
      <li key={`${i.file.id}|${i.total.account ?? i.total.investor_name ?? ""}`} className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:bg-amber-950/30">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <span className="font-medium" dir="auto">{i.clientName ?? i.total.investor_name ?? "—"}</span>
          {i.total.account && <span className="text-muted-foreground">{t("panel.account")} {ltr(i.total.account)}</span>}
          <span className="text-xs text-muted-foreground"><bdi>{i.file.filename}</bdi>{i.total.as_of_date ? ` · ${date(i.total.as_of_date)}` : ""}</span>
        </div>
        {c && !c.ok && (
          <p className="mt-1">{t("total.compare", { total: money(c.total, ccy), approved: money(c.approved, ccy), diff: money(c.total - c.approved, ccy) })}</p>
        )}
        <ul className="mt-1 list-disc space-y-1 ps-5">
          {c && !c.ok && [...c.waiting.map((r) => ({ r, key: "total.waiting" as const })), ...c.rejected.map((r) => ({ r, key: "total.rejected" as const }))].map(({ r, key }) => (
            <li key={r.id}>
              <button type="button" className="underline" onClick={() => onOpen(r.id)}><span dir="auto">{r.fund_name ?? "—"}</span></button>
              {" "}{money(r.nav, ccy)} · {t(key)}
            </li>
          ))}
          {c && c.unexplained !== 0 && <li>{t("total.unexplained", { amount: money(c.unexplained, ccy) })}</li>}
          {i.stillCounted.map((p) => (
            <li key={p.id}><span dir="auto">{p.fund_name ?? "—"}</span> {money(p.nav, p.currency)} · {t("total.stillCounted", { date: p.as_of_date ? date(p.as_of_date) : "—" })}</li>
          ))}
        </ul>
        {i.stillCounted.length > 0 && canWrite && (
          <div className="mt-2">
            <p className="text-xs text-muted-foreground">{t("total.markFullHint")}</p>
            <Button size="sm" variant="outline" className="mt-1" disabled={busy !== null} onClick={() => void markFull(i.file.id)}>{t("inbox.markFull")}</Button>
          </div>
        )}
      </li>
    );
  };

  return (
    <section className="mb-6 rounded-lg border p-4" aria-live="polite">
      <h2 className="text-base font-semibold">{t("total.title")}</h2>
      {items.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {problems.length > 0
            ? t("total.problems", { n: problems.length, total: items.length })
            : items.length > notComparable ? t("total.allGood", { n: items.length - notComparable }) : null}
          {notComparable > 0 && <span className="block">{t("total.notComparable", { n: notComparable })}</span>}
        </p>
      )}
      {problems.length > 0 && <ul className="mt-3 space-y-2">{problems.map(card)}</ul>}
      {notChecked.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <span className="text-muted-foreground">{t("total.notChecked", { n: notChecked.length })}</span>
          {canWrite && <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => void checkOld()}>{t("total.checkNow")}</Button>}
        </div>
      )}
      {busy && <p className="mt-2 text-sm">{busy}</p>}
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
    </section>
  );
}
