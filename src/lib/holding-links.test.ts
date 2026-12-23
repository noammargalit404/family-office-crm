import { describe, expect, it } from "vitest";

import { differentScope, linkMap, linkScope, linkedKey, rawHoldingKey, suggestSameHolding, type HoldingCandidate } from "./holding-links";

const held = (o: Partial<HoldingCandidate> & { id: string }): HoldingCandidate =>
  ({ isin: null, fund_name: null, currency: "USD", nav: 100, as_of_date: "2026-09-30", ...o });

describe("keys", () => {
  it("uses the ISIN, else the lower-cased name, like the view", () => {
    expect(rawHoldingKey({ isin: "US0378331005", fund_name: "Apple" })).toBe("US0378331005");
    expect(rawHoldingKey({ isin: null, fund_name: "Northbridge Fund III" })).toBe("name:northbridge fund iii");
    expect(rawHoldingKey({ isin: null, fund_name: null })).toBeNull();
  });
  it("follows a link one step", () => {
    const m = linkMap([{ scope_key: linkScope("name:northbridge fund iii, l.p."), corrected_value: "name:northbridge fund iii" }]);
    expect(linkedKey({ isin: null, fund_name: "Northbridge Fund III, L.P." }, m)).toBe("name:northbridge fund iii");
  });
});

describe("suggestSameHolding", () => {
  const current = [
    held({ id: "a", fund_name: "Northbridge Growth Fund III" }),
    held({ id: "b", fund_name: "Harbor Real Estate Partners" }),
  ];

  it("suggests the close name", () => {
    const s = suggestSameHolding({ isin: null, fund_name: "Northbridge Growth Fund III, L.P.", currency: "USD" }, current, []);
    expect(s?.candidate.id).toBe("a");
    expect(s?.targetKey).toBe("name:northbridge growth fund iii");
  });

  it("matches a fund statement name to the bank's ISIN row", () => {
    const s = suggestSameHolding(
      { isin: null, fund_name: "iShares Core MSCI World UCITS ETF", currency: "USD" },
      [held({ id: "etf", isin: "IE00B4L5Y983", fund_name: "ISHARES CORE MSCI WORLD UCITS ETF USD ACC" })], []);
    expect(s?.targetKey).toBe("IE00B4L5Y983");
  });

  it("stays quiet when it already matches, or the currency or ISIN differs", () => {
    expect(suggestSameHolding({ isin: null, fund_name: "Northbridge Growth Fund III", currency: "USD" }, current, [])).toBeNull();
    expect(suggestSameHolding({ isin: null, fund_name: "Northbridge Growth Fund III LP", currency: "EUR" }, current, [])).toBeNull();
    expect(suggestSameHolding(
      { isin: "US1111111111", fund_name: "Global Bond Fund A", currency: "USD" },
      [held({ id: "x", isin: "US2222222222", fund_name: "Global Bond Fund B" })], [])).toBeNull();
  });

  it("stays quiet for an unrelated name", () => {
    expect(suggestSameHolding({ isin: null, fund_name: "Meridian Credit Opportunities", currency: "USD" }, current, [])).toBeNull();
  });

  it("does not suggest a pair ops marked as different", () => {
    const raw = "name:northbridge growth fund iii, l.p.";
    const links = [{ scope_key: differentScope(raw, "name:northbridge growth fund iii"), corrected_value: "different" }];
    expect(suggestSameHolding({ isin: null, fund_name: "Northbridge Growth Fund III, L.P.", currency: "USD" }, current, links)).toBeNull();
  });

  it("once linked, the names count as one holding", () => {
    const links = [{ scope_key: linkScope("name:northbridge growth fund iii, l.p."), corrected_value: "name:northbridge growth fund iii" }];
    expect(suggestSameHolding({ isin: null, fund_name: "Northbridge Growth Fund III, L.P.", currency: "USD" }, current, links)).toBeNull();
  });
});
