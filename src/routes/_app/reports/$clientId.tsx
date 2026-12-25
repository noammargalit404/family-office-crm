import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, Printer } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { accountKey } from "@/lib/client-match";
import type { AssetClass } from "@/lib/extraction";
import { formatTotals, type Totals } from "@/lib/holdings";
import {
  LANGUAGES, formatDate, formatDateTime, formatLongDate, translate, useI18n, type Lang, type Vars,
} from "@/lib/i18n";
import type { MessageKey } from "@/lib/i18n/en";
import { linkMap } from "@/lib/holding-links";
import { isCounted, isMissingFromBankFile } from "@/lib/positions";
import { SECTIONS, buildReport, splitByAccount, type ReportPosition, type AccountReport, type ReportSection, type SectionKey } from "@/lib/report";
import { hasProblem, useTotalCheck, type TotalCheckItem } from "@/lib/use-total-check";
import { holdingReturn, previousValuations, sumReturns, valueChange, type FundReturn, type ReturnBasis } from "@/lib/returns";

export const Route = createFileRoute("/_app/reports/$clientId")({
  head: () => ({ meta: [{ title: "Client report | Family Office CRM" }] }),
  component: ReportCrafter,
});

const todayIso = () => new Date().toISOString().slice(0, 10);

type Options = {
  include: Record<SectionKey, boolean>;
  allocation: boolean;
  earnings: boolean;
  changes: boolean;
  fundDetails: boolean;
  isin: boolean;
  source: boolean;
  glossary: boolean;
  byAccount: boolean;
};

