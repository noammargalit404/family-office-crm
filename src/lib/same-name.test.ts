// Reads real CSV statements through the reader against a small in-memory database.
import { describe, expect, it } from "vitest";

import { accountScope, notAccountScope } from "./client-match";
import { normalizeName } from "./names";
import { readRawFile } from "./read-statement.server";
import { investedScope } from "./review-scope";

type Row = Record<string, unknown>;

function fakeDb(tables: Record<string, Row[]>, csv: string) {
  const from = (name: string) => {
    const tests: ((r: Row) => boolean)[] = [];
    let patch: Row | null = null;
    let one = false;
    let range: [number, number] | null = null;
    const q = {
      select: () => q,
      update: (p: Row) => { patch = p; return q; },
      insert: (rows: Row | Row[]) => { (tables[name] ??= []).push(...[rows].flat()); return Promise.resolve({ data: null, error: null }); },
      eq: (c: string, v: unknown) => { tests.push((r) => r[c] === v); return q; },
      neq: (c: string, v: unknown) => { tests.push((r) => r[c] !== v); return q; },
      in: (c: string, v: readonly unknown[]) => { tests.push((r) => v.includes(r[c])); return q; },
      not: (c: string) => { tests.push((r) => r[c] !== null && r[c] !== undefined); return q; },
      order: () => q,
      limit: () => q,
      range: (a: number, b: number) => { range = [a, Math.min(b, a + 999)]; return q; },
      single: () => { one = true; return q; },
      maybeSingle: () => { one = true; return q; },
      then: (ok: (v: unknown) => unknown) => {
        const rows = (tables[name] ?? []).filter((r) => tests.every((f) => f(r)));
        if (patch) for (const r of rows) Object.assign(r, patch);
        return Promise.resolve({ data: one ? (rows[0] ?? null) : range ? rows.slice(range[0], range[1] + 1) : rows.slice(0, 1000), error: null }).then(ok);
      },
    };
    return q;
  };
  const storage = { from: () => ({ download: () => Promise.resolve({ data: { arrayBuffer: () => Promise.resolve(new TextEncoder().encode(csv).buffer) }, error: null }) }) };
  return { from, storage } as unknown as Parameters<typeof readRawFile>[0];
}

const alias = (entity_id: string) => ({ entity_id, alias_key: normalizeName("David Cohen").exactKey, status: "confirmed" });
const csv = (account: string) =>
  `Client,Account number,Security,Market value,Currency,Date\nDavid Cohen,${account},Fund III,1000,ILS,2026-12-20\n`;

async function read(account: string, extra: Record<string, Row[]>) {
  const tables: Record<string, Row[]> = {
    raw_files: [{ id: "f", filename: "s.csv", source: "fund_report", storage_path: "x", status: "stored" }],
    holdings_records: [], corrections: [], entity_aliases: [], current_positions: [], asset_master: [], ...extra,
  };
  const res = await readRawFile(fakeDb(tables, csv(account)), "f");
  expect(res.error).toBeUndefined();
  return tables["holdings_records"]!.at(-1)!;
}

const held = (entity_id: string, admin_id: string) => ({ entity_id, admin_id });
const invested = (entity_id: string) => ({
  stage: "extraction", status: "active", original_value: null, corrected_value: "800",
  scope_key: investedScope({ source: "fund_report", fund_name: "Fund III", entity_id, admin_id: "111" }, "contributions_cumulative"),
});

describe("a batch file with many clients", () => {
  it("links 300 clients with 1,500 holdings, their remembered fixes and their previous values", async () => {
    const people = Array.from({ length: 300 }, (_, i) => `Client Number ${i}`);
    const file = ["Client,Account number,Security,Market value,Currency,Date",
      ...people.flatMap((p, i) => Array.from({ length: 5 }, (_, k) => `${p},A-${i},קרן ארוכת שם לדוגמה ${i}-${k},${k === 0 ? 200 : 100},ILS,2026-12-20`))].join("\n");
    const tables: Record<string, Row[]> = {
      raw_files: [{ id: "f", filename: "s.csv", source: "fund_report", storage_path: "x", status: "stored" }],
      holdings_records: [], corrections: [], asset_master: [],
      entity_aliases: people.map((p, i) => ({ entity_id: `e${i}`, alias_key: normalizeName(p).exactKey, status: "confirmed" })),
      current_positions: people.flatMap((_, i) => Array.from({ length: 5 }, (__, k) => ({ entity_id: `e${i}`, admin_id: `A-${i}`, isin: null, fund_name: `קרן ארוכת שם לדוגמה ${i}-${k}`, nav: 100, currency: "ILS", as_of_date: "2026-12-01" }))),
    };
    const res = await readRawFile(fakeDb(tables, file), "f");
    expect(res.error).toBeUndefined();
    const rows = tables["holdings_records"]!;
    expect(rows).toHaveLength(1500);
    expect(rows.every((r, n) => r["entity_id"] === `e${Math.floor(n / 5)}`)).toBe(true);
    expect(rows.filter((r) => (r["flags"] as string[]).includes("nav_jump_+100pct"))).toHaveLength(300);
  });
});

describe("two people named David Cohen", () => {
  it("a second person's statement is not linked to the first", async () => {
    const r = await read("222", { entity_aliases: [alias("a")], current_positions: [held("a", "111")] });
    expect(r["entity_id"]).toBeNull();
    expect(r["flags"]).toContain("new_account_for_name");
  });
  it("each account goes to its own client", async () => {
    const t = { entity_aliases: [alias("a"), alias("b")], current_positions: [held("a", "111"), held("b", "2-22")] };
    expect((await read("111", t))["entity_id"]).toBe("a");
    expect((await read("222", t))["entity_id"]).toBe("b");
    const unknown = await read("333", t);
    expect(unknown["entity_id"]).toBeNull();
    expect(unknown["flags"]).toContain("same_name_clients");
  });
  it("remembers what ops decided about an account", async () => {
    const base = { entity_aliases: [alias("a")], current_positions: [held("a", "111")] };
    const yes = { stage: "entity_match", status: "active", scope_key: accountScope("222"), corrected_value: "a" };
    expect((await read("222", { ...base, corrections: [yes] }))["entity_id"]).toBe("a");
    const no = { stage: "entity_match", status: "active", scope_key: notAccountScope("111", "a"), corrected_value: null };
    expect((await read("111", { ...base, corrections: [no] }))["entity_id"]).toBeNull();
  });
  it("an amount invested typed for one client is not copied to the other", async () => {
    const t = { entity_aliases: [alias("a"), alias("b")], current_positions: [held("a", "111"), held("b", "222")], corrections: [invested("a")] };
    const a = await read("111", t);
    expect(a["contributions_cumulative"]).toBe(800);
    expect(a["flags"]).toContain("invested_carried_forward");
    expect((await read("222", t))["contributions_cumulative"]).toBeNull();
  });
});
