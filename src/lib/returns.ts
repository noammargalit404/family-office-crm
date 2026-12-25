// Earnings and return on invested capital for the client report.
// Return on invested capital = (current value + cash received back - amount paid in) / amount paid in.
// It is a simple, not annualised, measure: we don't have the dates of each payment, so no IRR.
import { resolveAccounts } from "./client-match";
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
/** Where a return came from: the amount invested, or the gain / return printed on the statement. */
export type ReturnBasis = "invested" | "stated";

/**
 * Return for one holding: from the amount invested when known, else from the gain or return % the
 * statement prints. A printed gain gives cost = value - gain; a printed return r gives cost = value / (1 + r).
 */
export function holdingReturn(p: {
  nav: number | null;
  contributions_cumulative: number | null;
  distributions_cumulative: number | null;
  stated_gain?: number | null;
  stated_return?: number | null;
}): { ret: FundReturn; basis: ReturnBasis } | null {
  const fromInvested = fundReturn(p);
  if (fromInvested) return { ret: fromInvested, basis: "invested" };
  if (p.nav === null) return null;
  let cost: number | null = null;
  if (p.stated_gain !== null && p.stated_gain !== undefined) cost = p.nav - p.stated_gain;
  else if (p.stated_return !== null && p.stated_return !== undefined && 1 + p.stated_return > 0) cost = p.nav / (1 + p.stated_return);
  if (cost === null || cost <= 0) return null;
  const ret = fundReturn({ nav: p.nav, contributions_cumulative: cost, distributions_cumulative: 0 });
  return ret ? { ret, basis: "stated" } : null;
}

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
  /** Neither units nor amounts invested are known on both statements, so the change may include purchases, sales or deposits. */
  flowsUnknown?: boolean;
};

type Flows = { contributions_cumulative?: number | null; distributions_cumulative?: number | null; quantity?: number | null };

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
  // Best: units on both statements. The gain is on the units held last time, valued at today's value per unit,
  // so buying or selling units is not counted, and a price in another currency doesn't matter.
  const qNow = current.quantity ?? null;
  const qBefore = previous.quantity ?? null;
  if (qNow !== null && qBefore !== null && qNow > 0 && qBefore > 0) {
    const oldUnitsNow = current.nav * (qBefore / qNow);
    const gain = oldUnitsNow - previous.nav;
    return { previous: previous.nav, previousDate: previous.as_of_date, change: gain, pct: gain / previous.nav, netFlow: current.nav - oldUnitsNow };
  }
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
  return {
    previous: previous.nav, previousDate: previous.as_of_date, change, pct: base > 0 ? change / base : 0, netFlow,
    ...(netFlow === null ? { flowsUnknown: true } : {}),
  };
}

/** Key that identifies the same holding across files (matches the current_positions view). */
export function holdingKey(
  p: { isin: string | null; fund_name: string | null; source: string | null },
  links?: Map<string, string>,
): string {
  const raw = p.isin ?? `name:${(p.fund_name ?? "").toLowerCase()}`;
  return `${p.source ?? ""}|${links?.get(raw) ?? raw}`;
}

/**
 * For each current holding, the latest earlier approved valuation of the same holding from the same source and
 * the same account (two accounts holding the same security are never compared with each other).
 */
export function previousValuations<T extends { id: string; isin: string | null; fund_name: string | null; source: string | null; as_of_date: string | null; admin_id?: string | null }>(
  current: T[],
  approvedHistory: ({ id: string; isin: string | null; fund_name: string | null; source: string | null; as_of_date: string | null; nav: number | null; currency: string | null; created_at?: string | null; admin_id?: string | null; raw_file_id?: string | null } & Flows)[],
  /** "Same holding" links (raw key → linked key), so a renamed holding still finds its previous value. */
  links?: Map<string, string>,
): Map<string, { nav: number | null; currency: string | null; as_of_date: string | null } & Flows> {
  const out = new Map<string, { nav: number | null; currency: string | null; as_of_date: string | null } & Flows>();
  // A statement is "before" another when it is dated earlier, or has the same date and arrived earlier
  // (an updated statement for the same day).
  const order = (h: { as_of_date: string | null; created_at?: string | null }) => `${h.as_of_date ?? ""}|${h.created_at ?? ""}`;
  const created = new Map(approvedHistory.map((h) => [h.id, h.created_at ?? null]));
  const known = new Set(approvedHistory.map((h) => h.id));
  const all = [...approvedHistory, ...current.filter((c) => !known.has(c.id))];
  const accounts = resolveAccounts(all, (r) => holdingKey(r, links));
  // A file read (and approved) twice is one statement: never compare it with itself.
  const fileOf = new Map(approvedHistory.map((h) => [h.id, h.raw_file_id ?? null]));
  for (const c of current) {
    if (!c.as_of_date) continue;
    const file = fileOf.get(c.id) ?? null;
    const key = holdingKey(c, links);
    const mine = order({ as_of_date: c.as_of_date, created_at: created.get(c.id) ?? null });
    let best: (typeof approvedHistory)[number] | null = null;
    for (const h of approvedHistory) {
      if (file !== null && h.raw_file_id === file) continue;
      if (h.id === c.id || !h.as_of_date || holdingKey(h, links) !== key || accounts.get(h.id) !== accounts.get(c.id)) continue;
      const theirs = order(h);
      const before = h.as_of_date < c.as_of_date || (h.as_of_date === c.as_of_date && !!h.created_at && !!created.get(c.id) && theirs < mine);
      if (!before) continue;
      if (!best || order(best) < theirs) best = h;
    }
    if (best) {
      out.set(c.id, {
        nav: best.nav, currency: best.currency, as_of_date: best.as_of_date,
        contributions_cumulative: best.contributions_cumulative ?? null,
        distributions_cumulative: best.distributions_cumulative ?? null,
        quantity: best.quantity ?? null,
      });
    }
  }
  return out;
}

export function totalsOf(t: ReturnTotals, field: "paidIn" | "distributed" | "value" | "gain"): Totals {
  return Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v[field]]));
}