function ReportCrafter() {
  const { clientId } = Route.useParams();
  const { session, canWrite } = useAuth();
  const { t, lang: uiLang } = useI18n();

  const client = useQuery({
    queryKey: ["entity", clientId, "name"],
    queryFn: async () => {
      const { data, error } = await supabase.from("entities").select("id, display_name").eq("id", clientId).maybeSingle();
      if (error) throw error;
      return data;
    },
  });
  const positions = useQuery({
    queryKey: ["current_positions", clientId, "report"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("current_positions")
        .select("id, fund_name, isin, currency, nav, as_of_date, effective_class, source, lag_days, contributions_cumulative, distributions_cumulative, unfunded_commitment, suppressed, not_in_latest_bank_file, quantity, stated_gain, stated_return, admin_id, account_key")
        .eq("entity_id", clientId);
      if (error) throw error;
      return data;
    },
  });
  const history = useQuery({
    queryKey: ["holdings_records", "approved-history", clientId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("holdings_records")
        .select("id, isin, fund_name, source, as_of_date, nav, currency, contributions_cumulative, distributions_cumulative, quantity, created_at, admin_id, raw_file_id")
        .eq("entity_id", clientId).eq("status", "approved");
      if (error) throw error;
      return data;
    },
  });

  const links = useQuery({
    queryKey: ["corrections", "dedup-active"],
    queryFn: async () => {
      const { data, error } = await supabase.from("corrections")
        .select("scope_key, corrected_value").eq("stage", "dedup").eq("status", "active");
      if (error) throw error;
      return data;
    },
  });

  const checks = (useTotalCheck().data?.items ?? []).filter((i) => i.entityId === clientId);

  const [reportLang, setReportLang] = useState<Lang>(uiLang);
  const [title, setTitle] = useState<string | null>(null); // null = default title in the report language
  const [reportDate, setReportDate] = useState(todayIso());
  const [preparedBy, setPreparedBy] = useState(session?.user.email ?? "");
  const [note, setNote] = useState("");
  const [opt, setOpt] = useState<Options>({
    include: { bank: true, alternatives: true, notes: true },
    allocation: true, earnings: true, changes: true, fundDetails: true, isin: false, source: false, glossary: true, byAccount: true,
  });

  const rows: ReportPosition[] = useMemo(() => (positions.data ?? [])
    .filter((p) => isCounted(p) && p.id)
    .map((p) => ({
      id: p.id!, fund_name: p.fund_name, isin: p.isin, currency: p.currency, nav: p.nav, as_of_date: p.as_of_date,
      asset_class: (p.effective_class ?? "unknown") as AssetClass, source: p.source ?? "manual", lag_days: p.lag_days,
      contributions_cumulative: p.contributions_cumulative, distributions_cumulative: p.distributions_cumulative,
      quantity: p.quantity, stated_gain: p.stated_gain, stated_return: p.stated_return,
      unfunded_commitment: p.unfunded_commitment, admin_id: p.admin_id, account_key: p.account_key ?? "",
    })), [positions.data]);
  const hidden = (positions.data ?? []).filter((p) => p.suppressed).length;
  const sold = (positions.data ?? []).filter((p) => isMissingFromBankFile(p)).length;
  const noAmount = rows.filter((p) => p.asset_class !== "cash" && p.contributions_cumulative === null).length;
  const anyIsin = rows.some((p) => !!p.isin);
  const report = useMemo(() => buildReport(rows, opt.include), [rows, opt.include]);
  const accounts = useMemo(() => splitByAccount(rows, opt.include), [rows, opt.include]);
  const previous = useMemo(() => previousValuations(rows, history.data ?? [], linkMap(links.data ?? [])), [rows, history.data, links.data]);

  if (client.isLoading || positions.isLoading) return <div className="p-8 text-sm text-muted-foreground">{t("common.loading")}</div>;
  if (client.error || positions.error) {
    return <div role="alert" className="p-8 text-sm text-destructive">{t("common.couldntLoad", { error: (client.error ?? positions.error)!.message })}</div>;
  }
  if (!client.data) return <div className="p-8 text-sm text-muted-foreground">{t("client.notFound")}</div>;

  const check = (id: string, label: string, value: boolean, set: (v: boolean) => void) => (
    <div className="flex items-center gap-2" key={id}>
      <Checkbox id={id} checked={value} onCheckedChange={(v) => set(v === true)} />
      <Label htmlFor={id} className="text-sm font-normal">{label}</Label>
    </div>
  );

  return (
    <div className="flex flex-col gap-6 p-6 lg:flex-row print:block print:p-0">
      <style>{"@media print { @page { size: A4; margin: 14mm; } body { background: #fff; } }"}</style>

      {/* ---------- options (in the app language, never printed) ---------- */}
      <aside className="w-full shrink-0 space-y-5 lg:w-72 print:hidden">
        <Link to="/reports" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="me-1 h-4 w-4 rtl:rotate-180" aria-hidden /> {t("rb.back")}
        </Link>
        <div className="space-y-3">
          <div>
            <Label className="text-xs">{t("rb.language")}</Label>
            <div className="mt-1 flex gap-1" role="group" aria-label={t("rb.language")}>
              {(Object.keys(LANGUAGES) as Lang[]).map((l) => (
                <Button key={l} type="button" size="sm" variant={reportLang === l ? "default" : "outline"} onClick={() => setReportLang(l)}>
                  {LANGUAGES[l].label}
                </Button>
              ))}
            </div>
          </div>
          <div>
            <Label htmlFor="r-title" className="text-xs">{t("rb.title")}</Label>
            <Input id="r-title" dir="auto" value={title ?? translate(reportLang, "rep.defaultTitle")} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="r-date" className="text-xs">{t("rb.date")}</Label>
            <Input id="r-date" type="date" value={reportDate} onChange={(e) => setReportDate(e.target.value || todayIso())} />
          </div>
          <div>
            <Label htmlFor="r-by" className="text-xs">{t("rb.preparedBy")}</Label>
            <Input id="r-by" dir="auto" value={preparedBy} onChange={(e) => setPreparedBy(e.target.value)} />
          </div>
        </div>
        <div className="space-y-2">
          <div className="text-xs font-medium text-muted-foreground">{t("rb.sections")}</div>
          {SECTIONS.map((s) => check(`r-s-${s.key}`, translate(uiLang, `rep.section.${s.key}`), opt.include[s.key],
            (v) => setOpt({ ...opt, include: { ...opt.include, [s.key]: v } })))}
        </div>
        <div className="space-y-2">
          <div className="text-xs font-medium text-muted-foreground">{t("rb.details")}</div>
          {accounts.length > 1 && check("r-acct", t("rb.byAccount"), opt.byAccount, (v) => setOpt({ ...opt, byAccount: v }))}
          {check("r-alloc", t("rb.allocation"), opt.allocation, (v) => setOpt({ ...opt, allocation: v }))}
          {check("r-earn", t("rb.earnings"), opt.earnings, (v) => setOpt({ ...opt, earnings: v }))}
          {check("r-chg", t("rb.changes"), opt.changes, (v) => setOpt({ ...opt, changes: v }))}
          {check("r-fund", t("rb.fundDetails"), opt.fundDetails, (v) => setOpt({ ...opt, fundDetails: v }))}
          {check("r-isin", t("rb.isin"), opt.isin, (v) => setOpt({ ...opt, isin: v }))}
          {opt.isin && !anyIsin && <p className="ps-6 text-xs text-muted-foreground">{t("rb.noIsin")}</p>}
          {check("r-src", t("rb.source"), opt.source, (v) => setOpt({ ...opt, source: v }))}
          {check("r-gloss", t("rb.glossary"), opt.glossary, (v) => setOpt({ ...opt, glossary: v }))}
        </div>
        {checks.some(hasProblem) && (
          <div role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm dark:bg-red-950/30">
            <p>{t("rb.totalProblem")}</p>
            <Link to="/review" className="mt-1 inline-block font-medium underline">{t("rb.totalOpen")}</Link>
          </div>
        )}
        {opt.fundDetails && noAmount > 0 && (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:bg-amber-950/30">
            <p>{t("rb.missingInvested", { n: noAmount })}</p>
            {canWrite && (
              <Link to="/clients/$clientId" params={{ clientId }} hash="invested" className="mt-1 inline-block font-medium underline">{t("invested.open")}</Link>
            )}
          </div>
        )}
        <div>
          <Label htmlFor="r-note" className="text-xs">{t("rb.note")}</Label>
          <Textarea id="r-note" dir="auto" rows={4} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <Button className="w-full" onClick={() => window.print()} disabled={report.holdings === 0}>
          <Printer className="me-2 h-4 w-4" aria-hidden /> {t("rb.print")}
        </Button>
        <p className="text-xs text-muted-foreground">{t("rb.printHint")}</p>
      </aside>

      {/* ---------- the report (in the report language and direction) ---------- */}
      <ReportDocument
        lang={reportLang}
        clientName={client.data.display_name}
        title={title ?? translate(reportLang, "rep.defaultTitle")}
        reportDate={reportDate}
        preparedBy={preparedBy}
        note={note}
        opt={opt}
        report={report}
        accounts={accounts}
        statements={checks}
        previous={previous}
        hidden={hidden}
        sold={sold}
      />
    </div>
  );
}

