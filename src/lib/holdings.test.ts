import { describe, expect, it } from "vitest";

import { formatTotals, groupHoldings, type HoldingLike } from "./holdings";

const h = (id: string, cls: HoldingLike["asset_class"], nav: number | null, currency = "USD"): HoldingLike => ({
  id, fund_name: id, isin: null, currency, nav, as_of_date: "2026-12-01", asset_class: cls,
});

describe("groupHoldings", () => {
  it("groups by investment type in a fixed order and drops empty groups", () => {
    const { groups } = groupHoldings([h("pe", "fund_closed", 500), h("b1", "bond", 100), h("b2", "bond", 300), h("c", "cash", 50)]);
    expect(groups.map((g) => g.key)).toEqual(["cash", "bond", "fund_closed"]);
    expect(groups[1]?.items.map((i) => i.id)).toEqual(["b2", "b1"]);
    expect(groups[1]?.totals).toEqual({ USD: 400 });
  });

  it("gives shares only when everything is in one currency", () => {
    expect(groupHoldings([h("a", "bond", 25), h("b", "cash", 75)]).groups[0]?.share).toBe(0.75);
    expect(groupHoldings([h("a", "bond", 25, "EUR"), h("b", "cash", 75)]).groups[0]?.share).toBeNull();
  });

  it("puts holdings without a type under 'Type not set' and ignores missing values in totals", () => {
    const { groups, totals } = groupHoldings([h("x", null, null), h("y", "unknown", 10)]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.label).toBe("Type not set");
    expect(totals).toEqual({ USD: 10 });
  });

  it("formats totals per currency", () => {
    expect(formatTotals({ USD: 1500.4, ILS: 200 })).toBe("1,500 USD · 200 ILS");
  });
});
