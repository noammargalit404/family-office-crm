import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { parseAmount } from "@/lib/amounts";
import type { AssetClass } from "@/lib/extraction";
import { LANGUAGES, ltr, useI18n } from "@/lib/i18n";
import { setApprovedAmounts } from "@/lib/review-actions";

export type InvestedRow = {
  id: string;
  fund_name: string | null;
  asset_class: AssetClass | null;
  nav: number | null;
  currency: string | null;
  admin_id: string | null;
  invested: number | null;
  paidBack: number | null;
};

type Draft = { invested: string; paidBack: string };
const text = (n: number | null) => (n === null ? "" : n.toLocaleString("en-US", { maximumFractionDigits: 2 }));

/** Enter the amount invested and paid back for all of a client's approved investments at once. */
export function InvestedEditor({ rows }: { rows: InvestedRow[] }) {
  const { t, lang } = useI18n();
  const locale = LANGUAGES[lang].locale;
  const qc = useQueryClient();
  // The report's link (#invested) opens the form directly.
  const [open, setOpen] = useState(() => globalThis.location?.hash === "#invested");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<number | null>(null);

  // Cash has no amount invested.
  const items = rows.filter((r) => r.asset_class !== "cash");
  if (items.length === 0) return null;
  const missing = items.filter((r) => r.invested === null).length;
  const manyAccounts = new Set(items.map((r) => r.admin_id)).size > 1;
  const draftOf = (r: InvestedRow): Draft => drafts[r.id] ?? { invested: text(r.invested), paidBack: text(r.paidBack) };
  const edit = (r: InvestedRow, patch: Partial<Draft>) => {
    setSaved(null);
    setDrafts((d) => ({ ...d, [r.id]: { ...(d[r.id] ?? draftOf(r)), ...patch } }));
  };

  async function save() {
    const bad: Record<string, string> = {};
    const changes: { r: InvestedRow; invested: number | null; paidBack: number | null }[] = [];
    for (const r of items) {
      if (!drafts[r.id]) continue;
      const invested = parseAmount(draftOf(r).invested);
      const paidBack = parseAmount(draftOf(r).paidBack);
      if (invested === "invalid" || paidBack === "invalid") bad[r.id] = t("invested.badNumber");
      else if (invested !== r.invested || paidBack !== r.paidBack) changes.push({ r, invested, paidBack });
    }
    setErrors(bad);
    if (Object.keys(bad).length) return; // nothing is saved until every number is readable
    setBusy(true);
    const failed: Record<string, string> = {};
    for (const c of changes) {
      try {
        await setApprovedAmounts(c.r.id, c);
      } catch (e) {
        failed[c.r.id] = e instanceof Error ? e.message : String(e);
      }
    }
    await Promise.all([["current_positions"], ["holdings_records"], ["corrections"]].map((queryKey) => qc.invalidateQueries({ queryKey })));
    setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([id]) => failed[id])));
    setErrors(failed);
    setSaved(changes.length - Object.keys(failed).length);
    setBusy(false);
  }

  return (
    <section id="invested" className="mb-8 rounded-lg border p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <h2 className="text-base font-semibold">{t("invested.title")}</h2>
          <p className="text-sm text-muted-foreground">
            {missing > 0 ? t("invested.missing", { n: missing, total: items.length }) : t("invested.complete")}
          </p>
        </div>
        <Button variant={open || missing === 0 ? "outline" : "default"} size="sm" disabled={busy} onClick={() => setOpen(!open)}>
          {open ? t("invested.close") : t("invested.open")}
        </Button>
      </div>
      {open && (
        <form className="mt-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
          <p className="mb-3 text-xs text-muted-foreground">{t("invested.hint")}</p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("holdings.colHolding")}</TableHead>
                <TableHead className="text-end">{t("holdings.colValue")}</TableHead>
                <TableHead>{t("panel.invested")}</TableHead>
                <TableHead>{t("panel.paidBack")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((r) => (
                <TableRow key={r.id} className="align-top">
                  <TableCell className="max-w-64">
                    <div dir="auto">{r.fund_name ?? "—"}</div>
                    {manyAccounts && r.admin_id && <div className="text-xs text-muted-foreground">{t("panel.account")} {ltr(r.admin_id)}</div>}
                    {errors[r.id] && <div role="alert" className="text-xs text-destructive">{errors[r.id]}</div>}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-end tabular-nums">
                    {r.nav === null ? "—" : ltr(`${r.nav.toLocaleString(locale, { maximumFractionDigits: 0 })} ${r.currency ?? ""}`.trim())}
                  </TableCell>
                  {(["invested", "paidBack"] as const).map((f) => (
                    <TableCell key={f}>
                      <Input className="h-8 w-32" inputMode="decimal" dir="ltr" disabled={busy} value={draftOf(r)[f]}
                        aria-label={`${t(f === "invested" ? "panel.invested" : "panel.paidBack")}: ${r.fund_name ?? ""}`}
                        onChange={(e) => edit(r, { [f]: e.target.value })} />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <div className="mt-3 flex items-center gap-3">
            <Button type="submit" size="sm" disabled={busy || Object.keys(drafts).length === 0}>{busy ? t("common.saving") : t("invested.save")}</Button>
            {saved !== null && <span role="status" className="text-sm text-muted-foreground">{t("invested.saved", { n: saved })}</span>}
          </div>
        </form>
      )}
    </section>
  );
}