// =====================================================================================

type DocProps = {
  lang: Lang;
  clientName: string;
  title: string;
  reportDate: string;
  preparedBy: string;
  note: string;
  opt: Options;
  report: ReturnType<typeof buildReport>;
  accounts: AccountReport[];
  /** Newest statement of each account, for gains it prints per group. */
  statements: TotalCheckItem[];
  previous: ReturnType<typeof previousValuations>;
  hidden: number;
  sold: number;
};

function ReportDocument({ lang, clientName, title, reportDate, preparedBy, note, opt, report, accounts, statements, previous, hidden, sold }: DocProps) {
  const { dir, locale } = LANGUAGES[lang];
  const r = (key: MessageKey, vars?: Vars) => translate(lang, key, vars);
  const n0 = (v: number | null) => (v === null ? "—" : v.toLocaleString(locale, { maximumFractionDigits: 0 }));
  // Keep numbers, signs and currency codes in a fixed left-to-right order inside Hebrew text.
  const iso = (x: string) => `\u2066${x}\u2069`;
  const money = (v: number | null, ccy: string | null) => (v === null ? "—" : iso(`${n0(v)}${ccy ? ` ${ccy}` : ""}`));
  const signedMoney = (v: number, ccy: string) =>
    iso(`${v.toLocaleString(locale, { maximumFractionDigits: 0, signDisplay: "exceptZero" })} ${ccy}`);
  const pct = (v: number, signed = false) =>
    iso(v.toLocaleString(locale, { style: "percent", maximumFractionDigits: 1, ...(signed ? { signDisplay: "exceptZero" as const } : {}) }));
  const multiple = (v: number) => iso(`${v.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}x`);
  const date = (iso: string | null) => formatDate(lang, iso);
  const longDate = (iso: string) => formatLongDate(lang, iso);
  const totals = (tt: Totals) => iso(formatTotals(tt, locale, "?"));
  const split = opt.byAccount && accounts.length > 1;
  const accountName = (a: { label: string | null }) => (a.label ? r("rep.account", { account: iso(a.label) }) : r("rep.accountUnknown"));
  const accountOf = new Map(accounts.map((a) => [a.key, accountName(a)]));
  const multiCurrency = Object.keys(report.totals).length > 1;

  // earnings: holdings that report the amount paid in
  const allItems = report.sections.flatMap((s) => s.items);
  // From the amount invested, else from the gain or return % the statement prints.
  const earned = allItems
    .map((p) => ({ p, hr: holdingReturn(p) }))
    .filter((x): x is { p: ReportPosition; hr: { ret: FundReturn; basis: ReturnBasis } } => x.hr !== null)
    .map(({ p, hr }) => ({ p, ret: hr.ret, basis: hr.basis }));
  const anyStated = earned.some((x) => x.basis === "stated");
  // Change since each holding's previous statement, per currency. Only changes that exclude purchases and sales are a gain;
  // the rest are added up apart and described as a change in value.
  const sinceLast: Record<string, { gain: number; base: number; n: number }> = {};
  const unclear: Record<string, { gain: number; base: number; n: number }> = {};
  for (const p of allItems) {
    const ch = valueChange(p, previous.get(p.id) ?? null);
    if (!ch) continue;
    const k = p.currency ?? "?";
    const t = ((ch.flowsUnknown ? unclear : sinceLast)[k] ??= { gain: 0, base: 0, n: 0 });
    t.gain += ch.change;
    t.base += ch.previous;
    t.n += 1;
  }
  const earnedTotals = sumReturns(earned.map((x) => ({ currency: x.p.currency, r: x.ret })));
  const dates = allItems.map((p) => p.as_of_date).filter((d): d is string => !!d).sort();
  const largest = [...report.allocation].sort((a, b) => (b.share ?? 0) - (a.share ?? 0))[0];

  // plain-language summary
  const summary: string[] = [r("rep.summary.value", { total: totals(report.totals) })];
  if (largest && largest.share !== null && report.allocation.length > 1) {
    summary.push(r("rep.summary.largest", { pct: Math.round(largest.share * 100), group: r(`class.${largest.key}`) }));
  }
  const sinceEntries = Object.entries(sinceLast);
  if (sinceEntries.length === 1) {
    const [ccy, x] = sinceEntries[0]!;
    summary.push(r("rep.summary.sinceLast", {
      n: x.n, gainWord: r(x.gain >= 0 ? "rep.gainWord.gain" : "rep.gainWord.loss"),
      gain: money(Math.abs(x.gain), ccy), pct: pct(x.base > 0 ? x.gain / x.base : 0, true),
    }));
  }
  const unclearEntries = Object.entries(unclear);
  if (unclearEntries.length === 1) {
    const [ccy, x] = unclearEntries[0]!;
    summary.push(r("rep.summary.sinceLastUnclear", { n: x.n, change: signedMoney(x.gain, ccy), pct: pct(x.base > 0 ? x.gain / x.base : 0, true) }));
  }
  const singleEarn = Object.entries(earnedTotals);
  if (singleEarn.length === 1) {
    const [ccy, e] = singleEarn[0]!;
    summary.push(r("rep.summary.earnings", {
      paidIn: money(e.paidIn, ccy), distributed: money(e.distributed, ccy), value: money(e.value, ccy),
      gainWord: r(e.gain >= 0 ? "rep.gainWord.gain" : "rep.gainWord.loss"), gain: money(Math.abs(e.gain), ccy), roic: pct(e.roic, true),
    }));
  }
  const ranked = [...earned].sort((a, b) => b.ret.roic - a.ret.roic);
  // Cash has no "amount invested", so it is not listed as missing.
  const missing = allItems.filter((p) => p.asset_class !== "cash" && holdingReturn(p) === null);
  if (ranked.length >= 2) {
    const best = ranked[0]!;
    const worst = ranked.at(-1)!;
    summary.push(r("rep.summary.bestWorst", {
      best: best.p.fund_name ?? "—", bestPct: pct(best.ret.roic, true),
      worst: worst.p.fund_name ?? "—", worstPct: pct(worst.ret.roic, true),
    }));
  }
  const maxAbsRoic = Math.max(0.0001, ...ranked.map((x) => Math.abs(x.ret.roic)));
  if (dates.length && dates[0] !== dates.at(-1)) summary.push(r("rep.summary.dates", { from: date(dates[0]!), to: date(dates.at(-1)!) }));

  const H2 = ({ children }: { children: ReactNode }) => <h2 className="text-base font-semibold text-neutral-900">{children}</h2>;
  const th = "py-2 font-medium";
  const num = "whitespace-nowrap py-2 ps-3 text-end tabular-nums";

  // Gains that a statement prints per group of investments, for accounts where some amounts invested aren't known.
  const groupGains = statements
    .map((s) => ({ s, groups: s.total.groups.filter((g) => g.gain !== null) }))
    .filter(({ s, groups }) => groups.length > 0 && allItems.some((p) => p.asset_class !== "cash" && p.contributions_cumulative === null
      && (!s.total.account || (p.account_key ?? "") === accountKey(s.total.account))));

  const renderSection = (s: ReportSection) => {
    // Every investment shows invested → paid back → current value → gain / loss. Cash has no cost, so not for cash alone.
    const investCols = opt.fundDetails && s.items.some((p) => p.asset_class !== "cash");
    const unfundedCol = opt.fundDetails && s.items.some((p) => p.unfunded_commitment !== null);
    const showChange = opt.changes && s.items.some((p) => previous.has(p.id));
    // Without the invested columns, the return % still gets its own column.
    const showRoic = !investCols && opt.earnings && s.items.some((p) => holdingReturn(p) !== null);
    const cols = 2 + (investCols ? 2 : 0) + (unfundedCol ? 1 : 0) + (showChange ? 1 : 0) + (showRoic ? 1 : 0); // columns before the value
    return (
      <section key={s.key} className="mt-8">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-neutral-300 pb-1">
          <H2>{r(`rep.section.${s.key}`)}</H2>
          <span className="font-semibold tabular-nums">{totals(s.totals)}</span>
        </div>
        <p className="mt-1 text-xs text-neutral-500">
          {r(`rep.section.${s.key}Desc` as MessageKey)}{" "}
          {s.oldest && (s.oldest === s.newest
            ? r("rep.valuedAsOf", { date: longDate(s.oldest) })
            : r("rep.valuedRange", { from: longDate(s.oldest), to: longDate(s.newest!) }))}
        </p>
        <table className="mt-2 w-full border-collapse">
          <thead>
            <tr className="border-b border-neutral-300 text-xs text-neutral-500">
              <th className={`${th} text-start`}>{r("rep.colHolding")}</th>
              <th className={`${th} text-start`}>{r("rep.colAsOf")}</th>
              {investCols && <th className={`${th} ps-3 text-end`}>{r("rep.colPaidIn")}</th>}
              {investCols && <th className={`${th} ps-3 text-end`}>{r("rep.colDistributed")}</th>}
              {unfundedCol && <th className={`${th} ps-3 text-end`}>{r("rep.colUnfunded")}</th>}
              {showChange && <th className={`${th} ps-3 text-end`}>{r("rep.colChange")}</th>}
              {showRoic && <th className={`${th} ps-3 text-end`}>{r("rep.colRoic")}</th>}
              <th className={`${th} ps-3 text-end`}>{r(investCols ? "rep.colValueNow" : "rep.colValue")}</th>
              {investCols && <th className={`${th} ps-3 text-end`}>{r("rep.colGain")}</th>}
            </tr>
          </thead>
          {s.groups.map((g) => (
            <tbody key={g.key} className="break-inside-avoid">
              {s.groups.length > 1 && (
                <tr className="border-b border-neutral-200 bg-neutral-50">
                  <td colSpan={cols} className="px-1 py-1 text-xs font-semibold text-neutral-700">{r(`class.${g.key}`)}</td>
                  <td className="whitespace-nowrap px-1 py-1 text-end text-xs font-semibold tabular-nums text-neutral-700">{totals(g.totals)}</td>
                  {investCols && <td />}
                </tr>
              )}
              {g.items.map((p) => {
                const ch = valueChange(p, previous.get(p.id) ?? null);
                const hr = holdingReturn(p);
                const ret = hr?.ret ?? null;
                const cash = p.asset_class === "cash";
                const missingText = cash ? "—" : <span className="text-xs text-neutral-400">{r("rep.notProvided")}</span>;
                return (
                  <tr key={p.id} className="break-inside-avoid border-b border-neutral-200 align-top">
                    <td className={`py-2 pe-2 ${s.groups.length > 1 ? "ps-3" : ""}`}>
                      <div dir="auto">{p.fund_name ?? "—"}</div>
                      {(opt.isin && p.isin) || opt.source ? (
                        <div className="text-xs text-neutral-500">
                          {[opt.isin ? p.isin : null, opt.source ? r(p.source === "sanapir" ? "rep.bankFeed" : "rep.fundStatement") : null]
                            .filter(Boolean).join(" · ")}
                        </div>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap py-2 pe-2">
                      {date(p.as_of_date)}
                      {p.lag_days !== null && p.lag_days > 7 && <div className="text-xs text-neutral-500">{r("rep.daysOld", { n: p.lag_days })}</div>}
                    </td>
                    {investCols && (
                      <td className={num}>
                        {p.contributions_cumulative !== null ? n0(p.contributions_cumulative)
                          : ret ? <>{n0(ret.paidIn)}<div className="ms-auto w-24 whitespace-normal text-[11px] leading-tight text-neutral-500">{r("rep.investedCalc")}</div></>
                          : missingText}
                      </td>
                    )}
                    {investCols && (
                      <td className={num}>{p.distributions_cumulative !== null ? n0(p.distributions_cumulative) : missingText}</td>
                    )}
                    {unfundedCol && <td className={num}>{n0(p.unfunded_commitment)}</td>}
                    {showChange && (
                      <td className={num}>
                        {ch ? (
                          <>
                            <span className={ch.flowsUnknown ? "" : ch.change < 0 ? "text-red-700" : ch.change > 0 ? "text-emerald-700" : ""}>{pct(ch.pct, true)}</span>
                            <div className={`text-xs ${ch.flowsUnknown || ch.change === 0 ? "text-neutral-500" : ch.change < 0 ? "text-red-700" : "text-emerald-700"}`}>
                              {money(ch.change, p.currency)}
                            </div>
                            {ch.previousDate && <div className="text-xs text-neutral-500">{r("rep.sincePrev", { date: date(ch.previousDate) })}</div>}
                            {ch.flowsUnknown && ch.change !== 0 && <div className="ms-auto w-24 whitespace-normal text-[11px] leading-tight text-amber-700">{r("rep.unitsOneSide")}</div>}
                            {ch.netFlow !== null && ch.netFlow !== 0 && (
                              <div className="ms-auto w-24 whitespace-normal text-[11px] leading-tight text-neutral-500">
                                {r(ch.netFlow > 0 ? "rep.moneyAdded" : "rep.moneyOut", { amount: money(Math.abs(ch.netFlow), p.currency) })}
                              </div>
                            )}
                          </>
                        ) : "—"}
                      </td>
                    )}
                    {showRoic && (
                      <td className={`${num} ${ret ? (ret.gain < 0 ? "text-red-700" : "text-emerald-700") : ""}`}>
                        {ret ? pct(ret.roic, true) : "—"}
                      </td>
                    )}
                    <td className={num}>{money(p.nav, p.currency)}</td>
                    {investCols && (
                      <td className={`${num} ${ret ? (ret.gain < 0 ? "text-red-700" : "text-emerald-700") : ""}`}>
                        {ret ? <>{iso(n0(ret.gain))}<div className="text-xs">{pct(ret.roic, true)}</div></> : "—"}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          ))}
        </table>
        {showChange && <p className="mt-1 text-[11px] text-neutral-500">{r("rep.changesNote")}</p>}
      </section>
    );
  };

  return (
    <article dir={dir} lang={lang}
      className="mx-auto w-full max-w-[210mm] rounded-lg border bg-white p-10 text-[13px] leading-relaxed text-neutral-800 shadow-sm print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none">
      {/* header */}
      <header className="border-b-2 border-neutral-800 pb-4">
        <div className="text-xs uppercase tracking-wider text-neutral-500" dir="auto">{title}</div>
        <h1 className="mt-1 text-2xl font-semibold text-neutral-900" dir="auto">{clientName}</h1>
        <div className="mt-1 text-neutral-600">
          {longDate(reportDate)}{preparedBy ? ` · ${r("rep.preparedBy", { name: preparedBy })}` : ""}
        </div>
      </header>

      {report.holdings === 0 ? (
        <p className="mt-6 text-neutral-500">{r("rep.noHoldings")}</p>
      ) : (
        <>
          {/* at a glance */}
          <section className="mt-6 break-inside-avoid">
            <H2>{r("rep.atGlance")}</H2>
            <div className="mt-3 grid grid-cols-3 gap-3">
              <div className="rounded-md bg-neutral-100 p-3">
                <div className="text-xs text-neutral-500">{r("rep.totalValue")}</div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-neutral-900">{totals(report.totals)}</div>
              </div>
              <div className="rounded-md bg-neutral-100 p-3">
                <div className="text-xs text-neutral-500">{r("rep.holdingsCount")}</div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-neutral-900">{report.holdings}</div>
              </div>
              <div className="rounded-md bg-neutral-100 p-3">
                <div className="text-xs text-neutral-500">{r("rep.oldestValuation")}</div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-neutral-900">{dates[0] ? date(dates[0]) : "—"}</div>
              </div>
            </div>
            <div className="mt-4 space-y-1 text-[14px] leading-relaxed text-neutral-800">
              {summary.map((s, i) => <p key={i} dir="auto">{s}</p>)}
            </div>
            {multiCurrency && <p className="mt-2 text-xs text-neutral-500">{r("rep.notConverted")}</p>}
          </section>

          {note.trim() && (
            <section className="mt-5 whitespace-pre-wrap rounded border border-neutral-200 bg-neutral-50 p-3" dir="auto">{note}</section>
          )}

          {/* accounts */}
          {split && (
            <section className="mt-8 break-inside-avoid">
              <H2>{r("rep.accounts")}</H2>
              <table className="mt-2 w-full border-collapse">
                <thead>
                  <tr className="border-b border-neutral-300 text-xs text-neutral-500">
                    <th className={`${th} text-start`}>{r("rep.colAccount")}</th>
                    <th className={`${th} ps-3 text-end`}>{r("rep.holdingsCount")}</th>
                    <th className={`${th} ps-3 text-end`}>{r("rep.colValue")}</th>
                    {!multiCurrency && <th className={`${th} ps-3 text-end`}>{r("rep.colShare")}</th>}
                  </tr>
                </thead>
                <tbody>
                  {accounts.map((a) => {
                    const all = Object.values(report.totals)[0] ?? 0;
                    const own = Object.values(a.report.totals)[0] ?? 0;
                    return (
                      <tr key={a.key || "none"} className="border-b border-neutral-200">
                        <td className="py-2">{a.label ? iso(a.label) : r("rep.accountUnknown")}</td>
                        <td className={num}>{a.report.holdings}</td>
                        <td className={num}>{totals(a.report.totals)}</td>
                        {!multiCurrency && <td className={num}>{all > 0 ? pct(own / all) : "—"}</td>}
                      </tr>
                    );
                  })}
                  <tr className="border-t-2 border-neutral-800 font-semibold">
                    <td className="py-2">{r("rep.accountsTotal")}</td>
                    <td className={num}>{report.holdings}</td>
                    <td className={num}>{totals(report.totals)}</td>
                    {!multiCurrency && <td />}
                  </tr>
                </tbody>
              </table>
            </section>
          )}

          {/* allocation */}
          {opt.allocation && report.allocation.length > 0 && (
            <section className="mt-8 break-inside-avoid">
              <H2>{r("rep.allocation")}</H2>
              <p className="text-xs text-neutral-500">{r("rep.allocationHint")}</p>
              <table className="mt-2 w-full border-collapse">
                <thead>
                  <tr className="border-b border-neutral-300 text-start text-xs text-neutral-500">
                    <th className={`${th} text-start`}>{r("rep.colType")}</th>
                    <th className={`${th} text-end`}>{r("rep.colValue")}</th>
                    <th className={`${th} w-40 text-end`}>{r("rep.colShare")}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.allocation.map((g) => (
                    <tr key={g.key} className="border-b border-neutral-200">
                      <td className="py-2">{r(`class.${g.key}`)}</td>
                      <td className={num}>{totals(g.totals)}</td>
                      <td className="py-2">
                        {g.share !== null && (
                          <div className="flex items-center justify-end gap-2">
                            <div className="h-2 w-20 overflow-hidden rounded bg-neutral-200" aria-hidden>
                              <div className="h-2 bg-neutral-700" style={{ width: `${Math.round(g.share * 100)}%` }} />
                            </div>
                            <span className="w-12 text-end tabular-nums">{pct(g.share)}</span>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {/* holdings: one block per account, or all together */}
          {split ? accounts.map((a) => (
            <section key={a.key || "none"} className="mt-10">
              <div className="flex flex-wrap items-baseline justify-between gap-2 rounded-md bg-neutral-800 px-3 py-2 text-white [print-color-adjust:exact]">
                <h2 className="text-base font-semibold">{accountName(a)}</h2>
                <span className="font-semibold tabular-nums">{totals(a.report.totals)}</span>
              </div>
              <div className="-mt-3">{a.report.sections.map(renderSection)}</div>
            </section>
          )) : report.sections.map(renderSection)}

          {/* earnings and return on invested capital */}
          {opt.earnings && (
            <section className="mt-10 break-inside-avoid">
              <H2>{r("rep.earningsTitle")}</H2>
              <p className="mt-1 text-[13px] text-neutral-700">{r("rep.earningsIntro")}</p>
              {earned.length === 0 ? (
                <p className="mt-2 text-neutral-500">{r("rep.earningsNone")}</p>
              ) : (
                <table className="mt-3 w-full border-collapse">
                  <thead>
                    <tr className="border-b border-neutral-300 text-xs text-neutral-500">
                      <th className={`${th} w-6 text-start`}>{r("rep.colRank")}</th>
                      <th className={`${th} text-start`}>{r("rep.colHolding")}</th>
                      <th className={`${th} text-end`}>{r("rep.colPaidIn")}</th>
                      <th className={`${th} text-end`}>{r("rep.colTotalValue")}</th>
                      <th className={`${th} text-end`}>{r("rep.colGain")}</th>
                      <th className={`${th} text-end`}>{r("rep.colRoic")}</th>
                      <th className={`${th} text-end`}>{r("rep.colMultiple")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ranked.map(({ p, ret, basis }, i) => (
                      <tr key={p.id} className="break-inside-avoid border-b border-neutral-200 align-top">
                        <td className="py-2 pe-2 tabular-nums text-neutral-500">{i + 1}</td>
                        <td className="py-2 pe-2">
                          <div dir="auto">{p.fund_name ?? "—"}</div>
                          <div className="text-xs text-neutral-500">
                            {r(`class.${p.asset_class}`)}{split ? ` · ${accountOf.get(p.account_key ?? "") ?? ""}` : ""}{basis === "stated" ? ` · ${r("rep.asStated")}` : ""}
                          </div>
                          {/* bar: length = size of the return, green above zero, red below */}
                          <div className="mt-1 h-1.5 w-full max-w-40 rounded bg-neutral-100" aria-hidden>
                            <div className="h-1.5 rounded" style={{
                              width: `${Math.max(3, Math.round((Math.abs(ret.roic) / maxAbsRoic) * 100))}%`,
                              backgroundColor: ret.gain < 0 ? "#b91c1c" : "#047857",
                            }} />
                          </div>
                        </td>
                        <td className={num}>{money(ret.paidIn, p.currency)}</td>
                        <td className={num}>
                          {money(ret.totalValue, p.currency)}
                          {ret.distributed > 0 && <div className="text-xs text-neutral-500">{iso(`${n0(ret.value)} + ${n0(ret.distributed)}`)}</div>}
                        </td>
                        <td className={`${num} ${ret.gain < 0 ? "text-red-700" : "text-emerald-700"}`}>{money(ret.gain, p.currency)}</td>
                        <td className={`${num} font-semibold ${ret.gain < 0 ? "text-red-700" : "text-emerald-700"}`}>{pct(ret.roic, true)}</td>
                        <td className={num}>{multiple(ret.multiple)}</td>
                      </tr>
                    ))}
                    {Object.entries(earnedTotals).map(([ccy, e]) => (
                      <tr key={ccy} className="border-t-2 border-neutral-800 font-semibold">
                        <td className="py-2" colSpan={2}>{r("rep.earningsTotal", { ccy })}</td>
                        <td className={num}>{money(e.paidIn, ccy)}</td>
                        <td className={num}>{money(e.value + e.distributed, ccy)}</td>
                        <td className={`${num} ${e.gain < 0 ? "text-red-700" : "text-emerald-700"}`}>{money(e.gain, ccy)}</td>
                        <td className={`${num} ${e.gain < 0 ? "text-red-700" : "text-emerald-700"}`}>{pct(e.roic, true)}</td>
                        <td className={num}>{multiple(e.multiple)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {earned.length > 0 && missing.length > 0 && (
                <p className="mt-2 text-xs text-neutral-500">
                  {r("rep.missingInvested", { n: missing.length, names: missing.map((p) => p.fund_name ?? "—").join(", ") })}
                </p>
              )}
              {earned.length > 0 && (
                <div className="mt-4 rounded-md border border-neutral-200 bg-neutral-50 p-4">
                  <div className="text-sm font-semibold text-neutral-900">{r("rep.howToRead")}</div>
                  <ul className="mt-2 list-disc space-y-1 ps-5 text-[12.5px] text-neutral-700">
                    {(["rep.howToRead.1", "rep.howToRead.2", "rep.howToRead.3", "rep.howToRead.4", "rep.howToRead.5", "rep.howToRead.6", ...(anyStated ? ["rep.howToRead.7"] as const : [])] as const)
                      .map((k) => <li key={k}>{r(k)}</li>)}
                  </ul>
                </div>
              )}
            </section>
          )}

          {/* gains per group, as printed */}
          {opt.earnings && groupGains.length > 0 && (
            <section className="mt-10 break-inside-avoid">
              <H2>{r("rep.groupTitle")}</H2>
              <p className="mt-1 text-[13px] text-neutral-700">{r("rep.groupIntro")}</p>
              {groupGains.map(({ s, groups }) => (
                <div key={`${s.file.id}|${s.total.account ?? ""}`} className="mt-3 break-inside-avoid">
                  <div className="text-xs font-semibold text-neutral-700">
                    {[s.total.account ? r("rep.account", { account: iso(s.total.account) }) : null, s.total.as_of_date ? r("rep.valuedAsOf", { date: longDate(s.total.as_of_date) }) : null]
                      .filter(Boolean).join(" · ")}
                  </div>
                  <table className="mt-1 w-full border-collapse">
                    <thead>
                      <tr className="border-b border-neutral-300 text-xs text-neutral-500">
                        <th className={`${th} text-start`}>{r("rep.colGroup")}</th>
                        <th className={`${th} ps-3 text-end`}>{r("rep.colPaidIn")}</th>
                        <th className={`${th} ps-3 text-end`}>{r("rep.colValue")}</th>
                        <th className={`${th} ps-3 text-end`}>{r("rep.colGain")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {groups.map((g) => (
                        <tr key={g.name} className="border-b border-neutral-200 align-top">
                          <td className="py-2">{g.asset_class === "unknown" ? <bdi>{g.name}</bdi> : r(`class.${g.asset_class}`)}</td>
                          <td className={num}>{g.value === null ? "—" : money(g.value - g.gain!, s.total.currency)}</td>
                          <td className={num}>{money(g.value, s.total.currency)}</td>
                          <td className={`${num} ${g.gain! < 0 ? "text-red-700" : "text-emerald-700"}`}>
                            {signedMoney(g.gain!, s.total.currency ?? "")}
                            {g.return !== null && <div className="text-xs">{pct(g.return, true)}</div>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </section>
          )}

          {/* glossary */}
          {opt.glossary && (
            <section className="mt-10 break-inside-avoid">
              <H2>{r("rep.glossary")}</H2>
              <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-2 text-[12.5px] sm:grid-cols-2 print:grid-cols-2">
                {(["valuationDate", "value", "paidIn", "paidBack", "unfunded", "gain", "roic", "multiple"] as const).map((g) => (
                  <div key={g}>
                    <dt className="font-semibold text-neutral-900">{r(`rep.g.${g}`)}</dt>
                    <dd className="text-neutral-700">{r(`rep.g.${g}.d`)}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}

          <footer className="mt-10 border-t border-neutral-300 pt-3 text-[11px] leading-snug text-neutral-500">
            <p>
              {r("rep.footer.1")}
              {multiCurrency ? ` ${r("rep.footer.2")}` : ""}
              {hidden > 0 ? ` ${r("rep.footer.3")}` : ""}
              {sold > 0 ? ` ${r("rep.footer.4", { n: sold })}` : ""}
            </p>
            <p className="mt-1">{r("rep.footer.generated", { date: formatDateTime(lang, new Date()) })}</p>
          </footer>
        </>
      )}
    </article>
  );
}
