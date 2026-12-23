import { describe, expect, it } from "vitest";

import { parseStatementTable, toFraction } from "./extraction";

describe("units, price and printed gain / return", () => {
  it("reads them from a Hebrew holdings table", () => {
    const rows = [
      ["שם לקוח", "נייר ערך", "כמות", "שער", "שווי שוק", "רווח/הפסד", "תשואה", "מטבע", "תאריך"],
      ["דוד כהן", "אלביט מערכות בע\"מ", 180, "920.00", "165,600", "32,000", "+24.1%", "ILS", "2026-12-20"],
    ];
    const [r] = parseStatementTable(rows, true);
    expect(r!.quantity).toBe(180);
    expect(r!.unit_price).toBe(920);
    expect(r!.nav).toBe(165_600);
    expect(r!.stated_gain).toBe(32_000);
    expect(r!.stated_return).toBeCloseTo(0.241);
  });
  it("reads an English table with a loss", () => {
    const rows = [
      ["Client", "Security", "Units", "Price", "Market value", "Unrealized P&L", "Return %", "Currency", "Date"],
      ["David Cohen", "Microsoft Corp.", 50, 410, 143_600, "(2,500)", "-1.7%", "USD", "2026-12-20"],
    ];
    const [r] = parseStatementTable(rows, true);
    expect(r!.stated_gain).toBe(-2_500);
    expect(r!.stated_return).toBeCloseTo(-0.017);
  });
  it("percent forms", () => {
    expect(toFraction("+24.1%")).toBeCloseTo(0.241);
    expect(toFraction("(3.5%)")).toBeCloseTo(-0.035);
    expect(toFraction(0.241)).toBeCloseTo(0.241); // percent-formatted spreadsheet cell
    expect(toFraction("24.1")).toBeCloseTo(0.241);
    expect(toFraction("")).toBeNull();
  });
});
