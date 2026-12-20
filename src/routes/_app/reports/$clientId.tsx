import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, Printer } from "lucide-react";
import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import type { AssetClass } from "@/lib/extraction";
import { formatTotals } from "@/lib/holdings";
import { SECTIONS, buildReport, type ReportPosition, type SectionKey } from "@/lib/report";

export const Route = createFileRoute("/_app/reports/$clientId")({
  head: () => ({ meta: [{ title: "Client report | Family Office CRM" }] }),
  component: ReportCrafter,
});

const fmt = (n: number | null) => (n === null ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: 0 }));
const todayIso = () => new Date().toISOString().slice(0, 10);
const longDate = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

function ReportCrafter() {
  const { clientId } = Route.useParams();
  const { session } = useAuth();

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
        .select("id, fund_name, isin, currency, nav, as_of_date, effective_class, source, lag_days, contributions_cumulative, distributions_cumulative, unfunded_commitment, suppressed")
        .eq("entity_id", clientId);
      if (error) throw error;
      return data;
    },
  });

  const [title, setTitle] = useState("Portfolio report");
  const [reportDate, setReportDate] = useState(todayIso());
  const [preparedBy, setPreparedBy] = useState(session?.user.email ?? "");
  const [note, setNote] = useState("");
  const [include, setInclude] = useState<Record<SectionKey, boolean>>({ bank: true, alternatives: true, notes: true });
  const [showAllocation, setShowAllocation] = useState(true);
  const [showFundDetails, setShowFundDetails] = useState(true);
  const [showIsin, setShowIsin] = useState(true);
  const [showSource, setShowSource] = useState(false);

  const rows: ReportPosition[] = useMemo(() => (positions.data ?? [])
    .filter((p) => !p.suppressed && p.id)
    .map((p) => ({
      id: p.id!, fund_name: p.fund_name, isin: p.isin, currency: p.currency, nav: p.nav, as_of_date: p.as_of_date,
      asset_class: (p.effective_class ?? "unknown") as AssetClass, source: p.source ?? "manual", lag_days: p.lag_days,
      contributions_cumulative: p.contributions_cumulative, distributions_cumulative: p.distributions_cumulative,
      unfunded_commitment: p.unfunded_commitment,
    })), [positions.data]);
  const hidden = (positions.data ?? []).filter((p) => p.suppressed).length;
  const report = useMemo(() => buildReport(rows, include), [rows, include]);
  const multiCurrency = Object.keys(report.totals).length > 1;

  if (client.isLoading || positions.isLoading) return <div className="p-8 text-sm text-muted-foreground">Loading…</div>;
  if (client.error || positions.error) {
    return <div role="alert" className="p-8 text-sm text-destructive">Couldn't load: {(client.error ?? positions.error)!.message}</div>;
  }
  if (!client.data) return <div className="p-8 text-sm text-muted-foreground">Client not found.</div>;

  const check = (id: string, label: string, value: boolean, set: (v: boolean) => void) => (
    <div className="flex items-center gap-2">
      <Checkbox id={id} checked={value} onCheckedChange={(v) => set(v === true)} />
      <Label htmlFor={id} className="text-sm font-normal">{label}</Label>
    </div>
  );

  return (
    <div className="flex flex-col gap-6 p-6 lg:flex-row print:block print:p-0">
      <style>{`@media print { @page { size: A4; margin: 14mm; } body { background: #fff; } }`}</style>

      {/* ---------- options (never printed) ---------- */}
      <aside className="w-full shrink-0 space-y-5 lg:w-72 print:hidden">
        <Link to="/reports" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="mr-1 h-4 w-4" aria-hidden /> Reports
        </Link>
        <div className="space-y-3">
          <div>
            <Label htmlFor="r-title" className="text-xs">Title</Label>
            <Input id="r-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="r-date" className="text-xs">Report date</Label>
            <Input id="r-date" type="date" value={reportDate} onChange={(e) => setReportDate(e.target.value || todayIso())} />
          </div>
          <div>
            <Label htmlFor="r-by" className="text-xs">Prepared by</Label>
            <Input id="r-by" value={preparedBy} onChange={(e) => setPreparedBy(e.target.value)} />
          </div>
        </div>
        <div className="space-y-2">
          <div className="text-xs font-medium text-muted-foreground">Sections</div>
          {SECTIONS.map((s) => check(`r-s-${s.key}`, s.title, include[s.key], (v) => setInclude({ ...include, [s.key]: v })))}
        </div>
        <div className="space-y-2">
          <div className="text-xs font-medium text-muted-foreground">Details</div>
          {check("r-alloc", "Allocation by investment type", showAllocation, setShowAllocation)}
          {check("r-fund", "Contributions, distributions and unfunded commitment", showFundDetails, setShowFundDetails)}
          {check("r-isin", "ISIN codes", showIsin, setShowIsin)}
          {check("r-src", "Source of each figure", showSource, setShowSource)}
        </div>
        <div>
          <Label htmlFor="r-note" className="text-xs">Note to the client (optional)</Label>
          <Textarea id="r-note" dir="auto" rows={4} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <Button className="w-full" onClick={() => window.print()} disabled={report.holdings === 0}>
          <Printer className="mr-2 h-4 w-4" aria-hidden /> Print or save as PDF
        </Button>
        <p className="text-xs text-muted-foreground">In the print window, choose "Save as PDF" as the printer to get a file.</p>
      </aside>

      {/* ---------- the report ---------- */}
      <article className="mx-auto w-full max-w-[210mm] rounded-lg border bg-white p-10 text-[13px] leading-relaxed text-neutral-900 shadow-sm print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none">
        <header className="border-b border-neutral-300 pb-4">
          <div className="text-xs uppercase tracking-wider text-neutral-500">{title}</div>
          <h1 className="mt-1 text-2xl font-semibold" dir="auto">{client.data.display_name}</h1>
          <div className="mt-1 text-neutral-600">
            {longDate(reportDate)}{preparedBy ? ` · Prepared by ${preparedBy}` : ""}
          </div>
        </header>

        {report.holdings === 0 ? (
          <p className="mt-6 text-neutral-500">No approved holdings in the selected sections.</p>
        ) : (
          <>
            <section className="mt-6">
              <div className="text-xs uppercase tracking-wider text-neutral-500">Total portfolio</div>
              <div className="mt-1 text-xl font-semibold tabular-nums">{formatTotals(report.totals)}</div>
              {multiCurrency && <div className="text-xs text-neutral-500">Shown per currency; amounts are not converted.</div>}
            </section>

            {note.trim() && (
              <section className="mt-5 whitespace-pre-wrap rounded border border-neutral-200 bg-neutral-50 p-3" dir="auto">{note}</section>
            )}

            {showAllocation && (
              <section className="mt-6 break-inside-avoid">
                <h2 className="text-sm font-semibold">Allocation by investment type</h2>
                <table className="mt-2 w-full border-collapse">
                  <tbody>
                    {report.allocation.map((g) => (
                      <tr key={g.key} className="border-b border-neutral-200">
                        <td className="py-1.5">{g.label}</td>
                        <td className="py-1.5 text-right tabular-nums">{formatTotals(g.totals)}</td>
                        <td className="w-24 py-1.5 text-right tabular-nums text-neutral-600">
                          {g.share !== null ? `${(g.share * 100).toFixed(1)}%` : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}

            {report.sections.map((s) => {
              const fundCols = showFundDetails && s.key === "alternatives" &&
                s.items.some((p) => p.contributions_cumulative !== null || p.distributions_cumulative !== null || p.unfunded_commitment !== null);
              return (
                <section key={s.key} className="mt-8">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-neutral-300 pb-1">
                    <h2 className="text-sm font-semibold">{s.title}</h2>
                    <span className="tabular-nums">{formatTotals(s.totals)}</span>
                  </div>
                  <p className="mt-1 text-xs text-neutral-500">
                    {s.subtitle}.{" "}
                    {s.oldest && (s.oldest === s.newest ? `Valued as of ${longDate(s.oldest)}.` : `Valuation dates from ${longDate(s.oldest)} to ${longDate(s.newest!)}.`)}
                  </p>
                  <table className="mt-2 w-full border-collapse">
                    <thead>
                      <tr className="border-b border-neutral-300 text-left text-xs text-neutral-500">
                        <th className="py-1.5 font-medium">Holding</th>
                        <th className="py-1.5 font-medium">As of</th>
                        {fundCols && <th className="py-1.5 text-right font-medium">Paid in</th>}
                        {fundCols && <th className="py-1.5 text-right font-medium">Distributed</th>}
                        {fundCols && <th className="py-1.5 text-right font-medium">Unfunded</th>}
                        <th className="py-1.5 text-right font-medium">Value</th>
                      </tr>
                    </thead>
                    {s.groups.map((g) => (
                      <tbody key={g.key} className="break-inside-avoid">
                        {s.groups.length > 1 && (
                          <tr className="border-b border-neutral-200 bg-neutral-50">
                            <td colSpan={fundCols ? 5 : 2} className="py-1 pl-1 text-xs font-semibold text-neutral-700">{g.label}</td>
                            <td className="whitespace-nowrap py-1 pr-1 text-right text-xs font-semibold tabular-nums text-neutral-700">{formatTotals(g.totals)}</td>
                          </tr>
                        )}
                        {g.items.map((p) => (
                          <tr key={p.id} className="break-inside-avoid border-b border-neutral-200 align-top">
                            <td className={`py-1.5 pr-2 ${s.groups.length > 1 ? "pl-3" : ""}`}>
                              <div dir="auto">{p.fund_name ?? "—"}</div>
                              {(showIsin && p.isin) || showSource ? (
                                <div className="text-xs text-neutral-500">
                                  {[showIsin ? p.isin : null, showSource ? (p.source === "sanapir" ? "Bank feed" : "Fund statement") : null].filter(Boolean).join(" · ")}
                                </div>
                              ) : null}
                            </td>
                            <td className="whitespace-nowrap py-1.5 pr-2">
                              {p.as_of_date ?? "—"}
                              {p.lag_days !== null && p.lag_days > 7 && <div className="text-xs text-neutral-500">{p.lag_days} days ago</div>}
                            </td>
                            {fundCols && <td className="py-1.5 text-right tabular-nums">{fmt(p.contributions_cumulative)}</td>}
                            {fundCols && <td className="py-1.5 text-right tabular-nums">{fmt(p.distributions_cumulative)}</td>}
                            {fundCols && <td className="py-1.5 text-right tabular-nums">{fmt(p.unfunded_commitment)}</td>}
                            <td className="whitespace-nowrap py-1.5 text-right tabular-nums">{fmt(p.nav)} {p.currency ?? ""}</td>
                          </tr>
                        ))}
                      </tbody>
                    ))}
                  </table>
                </section>
              );
            })}

            <footer className="mt-10 border-t border-neutral-300 pt-3 text-[11px] leading-snug text-neutral-500">
              <p>
                Approved figures only. Each holding is shown at its own valuation date: bank and custody holdings update daily,
                while funds and statements outside the bank and structured notes are valued less often, so their figures can be weeks or months old.
                {multiCurrency ? " Amounts in different currencies are shown separately and not converted." : ""}
                {hidden > 0 ? " Holdings that appear both in the bank feed and in a fund statement are counted once, using the fund statement." : ""}
              </p>
              <p className="mt-1">Generated {new Date().toLocaleString("en-GB")}.</p>
            </footer>
          </>
        )}
      </article>
    </div>
  );
}
