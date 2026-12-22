import { expect, test } from "bun:test";
import { parseStatementTable } from "./extraction";
test("cost columns map to amount invested", () => {
  const he = parseStatementTable([["שם לקוח", "שם נייר ערך", "שווי שוק", "עלות", "מטבע", "תאריך"], ["דנה כהן", "אג\"ח ממשלתי", 1150000, 1100000, "ILS", "2026-12-20"]], true);
  expect(he[0]!.contributions_cumulative).toBe(1100000);
  expect(he[0]!.nav).toBe(1150000);
  const en = parseStatementTable([["Client", "Security", "Market value", "Cost basis", "Coupons received", "Currency", "Date"], ["Dana Cohen", "UST 2030", 1150000, 1100000, 30000, "USD", "2026-12-20"]], true);
  expect(en[0]!.contributions_cumulative).toBe(1100000);
  expect(en[0]!.distributions_cumulative).toBe(30000);
});
