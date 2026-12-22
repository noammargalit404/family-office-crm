import { describe, expect, test } from "bun:test";

import { allocate, allocateByClient } from "./allocation";

describe("allocate", () => {
  test("shares per type in one currency, fixed type order", () => {
    const a = allocate([
      { nav: 300, currency: "USD", asset_class: "fund_closed" },
      { nav: 100, currency: "USD", asset_class: "cash" },
      { nav: 100, currency: "USD", asset_class: "cash" },
      { nav: null, currency: "USD", asset_class: "bond" },
    ]);
    expect(a).toHaveLength(1);
    expect(a[0]!.total).toBe(500);
    expect(a[0]!.count).toBe(3);
    expect(a[0]!.slices.map((s) => [s.key, s.share, s.count])).toEqual([["cash", 0.4, 2], ["fund_closed", 0.6, 1]]);
  });

  test("currencies are kept apart, biggest first; missing type and currency handled", () => {
    const a = allocate([
      { nav: 50, currency: "ILS", asset_class: "bond" },
      { nav: 900, currency: "USD", asset_class: null },
      { nav: 10, currency: null, asset_class: "cash" },
    ]);
    expect(a.map((x) => x.currency)).toEqual(["USD", "ILS", "?"]);
    expect(a[0]!.slices[0]).toEqual({ key: "unknown", value: 900, count: 1, share: 1 });
  });

  test("zero total gives zero shares, not NaN", () => {
    expect(allocate([{ nav: 0, currency: "USD", asset_class: "cash" }])[0]!.slices[0]!.share).toBe(0);
  });

  test("by client", () => {
    const m = allocateByClient([
      { entity_id: "a", nav: 1, currency: "USD", asset_class: "cash" },
      { entity_id: "b", nav: 2, currency: "USD", asset_class: "bond" },
      { entity_id: null, nav: 3, currency: "USD", asset_class: "bond" },
    ]);
    expect([...m.keys()].sort()).toEqual(["a", "b"]);
    expect(m.get("b")![0]!.total).toBe(2);
  });
});
