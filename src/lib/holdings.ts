// Groups a client's holdings by investment type, with totals per currency (no FX conversion).
import type { AssetClass } from "./extraction";

export type HoldingLike = {
  id: string;
  fund_name: string | null;
  isin: string | null;
  currency: string | null;
  nav: number | null;
  as_of_date: string | null;
  asset_class: AssetClass | null;
};

export const GROUPS: { key: AssetClass; label: string; description: string }[] = [
  { key: "cash", label: "Cash and deposits", description: "Current accounts, deposits, money market" },
  { key: "bond", label: "Bonds", description: "Government and corporate bonds" },
  { key: "fund_open", label: "Listed funds and equities", description: "Mutual funds, ETFs, shares" },
  { key: "structured_note", label: "Structured notes", description: "Barrier, autocallable and linked notes" },
  { key: "fund_closed", label: "Closed and alternative funds", description: "Private equity, venture, real estate, private credit" },
  { key: "unknown", label: "Type not set", description: "Classify these in the Review queue" },
];

export type Totals = Record<string, number>; // currency -> sum

export type Group<T extends HoldingLike> = {
  key: AssetClass;
  label: string;
  description: string;
  items: T[];
  totals: Totals;
  /** Share of the client's total, only when everything is in one currency. */
  share: number | null;
};

function addTo(totals: Totals, h: HoldingLike) {
  if (h.nav === null) return;
  const ccy = h.currency ?? "?";
  totals[ccy] = (totals[ccy] ?? 0) + h.nav;
}

export function groupHoldings<T extends HoldingLike>(holdings: T[]): { groups: Group<T>[]; totals: Totals } {
  const totals: Totals = {};
  for (const h of holdings) addTo(totals, h);
  const currencies = Object.keys(totals);
  const single = currencies.length === 1 ? currencies[0] : null;
  const groups = GROUPS.map((g) => {
    const items = holdings
      .filter((h) => (h.asset_class ?? "unknown") === g.key)
      .sort((a, b) => (b.nav ?? 0) - (a.nav ?? 0));
    const t: Totals = {};
    for (const h of items) addTo(t, h);
    const share = single && totals[single] ? (t[single] ?? 0) / totals[single] : null;
    return { ...g, items, totals: t, share };
  }).filter((g) => g.items.length > 0);
  return { groups, totals };
}

/** "1,500 USD · 200 ILS". Pass a locale (e.g. "he-IL") for the reader's number format. */
export function formatTotals(t: Totals, locale = "en-US", noCurrency = "(no currency)"): string {
  const parts = Object.entries(t)
    .sort((a, b) => b[1] - a[1])
    .map(([ccy, v]) => `${v.toLocaleString(locale, { maximumFractionDigits: 0 })} ${ccy === "?" ? noCurrency : ccy}`);
  return parts.length ? parts.join(" · ") : "—";
}
