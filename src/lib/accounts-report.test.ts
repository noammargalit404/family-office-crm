import { describe, expect, it } from "vitest";

import { resolveAccounts } from "./client-match";
import { splitByAccount, type ReportPosition } from "./report";
import { previousValuations } from "./returns";

const row = (id: string, admin_id: string | null, as_of_date: string, nav: number, fund_name = "MSFT") =>
  ({ id, admin_id, as_of_date, nav, fund_name, isin: null, source: "fund_report", currency: "ILS", created_at: `${as_of_date}T10:00:00Z` });

describe("change since the previous statement, per account", () => {
  it("never compares one account with the other", () => {
    const hist = [row("a1", "408-1", "2026-12-20", 100), row("b1", "318-2", "2026-12-21", 50), row("a2", "4081", "2026-12-24", 120)];
    const prev = previousValuations([hist[1]!, hist[2]!], hist);
    expect(prev.get("a2")?.nav).toBe(100);
    expect(prev.get("b1")).toBeUndefined();
  });
  it("a statement without an account number belongs to the client's only account", () => {
    const hist = [row("a1", "408-1", "2026-12-20", 100), row("a2", null, "2026-12-24", 120)];
    expect(previousValuations([hist[1]!], hist).get("a2")?.nav).toBe(100);
  });
  it("with two accounts and no number, only the asset's single account is used", () => {
    const hist = [row("a", "1", "2026-12-20", 1), row("b", "2", "2026-12-20", 1, "TEVA"), row("c", null, "2026-12-24", 1), row("d", null, "2026-12-24", 1, "NEW")];
    const m = resolveAccounts(hist, (r) => r.fund_name);
    expect([m.get("c"), m.get("d")]).toEqual(["1", ""]);
  });
});

describe("splitByAccount", () => {
  const p = (id: string, account_key: string, nav: number, admin_id: string | null): ReportPosition => ({
    id, account_key, admin_id, nav, fund_name: id, isin: null, currency: "ILS", as_of_date: "2026-12-20", asset_class: "bond", source: "fund_report",
    lag_days: 0, contributions_cumulative: null, distributions_cumulative: null, unfunded_commitment: null,
  });
  const include = { bank: true, alternatives: true, notes: true };
  it("biggest account first, unknown last, nothing lost", () => {
    const a = splitByAccount([p("x", "", 999, null), p("y", "4081", 10, "408-1"), p("z", "3182", 50, "318-2"), p("w", "4081", 5, "408-1")], include);
    expect(a.map((g) => [g.label, g.report.holdings, g.report.totals["ILS"]])).toEqual([["318-2", 1, 50], ["408-1", 2, 15], [null, 1, 999]]);
  });
});
