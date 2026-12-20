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
};

export type SectionKey = "bank" | "alternatives" | "notes";

export const SECTIONS: { key: SectionKey; title: string; subtitle: string }[] = [
  { key: "bank", title: "Bank and custody, updated daily", subtitle: "Holdings reported by the bank feed" },
  { key: "alternatives", title: "Funds and statements outside the bank, valued periodically", subtitle: "Holdings reported by fund administrators and other statements, including private equity, venture, real estate and private credit, at their latest reported valuation" },
  { key: "notes", title: "Structured notes", subtitle: "At the latest available valuation" },
];

export function sectionOf(p: Pick<ReportPosition, "asset_class" | "source">): SectionKey {
  if (p.asset_class === "structured_note") return "notes";
  if (p.asset_class === "fund_closed" || p.source !== "sanapir") return "alternatives";
  return "bank";
}

export type ReportSection = {
  key: SectionKey;
  title: string;
  subtitle: string;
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
