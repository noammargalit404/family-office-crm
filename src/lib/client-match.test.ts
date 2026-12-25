import { describe, expect, it } from "vitest";

import { accountKey, decideClient, groupAccounts, shortAccount } from "./client-match";
import { recomputeFlags } from "./review-rules";
import { investedScope } from "./review-scope";

const acc = (o: Record<string, string[]>) => new Map(Object.entries(o).map(([k, v]) => [k, new Set(v)]));

describe("decideClient", () => {
  it("first statement of a client links by name", () => {
    expect(decideClient({ candidates: ["a"], account: "318921", accountsOf: acc({}) })).toEqual({ entityId: "a", reason: "name" });
  });
  it("known account links", () => {
    expect(decideClient({ candidates: ["a"], account: "318921", accountsOf: acc({ a: ["318921"] }) }).entityId).toBe("a");
  });
  it("same name with a new account is not linked: ops decide", () => {
    expect(decideClient({ candidates: ["a"], account: "408834", accountsOf: acc({ a: ["318921"] }) })).toEqual({ entityId: null, reason: "new_account" });
  });
  it("two clients with the same name: the account decides, otherwise ops", () => {
    const accountsOf = acc({ a: ["318921"], b: ["408834"] });
    expect(decideClient({ candidates: ["a", "b"], account: "408834", accountsOf }).entityId).toBe("b");
    expect(decideClient({ candidates: ["a", "b"], account: "999", accountsOf })).toEqual({ entityId: null, reason: "same_name" });
    expect(decideClient({ candidates: ["a", "b"], account: null, accountsOf })).toEqual({ entityId: null, reason: "same_name" });
  });
  it("respects 'not this client' for an account", () => {
    expect(decideClient({ candidates: ["a"], account: "408834", accountsOf: acc({ a: ["408834"] }), notThese: new Set(["a"]) })).toEqual({ entityId: null, reason: "unknown" });
  });
  it("an account of someone with another name never links", () => {
    expect(decideClient({ candidates: [], account: "1", accountsOf: acc({ z: ["1"] }) }).entityId).toBeNull();
  });
});

describe("accounts", () => {
  it("ignores separators", () => {
    expect(accountKey("318-123 921")).toBe("318123921");
    expect(accountKey(" - ")).toBeNull();
    expect(shortAccount("318-123921")).toBe("…3921");
  });
  it("groups per client without repeats", () => {
    const g = groupAccounts([{ entity_id: "a", admin_id: "318-1" }, { entity_id: "a", admin_id: "3181" }, { entity_id: "a", admin_id: "408" }, { entity_id: null, admin_id: "9" }]);
    expect([...g]).toEqual([["a", ["318-1", "408"]]]);
  });
});

describe("amount invested is remembered per client and account", () => {
  const base = { source: "fund_report", fund_name: "Fund III", entity_id: "a", admin_id: "1-2" };
  it("differs between clients and accounts", () => {
    const s = investedScope(base, "contributions_cumulative");
    expect(investedScope({ ...base, entity_id: "b" }, "contributions_cumulative")).not.toBe(s);
    expect(investedScope({ ...base, admin_id: "99" }, "contributions_cumulative")).not.toBe(s);
    expect(investedScope({ ...base, admin_id: "12" }, "contributions_cumulative")).toBe(s);
  });
  it("has no scope before the client is matched", () => {
    expect(investedScope({ ...base, entity_id: null }, "contributions_cumulative")).toBeNull();
  });
});

describe("matching flags", () => {
  const r = { entity_id: null, nav: 1, as_of_date: "2026-12-20", currency: "ILS", asset_class: "bond" as const, fund_name: "x", source: "fund_report", flags: ["new_account_for_name"] };
  it("stay until a client is matched", () => {
    expect(recomputeFlags(r, new Date("2026-12-21"))).toContain("new_account_for_name");
    expect(recomputeFlags({ ...r, entity_id: "a" }, new Date("2026-12-21"))).toEqual([]);
  });
});
