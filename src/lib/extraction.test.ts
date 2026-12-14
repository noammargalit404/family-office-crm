import { describe, expect, it } from "vitest";

import { parseCsv } from "./csv";
import { isValidIsin, mapAssetClass, parseStatementTable, toIsoDate, toNumber, validateRecord } from "./extraction";

describe("extraction helpers", () => {
  it("reads numbers in several formats", () => {
    expect(toNumber("(1,234.50)")).toBe(-1234.5);
    expect(toNumber("1.234.567,89")).toBe(1234567.89);
    expect(toNumber("n/a")).toBeNull();
  });

  it("reads dates day-first and in words, and rejects impossible dates", () => {
    expect(toIsoDate("31.12.2025")).toBe("2025-12-31");
    expect(toIsoDate("30 Sep 2026")).toBe("2026-09-30");
    expect(toIsoDate("September 30, 2026")).toBe("2026-09-30");
    expect(toIsoDate("31/02/2026")).toBeNull();
  });

  it("checks ISIN check digits", () => {
    expect(isValidIsin("US0378331005")).toBe(true);
    expect(isValidIsin("US0378331006")).toBe(false);
  });

  it("never guesses: bad values become null with a note", () => {
    const r = validateRecord({ currency: "₪", nav: "abc", isin: "XX123" }, { confidence: 0.5 });
    expect(r.currency).toBe("ILS");
    expect(r.nav).toBeNull();
    expect(r.isin).toBeNull();
    expect(r.notes.join(" ")).toMatch(/unreadable nav/);
  });

  it("maps asset classes including Hebrew", () => {
    expect(mapAssetClass('אג"ח ממשלתי')).toBe("bond");
    expect(mapAssetClass("Barrier autocall note")).toBe("structured_note");
  });

  it("parses a bank-feed CSV with ; delimiter and skips totals", () => {
    const rows = parseCsv(
      'Client;Security Name;ISIN;Asset Class;Value;Currency;Date\n' +
        '"Cohen, David";Apple Inc;US0378331005;Equity;"250.000,00";USD;14/12/2026\n' +
        "Total;;;;250000;;\n",
    );
    const recs = parseStatementTable(rows, true);
    expect(recs).toHaveLength(1);
    expect(recs[0]).toMatchObject({
      investor_name: "Cohen, David", isin: "US0378331005", nav: 250000, as_of_date: "2026-12-14", asset_class: "fund_open",
    });
  });

  it("returns nothing for a layout it doesn't recognise (AI takes over)", () => {
    expect(parseStatementTable([["hello", "world"]], false)).toEqual([]);
  });
});
