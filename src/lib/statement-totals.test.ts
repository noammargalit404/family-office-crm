import { describe, expect, it } from "vitest";

import { isTotalLabel, readTable } from "./extraction";
import { totalsOfList, canCompare, checkStatement, newestStatements, parseTotals, rowsOfTotal, type CheckRow } from "./statement-totals";

const row = (fund_name: string, nav: number, status: string, o: Partial<CheckRow> = {}): CheckRow =>
  ({ id: `${fund_name}-${status}-${nav}`, investor_name: "דוד כהן", admin_id: "408-1", fund_name, isin: null, currency: "ILS", nav, extracted_nav: nav, status, notes: [], ...o });

describe("checkStatement", () => {
  it("finds a rejected holding", () => {
    const c = checkStatement(1_600_000, [row("הכל", 1_424_800, "approved"), row(".Apple Inc", 175_200, "rejected")]);
    expect([c.ok, c.approved, c.unexplained]).toEqual([false, 1_424_800, 0]);
    expect(c.rejected.map((r) => r.fund_name)).toEqual([".Apple Inc"]);
  });
  it("is fine when everything is approved, also when the file was read twice", () => {
    const c = checkStatement(300, [row("A", 100, "approved"), row("A", 100, "approved", { id: "x" }), row("A.", 100, "rejected"), row("B", 200, "approved"),
      row("B", 200, "rejected", { id: "y", notes: ["replaced by a newer read of the same file"] })]);
    expect(c.ok).toBe(true);
  });
  it("reports waiting holdings and what was never read", () => {
    const c = checkStatement(1_000, [row("A", 600, "approved"), row("B", 300, "pending_ops_review")]);
    expect(c.waiting).toHaveLength(1);
    expect(c.unexplained).toBe(100);
  });
  it("allows rounding only", () => {
    expect(checkStatement(1_000_000, [row("A", 999_950, "approved")]).ok).toBe(true);
    expect(checkStatement(1_000_000, [row("A", 999_000, "approved")]).ok).toBe(false);
  });
});

describe("canCompare", () => {
  const t = { investor_name: null, account: null, currency: "ILS", as_of_date: null, total: 100, groups: [] };
  it("needs a printed total and a single currency", () => {
    expect(canCompare(t, [row("A", 1, "approved"), row("B", 1, "approved", { currency: null })])).toBe(true);
    expect(canCompare(t, [row("A", 1, "approved"), row("B", 1, "approved", { currency: "USD" })])).toBe(false);
    expect(canCompare({ ...t, total: null }, [])).toBe(false);
  });
});

describe("totals", () => {
  const T = (account: string, day: string, total: number) => ({ investor_name: "דוד כהן", account, currency: "ILS", as_of_date: day, total, groups: [] });
  const file = (id: string, received_at: string, statement_totals: unknown) => ({ id, filename: id, source: "fund_report", received_at, statement_totals });
  it("keeps the newest statement of each account", () => {
    const n = newestStatements([
      file("f1", "2026-12-23T21:11", [T("318-9", "2026-12-23", 1_450_000)]),
      file("f2", "2026-12-23T21:45", [T("3189", "2026-12-23", 1_430_000)]),
      file("f3", "2026-12-20T10:00", [T("408-1", "2026-12-20", 1_600_000), T("712-2", "2026-12-20", 5)]),
      file("f4", "2026-12-24T10:00", null),
    ]);
    expect(n.map((x) => [x.file.id, x.total.total]).sort()).toEqual([["f2", 1_430_000], ["f3", 1_600_000], ["f3", 5]]);
  });
  it("splits a file with several accounts", () => {
    const rows = [row("A", 1, "approved"), row("B", 2, "approved", { admin_id: "712-2" })];
    expect(rowsOfTotal(T("4081", "2026-12-20", 1), rows, 2).map((r) => r.fund_name)).toEqual(["A"]);
    expect(rowsOfTotal({ ...T("", "2026-12-20", 1), account: null, investor_name: "אחר" }, rows, 2)).toEqual([]);
  });
  it("drops malformed entries", () => {
    const t = parseTotals([null, { total: "1,600,000", currency: "ils", as_of_date: "20/12", groups: [{ name: "אג\"ח", asset_class: "x", value: 5, gain: -1, return: -0.2 }, {}] }, { total: null, groups: [] }]);
    expect(t).toHaveLength(1);
    expect([t[0]!.total, t[0]!.currency, t[0]!.as_of_date, t[0]!.groups[0]!.asset_class, t[0]!.groups[0]!.return]).toEqual([1_600_000, "ILS", null, "unknown", -0.2]);
  });
  it("reads a table's own total row", () => {
    const h = ["נייר ערך", "שווי שוק", "מטבע"];
    const total = (rows: (string | number)[][]) => { const x = readTable([h, ...rows], false); return totalsOfList(x.records, x.totals)[0]?.total; };
    expect(total([["א", 100, "ILS"], ["ב", 200, "ILS"], ["סה\"כ", 300, "ILS"]])).toBe(300);
    expect(total([["א", 100, "ILS"]])).toBeUndefined();
  });
});

describe("a list with many clients", () => {
  const H = ["שם לקוח", "מספר חשבון", "שם נייר", "שווי שוק", "מטבע"];
  const read = (...rows: (string | number | null)[][]) => { const x = readTable([H, ...rows], false); return { ...x, checks: totalsOfList(x.records, x.totals) }; };
  it("doesn't take Hebrew totals for holdings, and keeps each client's own total", () => {
    const r = read(["דנה", "1", "אלביט", 100, "ILS"], ["דנה", "1", "אפל", 200, "ILS"], ['סה"כ דנה', null, null, 300, null],
      ["רון", "2", "לאומי", 400, "ILS"], ['סה"כ רון', null, null, 400, null], ['סה"כ', null, null, 700, null]);
    expect(r.records.map((x) => x.nav)).toEqual([100, 200, 400]);
    expect(r.checks.map((c) => [c.investor_name, c.total])).toEqual([["דנה", 300], ["רון", 400]]);
    expect(r.records.every((x) => x.confidence === 1)).toBe(true);
  });
  it("marks the rows when a total doesn't match", () => {
    const r = read(["דנה", "1", "אלביט", 100, "ILS"], ["רון", "2", "לאומי", 400, "ILS"], ['סה"כ', null, null, 900, null]);
    expect(r.records.map((x) => x.confidence)).toEqual([0.5, 0.5]);
    expect(r.checks).toEqual([]);
  });
  it("takes the client from the row above, and says so unless the account proves it", () => {
    const r = read(["דנה", "1", "אלביט", 100, "ILS"], [null, null, "אפל", 200, "ILS"], [null, "1", "גוגל", 5, "ILS"], [null, "9", "אחר", 7, "ILS"], ["רון", null, "לאומי", 400, "ILS"], [null, null, "בזק", 1, "ILS"]);
    expect(r.records.map((x) => [x.investor_name, x.admin_id, x.confidence])).toEqual([
      ["דנה", "1", 1], ["דנה", "1", 0.5], ["דנה", "1", 1], [null, "9", 1], ["רון", null, 1], ["רון", null, 0.5]]);
  });
  it("tells a total from a fund whose name starts with Total", () => {
    expect(["Total", "Total Portfolio", "Grand total", 'סה"כ', "סך הכל תיק", "Total Market Value"].map(isTotalLabel)).toEqual(Array(6).fill(true));
    expect(["Total Return Bond Fund", "Total Stock Market ETF", "TotalEnergies", "סהכנסות"].map(isTotalLabel)).toEqual(Array(4).fill(false));
  });
});
