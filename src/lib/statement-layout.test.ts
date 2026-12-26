import { describe, expect, it } from "vitest";

import { pagesToRows, parseStatement, type TextItem } from "./statement-layout";

/** Words as a PDF gives them: Hebrew words run from the right edge (`right`) to the left. */
function he(right: number, y: number, text: string): TextItem[] {
  let x = right;
  return text.split(" ").flatMap((w) => w.split(/([()"])/).filter(Boolean).map((p, i, all) => {
    const width = p.length * 5;
    x -= width;
    const swap: Record<string, string> = { "(": ")", ")": "(" };
    const item = { x, y, w: width, h: 10, str: swap[p] ?? p };
    if (i === all.length - 1) x -= 3;
    return item;
  }));
}
const at = (x: number, y: number, str: string): TextItem => ({ x, y, w: str.length * 5, h: 10, str });

const page = (rowsY = 20): TextItem[] => [
  ...he(545, 780, "בעל החשבון : דנה לוי | מספר חשבון : 408-000001"),
  ...he(200, 795, "תאריך הדוח : 20/12/2026"),
  ...he(545, 700, "אפיק השקעה"), ...he(300, 700, "שווי שוק (₪)"), ...he(160, 700, "רווח / הפסד צבור"),
  ...he(545, 680, "מניות"), at(260, 680, "300,000"), at(110, 680, "+30,000"),
  ...he(545, 660, `סה"כ שווי תיק`), at(260, 660, "400,000"), at(110, 660, "+30,000"),
  ...he(545, 620, "פירוט אחזקות - מניות"),
  ...he(545, 600, "שם נייר הערך"), ...he(300, 600, "שווי שוק (₪)"), ...he(160, 600, "תשואה"),
  ...he(545, 600 - rowsY, `בנק לדוגמה בע"מ`), at(260, 600 - rowsY, "100,000"), at(130, 600 - rowsY, "-3.3%"),
  at(480, 600 - 2 * rowsY, ".Example Inc"), at(260, 600 - 2 * rowsY, "200,000"), at(130, 600 - 2 * rowsY, "+24.1%"),
  ...he(545, 500, "פירוט אחזקות - קרנות כספיות ופיקדונות"),
  ...he(545, 480, "שם הקרן / הפיקדון"), ...he(300, 480, "שווי שוק (₪)"), ...he(160, 480, "ריבית / תשואה"),
  ...he(545, 460, "פיקדון שקלי"), at(260, 460, "100,000"), at(130, 460, "4.40%"),
];

describe("PDF statement", () => {
  it("puts a right-to-left statement back into holdings, totals and groups", () => {
    const r = parseStatement(pagesToRows([page()]));
    expect(r.records.map((x) => [x.investor_name, x.admin_id, x.fund_name, x.nav, x.currency, x.as_of_date, x.asset_class, x.stated_return])).toEqual([
      ["דנה לוי", "408-000001", `בנק לדוגמה בע"מ`, 100_000, "ILS", "2026-12-20", "fund_open", -0.033],
      ["דנה לוי", "408-000001", "Example Inc.", 200_000, "ILS", "2026-12-20", "fund_open", 0.241],
      // Interest on a deposit is not a gain.
      ["דנה לוי", "408-000001", "פיקדון שקלי", 100_000, "ILS", "2026-12-20", "cash", null],
    ]);
    expect(r.records.every((x) => x.confidence === 1)).toBe(true);
    expect(r.totals).toEqual([{
      investor_name: "דנה לוי", account: "408-000001", currency: "ILS", as_of_date: "2026-12-20", total: 400_000,
      groups: [{ name: "מניות", asset_class: "fund_open", value: 300_000, gain: 30_000, return: null }],
    }]);
  });

  it("reads tightly spaced rows one by one", () => {
    expect(parseStatement(pagesToRows([page(12)])).records).toHaveLength(3);
  });

  it("warns when the holdings don't add up to the printed total", () => {
    const missing = page().filter((i) => i.y !== 460);
    const r = parseStatement(pagesToRows([missing]));
    expect(r.records).toHaveLength(2);
    expect(r.records.every((x) => x.confidence === 0.5 && x.notes.some((n) => n.includes("400000")))).toBe(true);
  });

  it("keeps two clients in one file apart", () => {
    const other = page().map((i) => (i.str === "408-000001" ? { ...i, str: "712-000002" } : i.str === "דנה" ? { ...i, str: "רון" } : i));
    const r = parseStatement(pagesToRows([page(), other]));
    expect(r.totals.map((t) => [t.investor_name, t.account, t.total])).toEqual([["דנה לוי", "408-000001", 400_000], ["רון לוי", "712-000002", 400_000]]);
    expect(r.records.filter((x) => x.admin_id === "712-000002")).toHaveLength(3);
  });

  it("doesn't take a page footer under the value column for a holding", () => {
    const items = page();
    items.push(...he(545, 440, "דוח אחזקות"), at(262, 440, "Page 1 of 2"));
    expect(parseStatement(pagesToRows([items])).records).toHaveLength(3);
  });

  it("reads a period that wraps inside its end date", () => {
    const [first] = parseStatement([
      ["Account Holder", "Eleanor Sample"], ["Statement Period: Dec 01, 2026 – Dec 31,"], ["New York, NY", "2026"],
      ["Fund name", "Market Value"], ["Example Fund", "$100.00"],
    ]).records;
    expect(first?.as_of_date).toBe("2026-12-31");
  });

  it("returns nothing for a layout it doesn't know", () => {
    expect(parseStatement(pagesToRows([[at(50, 700, "Dear client,"), at(50, 680, "your account is worth a lot")], []])).records).toEqual([]);
  });
});

describe("several tables in a spreadsheet", () => {
  it("reads each table, the wrapped period and the cash inside the total", () => {
    const r = parseStatement([
      ["Account Holder", "Eleanor Sample", "Account Number", "884-1"],
      ["Base Currency", "USD ($)"],
      ["Statement Period: Nov 01, 2026 –"], ["Nov 30, 2026"],
      ["2. BOND FUND HOLDINGS"],
      ["Fund Structure", "Units / Shares", "NAV / Price", "Market Value"],
      ["Closed-End Bond Fund (CEF) Meridian Yield Trust (Ticker: MSHY)", "5,500.000", "$14.20", "$78,100.00"],
      ["Bond Exchange-Traded Fund (ETF) Total Return Bond ETF (ISIN: US0378331005)", "10", "$10.00", "$100.00"],
      ["Account 884-1 • Custody Statement", null, null, "Page 1 of 2"],
      ["Fund Structure", "Units / Shares", "NAV / Price", "Market Value"],
      ["Total Bond Fund Valuation & Cash Sweep", "—", "Cash: $1,800.00", "$80,000.00"],
    ]);
    expect(r.records.map((x) => [x.fund_name, x.isin, x.nav, x.asset_class, x.currency, x.as_of_date])).toEqual([
      ["Meridian Yield Trust (Ticker: MSHY)", null, 78_100, "fund_closed", "USD", "2026-11-30"],
      ["Total Return Bond ETF", "US0378331005", 100, "fund_open", "USD", "2026-11-30"],
      ["Cash Sweep", null, 1_800, "cash", "USD", "2026-11-30"],
    ]);
    expect(r.totals[0]?.total).toBe(80_000);
  });
});
