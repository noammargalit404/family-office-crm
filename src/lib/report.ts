// Builds a client report from approved positions: three sections that keep daily bank-fed
// figures apart from closed/alternative funds and structured notes, each holding with its own
// valuation date. Totals are per currency; nothing is converted.
import type { AssetClass } from "./extraction";
import { groupHoldings, type Totals } from "./holdings";

export type ReportPosition = {
  id: string;
  fund_name: string | null;
  isin: string | null;
  currency: string | null;
  nav: number | null;
  as_of_date: string | null;
  asset_class: AssetClass;
  source: string;
  lag_days: number | null;
  contributions_cumulative: number | null;
  distributions_cumulative: number | null;
  unfunded_commitment: number | null;
  /** Account: key for grouping ("" when unknown) and number as printed. */
  account_key?: string;
  admin_id?: string | null;
  /** As printed on the statement (optional: older callers don't pass them). */
  quantity?: number | null;
  stated_gain?: number | null;
  stated_return?: number | null;
};

export type SectionKey = "bank" | "alternatives" | "notes";

// Titles and descriptions are translated: rep.section.<key> and rep.section.<key>Desc.
export const SECTIONS: { key: SectionKey }[] = [{ key: "bank" }, { key: "alternatives" }, { key: "notes" }];

export function sectionOf(p: Pick<ReportPosition, "asset_class" | "source">): SectionKey {
  if (p.asset_class === "structured_note") return "notes";
  if (p.asset_class === "fund_closed" || p.source !== "sanapir") return "alternatives";
  return "bank";
}

export type ReportSection = {
  key: SectionKey;
  items: ReportPosition[];
  /** The section's holdings grouped by investment type (cash, bonds, listed funds…). */
  groups: ReturnType<typeof groupHoldings<ReportPosition>>["groups"];
  totals: Totals;
  oldest: string | null;
  newest: string | null;
};

export type Report = {
  sections: ReportSection[];
  totals: Totals;
  allocation: ReturnType<typeof groupHoldings<ReportPosition>>["groups"];
  holdings: number;
};

function sum(items: ReportPosition[]): Totals {
  const t: Totals = {};
  for (const p of items) if (p.nav !== null) t[p.currency ?? "?"] = (t[p.currency ?? "?"] ?? 0) + p.nav;
  return t;
}

export function buildReport(positions: ReportPosition[], include: Record<SectionKey, boolean>): Report {
  const used = positions.filter((p) => include[sectionOf(p)]);
  const sections = SECTIONS.filter((s) => include[s.key])
    .map((s) => {
      const items = used.filter((p) => sectionOf(p) === s.key).sort((a, b) => (b.nav ?? 0) - (a.nav ?? 0));
      const dates = items.map((p) => p.as_of_date).filter((d): d is string => !!d).sort();
      return { ...s, items, groups: groupHoldings(items).groups, totals: sum(items), oldest: dates[0] ?? null, newest: dates.at(-1) ?? null };
    })
    .filter((s) => s.items.length > 0);
  return { sections, totals: sum(used), allocation: groupHoldings(used).groups, holdings: used.length };
}

export type AccountReport = { key: string; /** As printed; null when no account number is known. */ label: string | null; report: Report };

/** The same report split by account, biggest first; holdings without an account number come last. */
export function splitByAccount(positions: ReportPosition[], include: Record<SectionKey, boolean>): AccountReport[] {
  const groups = new Map<string, ReportPosition[]>();
  for (const p of positions) {
    const k = p.account_key ?? "";
    groups.set(k, [...(groups.get(k) ?? []), p]);
  }
  const size = (r: Report) => Math.max(0, ...Object.values(r.totals));
  return [...groups]
    .map(([key, items]) => ({ key, label: key ? (items.find((p) => p.admin_id)?.admin_id?.trim() ?? key) : null, report: buildReport(items, include) }))
    .filter((a) => a.report.holdings > 0)
    .sort((a, b) => Number(a.key === "") - Number(b.key === "") || size(b.report) - size(a.report));
}
