import { describe, expect, it } from "vitest";

import { buildReport, sectionOf, type ReportPosition } from "./report";

const p = (id: string, asset_class: ReportPosition["asset_class"], source: string, nav: number, as_of_date = "2026-12-01"): ReportPosition => ({
  id, fund_name: id, isin: null, currency: "USD", nav, as_of_date, asset_class, source, lag_days: 0,
  contributions_cumulative: null, distributions_cumulative: null, unfunded_commitment: null,
});

const all = { bank: true, alternatives: true, notes: true };

describe("report", () => {
  it("separates bank-fed positions, alternatives/external funds and structured notes", () => {
    expect(sectionOf(p("a", "bond", "sanapir", 1))).toBe("bank");
    expect(sectionOf(p("b", "fund_closed", "sanapir", 1))).toBe("alternatives");
    expect(sectionOf(p("c", "fund_open", "apex", 1))).toBe("alternatives");
    expect(sectionOf(p("d", "structured_note", "sanapir", 1))).toBe("notes");
  });

  it("totals per section and overall, with the date range per section", () => {
    const r = buildReport([
      p("bond", "bond", "sanapir", 100, "2026-12-18"),
      p("pe", "fund_closed", "apex", 300, "2026-09-30"),
      p("vc", "fund_closed", "apex", 200, "2026-06-30"),
    ], all);
    expect(r.sections.map((s) => s.key)).toEqual(["bank", "alternatives"]);
    expect(r.sections[1]?.totals).toEqual({ USD: 500 });
    expect(r.sections[1]?.oldest).toBe("2026-06-30");
    expect(r.totals).toEqual({ USD: 600 });
    expect(r.allocation.map((g) => g.key)).toEqual(["bond", "fund_closed"]);
  });

  it("groups each section by investment type, so cash from a statement sits under Cash", () => {
    const r = buildReport([
      p("sweep", "cash", "fund_report", 10),
      p("etf", "fund_open", "fund_report", 50),
      p("pe", "fund_closed", "apex", 30),
    ], all);
    expect(r.sections).toHaveLength(1);
    expect(r.sections[0]?.groups.map((g) => [g.key, g.totals["USD"]])).toEqual([["cash", 10], ["fund_open", 50], ["fund_closed", 30]]);
  });

  it("leaves excluded sections out of the totals too", () => {
    const r = buildReport([p("bond", "bond", "sanapir", 100), p("note", "structured_note", "sanapir", 50)], { ...all, notes: false });
    expect(r.totals).toEqual({ USD: 100 });
    expect(r.holdings).toBe(1);
  });
});
