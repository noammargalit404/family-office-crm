import { describe, expect, it } from "vitest";

import { en } from "./en";
import { he } from "./he";
import { formatDate, translate } from "./core";

describe("i18n", () => {
  it("has a Hebrew text for every English key, and no extra keys", () => {
    expect(Object.keys(he).sort()).toEqual(Object.keys(en).sort());
  });

  it("keeps the same {placeholders} in both languages", () => {
    const ph = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(",");
    for (const k of Object.keys(en) as (keyof typeof en)[]) expect([k, ph(he[k])]).toEqual([k, ph(en[k])]);
  });

  it("fills placeholders", () => {
    expect(translate("en", "common.daysAgo", { n: 5 })).toBe("5 days ago");
    expect(translate("he", "common.daysAgo", { n: 5 })).toBe("לפני 5 ימים");
  });

  it("formats dates per language", () => {
    expect(formatDate("he", "2026-12-31")).toBe("31.12.2026");
    expect(formatDate("en", "2026-12-31")).toBe("31/12/2026");
    expect(formatDate("en", null)).toBe("—");
  });
});
