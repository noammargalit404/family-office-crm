// Allocation of a client's holdings by investment type.
// Currencies are never converted, so there is one allocation per currency.
import type { AssetClass } from "./extraction";
import { GROUPS } from "./holdings";

export type Slice = { key: AssetClass; value: number; share: number; count: number };
export type Allocation = { currency: string; total: number; count: number; slices: Slice[] };

/** Colours per investment type; also used in print, so fixed values rather than theme variables. */
export const CLASS_COLORS: Record<AssetClass, string> = {
  cash: "#94a3b8",
  bond: "#0284c7",
  fund_open: "#059669",
  structured_note: "#d97706",
  fund_closed: "#7c3aed",
  unknown: "#d4d4d4",
};

type Holding = { nav: number | null; currency: string | null; asset_class: AssetClass | null };

/**
 * One allocation per currency, biggest currency first. Slices follow the fixed type order
 * (cash, bonds, listed funds, structured notes, closed funds, not set) and skip empty types.
 * Holdings without a value are ignored; zero and negative totals give no shares.
 */
export function allocate(holdings: Holding[]): Allocation[] {
  const byCcy = new Map<string, Map<AssetClass, { value: number; count: number }>>();
  for (const h of holdings) {
    if (h.nav === null) continue;
    const ccy = h.currency ?? "?";
    const key = h.asset_class ?? "unknown";
    const m = byCcy.get(ccy) ?? new Map<AssetClass, { value: number; count: number }>();
    const cur = m.get(key) ?? { value: 0, count: 0 };
    cur.value += h.nav;
    cur.count += 1;
    m.set(key, cur);
    byCcy.set(ccy, m);
  }
  const out: Allocation[] = [];
  for (const [currency, m] of byCcy) {
    let total = 0;
    let count = 0;
    for (const v of m.values()) { total += v.value; count += v.count; }
    const slices: Slice[] = [];
    for (const g of GROUPS) {
      const v = m.get(g.key);
      if (!v) continue;
      slices.push({ key: g.key, value: v.value, count: v.count, share: total > 0 ? v.value / total : 0 });
    }
    out.push({ currency, total, count, slices });
  }
  return out.sort((a, b) => b.total - a.total);
}

/** Group rows by client id, for the clients list. */
export function allocateByClient<T extends Holding & { entity_id: string | null }>(rows: T[]): Map<string, Allocation[]> {
  const groups = new Map<string, T[]>();
  for (const r of rows) {
    if (!r.entity_id) continue;
    const list = groups.get(r.entity_id) ?? [];
    list.push(r);
    groups.set(r.entity_id, list);
  }
  return new Map([...groups].map(([id, list]) => [id, allocate(list)]));
}
