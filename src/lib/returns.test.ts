import { describe, expect, it } from "vitest";

import { fundReturn, previousValuations, sumReturns, valueChange } from "./returns";

describe("fundReturn", () => {
  it("computes gain, return on invested capital and multiples", () => {
    const r = fundReturn({ nav: 900, contributions_cumulative: 1000, distributions_cumulative: 300 });
    expect(r).toMatchObject({ paidIn: 1000, distributed: 300, value: 900, totalValue: 1200, gain: 200 });
    expect(r!.roic).toBeCloseTo(0.2);
    expect(r!.multiple).toBeCloseTo(1.2);
    expect(r!.cashBack).toBeCloseTo(0.3);
  });

  it("returns nothing when the amount paid in is unknown", () => {
    expect(fundReturn({ nav: 900, contributions_cumulative: null, distributions_cumulative: 300 })).toBeNull();
    expect(fundReturn({ nav: null, contributions_cumulative: 1000, distributions_cumulative: 0 })).toBeNull();
  });

  it("treats missing distributions as none received", () => {
    expect(fundReturn({ nav: 800, contributions_cumulative: 1000, distributions_cumulative: null })!.gain).toBe(-200);
  });
});

describe("sumReturns", () => {
  it("sums per currency and recomputes the combined return", () => {
    const a = fundReturn({ nav: 900, contributions_cumulative: 1000, distributions_cumulative: 300 })!;
    const b = fundReturn({ nav: 500, contributions_cumulative: 500, distributions_cumulative: 0 })!;
    const t = sumReturns([{ currency: "USD", r: a }, { currency: "USD", r: b }]);
    expect(t["USD"]).toMatchObject({ paidIn: 1500, gain: 200, count: 2 });
    expect(t["USD"]!.roic).toBeCloseTo(200 / 1500);
  });
});

describe("valueChange and previousValuations", () => {
  it("compares with the latest earlier valuation of the same holding and source", () => {
    const current = [{ id: "c", isin: "US0378331005", fund_name: "X", source: "apex", as_of_date: "2026-12-31", nav: 110, currency: "USD" }];
    const history = [
      { id: "c", isin: "US0378331005", fund_name: "X", source: "apex", as_of_date: "2026-12-31", nav: 110, currency: "USD" },
      { id: "p1", isin: "US0378331005", fund_name: "X", source: "apex", as_of_date: "2026-09-30", nav: 100, currency: "USD" },
      { id: "p0", isin: "US0378331005", fund_name: "X", source: "apex", as_of_date: "2026-06-30", nav: 90, currency: "USD" },
      { id: "other", isin: "US0378331005", fund_name: "X", source: "sanapir", as_of_date: "2026-11-30", nav: 50, currency: "USD" },
    ];
    const prev = previousValuations(current, history).get("c")!;
    expect(prev.as_of_date).toBe("2026-09-30");
    expect(valueChange(current[0]!, prev)!.pct).toBeCloseTo(0.1);
  });

  it("doesn't compare different currencies", () => {
    expect(valueChange({ nav: 110, currency: "EUR" }, { nav: 100, currency: "USD", as_of_date: null })).toBeNull();
  });
});
