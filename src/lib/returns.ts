// Earnings and return on invested capital for the client report.
// Return on invested capital = (current value + cash received back - amount paid in) / amount paid in.
// It is a simple, not annualised, measure: we don't have the dates of each payment, so no IRR.
import type { Totals } from "./holdings";

export type FundReturn = {
  paidIn: number;
  distributed: number;
  value: number;
  /** value + distributed: everything the investment has produced so far */
  totalValue: number;
  /** totalValue - paidIn */
  gain: number;
  /** gain / paidIn, e.g. 0.25 = +25% */
  roic: number;
  /** totalValue / paidIn (TVPI) */
  multiple: number;
  /** distributed / paidIn (DPI) */
  cashBack: number;
};

export function fundReturn(p: {
  nav: number | null;
  contributions_cumulative: number | null;
  distributions_cumulative: number | null;
}): FundReturn | null {
  const paidIn = p.contributions_cumulative;
  if (paidIn === null || paidIn <= 0 || p.nav === null) return null;
  const distributed = p.distributions_cumulative ?? 0;
  const totalValue = p.nav + distributed;
  const gain = totalValue - paidIn;
  return {
    paidIn, distributed, value: p.nav, totalValue, gain,
    roic: gain / paidIn, multiple: totalValue / paidIn, cashBack: distributed / paidIn,
  };
}

export type ReturnTotals = Record<string, { paidIn: number; distributed: number; value: number; gain: number; roic: number; multiple: number; count: number }>;

/** Sums fund returns per currency (never across currencies). */
export function sumReturns(items: { currency: string | null; r: FundReturn }[]): ReturnTotals {
  const out: ReturnTotals = {};
  for (const { currency, r } of items) {
    const k = currency ?? "?";
    const t = (out[k] ??= { paidIn: 0, distributed: 0, value: 0, gain: 0, roic: 0, multiple: 0, count: 0 });
    t.paidIn += r.paidIn;
    t.distributed += r.distributed;
    t.value += r.value;
    t.gain += r.gain;
    t.count++;
  }
  for (const t of Object.values(out)) {
    t.roic = t.paidIn ? t.gain / t.paidIn : 0;
    t.multiple = t.paidIn ? (t.value + t.distributed) / t.paidIn : 0;
  }
  return out;
}

export type ValueChange = {
  previous: number;
  previousDate: string | null;
  /** Change in value, minus money added and plus money paid out in between (when both are known). */
  change: number;
  pct: number;
  /** Money added (+) or taken out (−) in between; null when it can't be told from the figures. */
  netFlow: number | null;
};

type Flows = { contributions_cumulative?: number | null; distributions_cumulative?: number | null };

/**
 * Change since the previous approved valuation of the same holding (same currency only).
 * When both valuations state the amount invested, new money is taken out of the change, and money
 * paid back is added to it, so a top-up doesn't look like growth.
 */
export function valueChange(
  current: { nav: number | null; currency: string | null } & Flows,
  previous: ({ nav: number | null; currency: string | null; as_of_date: string | null } & Flows) | null,
): ValueChange | null {
  if (!previous || current.nav === null || previous.nav === null || previous.nav === 0) return null;
  if (current.currency && previous.currency && current.currency !== previous.currency) return null;
  const inNow = current.contributions_cumulative ?? null;
  const inBefore = previous.contributions_cumulative ?? null;
  let netFlow: number | null = null;
  let change = current.nav - previous.nav;
  if (inNow !== null && inBefore !== null) {
    const paidOut = (current.distributions_cumulative ?? 0) - (previous.distributions_cumulative ?? 0);
    netFlow = (inNow - inBefore) - paidOut;
    change = change - (inNow - inBefore) + paidOut;
  }
  // Measured against what was there before plus any new money, so a big top-up doesn't inflate the %.
  const base = previous.nav + Math.max(0, netFlow ?? 0);
  return { previous: previous.nav, previousDate: previous.as_of_date, change, pct: base > 0 ? change / base : 0, netFlow };
}

/** Key that identifies the same holding across files (matches the current_positions view). */
export function holdingKey(
  p: { isin: string | null; fund_name: string | null; source: string | null },
  links?: Map<string, string>,
): string {
  const raw = p.isin ?? `name:${(p.fund_name ?? "").toLowerCase()}`;
  return `${p.source ?? ""}|${links?.get(raw) ?? raw}`;
}

/** For each current holding, the latest earlier approved valuation of the same holding from the same source. */
export function previousValuations<T extends { id: string; isin: string | null; fund_name: string | null; source: string | null; as_of_date: string | null }>(
  current: T[],
  approvedHistory: ({ id: string; isin: string | null; fund_name: string | null; source: string | null; as_of_date: string | null; nav: number | null; currency: string | null } & Flows)[],
  /** "Same holding" links (raw key → linked key), so a renamed holding still finds its previous value. */
  links?: Map<string, string>,
): Map<string, { nav: number | null; currency: string | null; as_of_date: string | null } & Flows> {
  const out = new Map<string, { nav: number | null; currency: string | null; as_of_date: string | null } & Flows>();
  for (const c of current) {
    if (!c.as_of_date) continue;
    const key = holdingKey(c, links);
    let best: (typeof approvedHistory)[number] | null = null;
    for (const h of approvedHistory) {
      if (h.id === c.id || !h.as_of_date || h.as_of_date >= c.as_of_date || holdingKey(h, links) !== key) continue;
      if (!best || (best.as_of_date ?? "") < h.as_of_date) best = h;
    }
    if (best) {
      out.set(c.id, {
        nav: best.nav, currency: best.currency, as_of_date: best.as_of_date,
        contributions_cumulative: best.contributions_cumulative ?? null,
        distributions_cumulative: best.distributions_cumulative ?? null,
      });
    }
  }
  return out;
}

export function totalsOf(t: ReturnTotals, field: "paidIn" | "distributed" | "value" | "gain"): Totals {
  return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v[field]]));
}
