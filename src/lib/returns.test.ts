import { describe, expect, it } from "vitest";

import { fundReturn, holdingReturn, previousValuations, sumReturns, valueChange } from "./returns";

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

describe("valueChange with money added or paid out", () => {
  const before = { nav: 1_000_000, currency: "USD", as_of_date: "2026-09-30", contributions_cumulative: 1_000_000, distributions_cumulative: 0 };

  it("a top-up is not counted as growth", () => {
    const c = valueChange({ nav: 1_260_000, currency: "USD", contributions_cumulative: 1_200_000, distributions_cumulative: 0 }, before)!;
    expect(c.netFlow).toBe(200_000);
    expect(c.change).toBe(60_000);
    expect(c.pct).toBeCloseTo(0.05); // 60k on 1.2M
  });

  it("a pure top-up with no market move shows zero", () => {
    const c = valueChange({ nav: 1_200_000, currency: "USD", contributions_cumulative: 1_200_000, distributions_cumulative: 0 }, before)!;
    expect(c.change).toBe(0);
    expect(c.pct).toBe(0);
  });

  it("money paid out is added back, so a distribution is not a loss", () => {
    const c = valueChange({ nav: 900_000, currency: "USD", contributions_cumulative: 1_000_000, distributions_cumulative: 150_000 }, before)!;
    expect(c.netFlow).toBe(-150_000);
    expect(c.change).toBe(50_000);
    expect(c.pct).toBeCloseTo(0.05);
  });

  it("without the amount invested on both dates, it stays the plain change", () => {
    const c = valueChange({ nav: 1_200_000, currency: "USD", contributions_cumulative: null }, before)!;
    expect(c.netFlow).toBeNull();
    expect(c.change).toBe(200_000);
  });
});

describe("previousValuations with a same-holding link", () => {
  it("finds the previous value under the old name", () => {
    const cur = [{ id: "n", isin: null, fund_name: "Northbridge Fund III, L.P.", source: "apex", as_of_date: "2026-12-31" }];
    const hist = [{ id: "o", isin: null, fund_name: "Northbridge Fund III", source: "apex", as_of_date: "2026-09-30", nav: 100, currency: "USD" }];
    expect(previousValuations(cur, hist).get("n")).toBeUndefined();
    const links = new Map([["name:northbridge fund iii, l.p.", "name:northbridge fund iii"]]);
    expect(previousValuations(cur, hist, links).get("n")?.nav).toBe(100);
  });
});

describe("valueChange with units", () => {
  it("gain is on the units held last time; buying more units is not profit", () => {
    // 100 units worth 10,000, then 150 units worth 16,500 (price 100 -> 110)
    const c = valueChange({ nav: 16_500, currency: "ILS", quantity: 150 }, { nav: 10_000, currency: "ILS", as_of_date: "2026-12-20", quantity: 100 })!;
    expect(c.change).toBeCloseTo(1_000);
    expect(c.pct).toBeCloseTo(0.1);
    expect(c.netFlow).toBeCloseTo(5_500);
  });
  it("same units: the plain change", () => {
    const c = valueChange({ nav: 9_000, currency: "ILS", quantity: 100 }, { nav: 10_000, currency: "ILS", as_of_date: null, quantity: 100 })!;
    expect(c.change).toBeCloseTo(-1_000);
    expect(c.netFlow).toBeCloseTo(0);
  });
});

describe("holdingReturn", () => {
  it("prefers the amount invested", () => {
    const r = holdingReturn({ nav: 120, contributions_cumulative: 100, distributions_cumulative: 0, stated_gain: 50 })!;
    expect(r.basis).toBe("invested");
    expect(r.ret.gain).toBe(20);
  });
  it("uses a printed gain", () => {
    const r = holdingReturn({ nav: 165_600, contributions_cumulative: null, distributions_cumulative: null, stated_gain: 32_000 })!;
    expect(r.basis).toBe("stated");
    expect(r.ret.paidIn).toBe(133_600);
    expect(r.ret.gain).toBe(32_000);
  });
  it("uses a printed return %", () => {
    const r = holdingReturn({ nav: 124.1, contributions_cumulative: null, distributions_cumulative: null, stated_return: 0.241 })!;
    expect(r.ret.paidIn).toBeCloseTo(100);
    expect(r.ret.roic).toBeCloseTo(0.241);
  });
  it("nothing printed, nothing invested: no return", () => {
    expect(holdingReturn({ nav: 100, contributions_cumulative: null, distributions_cumulative: null })).toBeNull();
  });
});

describe("previousValuations for an updated statement on the same day", () => {
  const cur = [{ id: "new", isin: null, fund_name: "בנק מזרחי טפחות בע\"מ", source: "fund_report", as_of_date: "2026-12-23" }];
  const hist = [
    { id: "old", isin: null, fund_name: "בנק מזרחי טפחות בע\"מ", source: "fund_report", as_of_date: "2026-12-23", nav: 139_500, currency: "ILS", created_at: "2026-12-23T21:12:00Z" },
    { id: "new", isin: null, fund_name: "בנק מזרחי טפחות בע\"מ", source: "fund_report", as_of_date: "2026-12-23", nav: 158_000, currency: "ILS", created_at: "2026-12-23T21:46:00Z", quantity: 1000 },
  ];
  it("uses the earlier statement of the same day", () => {
    expect(previousValuations(cur, hist).get("new")?.nav).toBe(139_500);
  });
  it("never uses a statement that arrived later", () => {
    const cur2 = [{ ...cur[0]!, id: "old" }];
    expect(previousValuations(cur2, hist).get("old")).toBeUndefined();
  });
  it("marks a change where units are known on one statement only", () => {
    const c = valueChange({ nav: 158_000, currency: "ILS", quantity: 1000 }, { nav: 139_500, currency: "ILS", as_of_date: "2026-12-23", quantity: null })!;
    expect(c.flowsUnknown).toBe(true);
  });
});

describe("a file that was read and approved twice", () => {
  const r = (id: string, raw_file_id: string, nav: number, time: string) =>
    ({ id, raw_file_id, nav, isin: null, fund_name: "ממשלתי שקלי 0430", source: "fund_report", as_of_date: "2026-12-23", currency: "ILS", created_at: `2026-12-23T${time}:00Z` });
  it("is compared with the previous file, not with itself", () => {
    const hist = [r("a", "f1", 185_000, "21:12"), r("b", "f2", 168_000, "21:46"), r("c", "f2", 168_000, "21:47")];
    expect(previousValuations([hist[2]!], hist).get("c")?.nav).toBe(185_000);
  });
});

describe("changes that can't be told apart from purchases or sales", () => {
  it("are marked when units and amounts invested are missing", () => {
    expect(valueChange({ nav: 168, currency: "ILS" }, { nav: 185, currency: "ILS", as_of_date: null })!.flowsUnknown).toBe(true);
    expect(valueChange({ nav: 168, currency: "ILS", quantity: 1 }, { nav: 185, currency: "ILS", as_of_date: null, quantity: 1 })!.flowsUnknown).toBeUndefined();
  });
});
