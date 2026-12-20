import { describe, expect, it } from "vitest";

import { suggestClients } from "./names";
import { approvalBlockers, isClean, jumpFlag, recomputeFlags, type ReviewRecord } from "./review-rules";

const base: ReviewRecord = {
  entity_id: "e1", nav: 100, as_of_date: "2026-12-10", currency: "USD", asset_class: "bond",
  fund_name: "Gov Bond 2031", source: "apex", flags: [],
};
const today = new Date("2026-12-17");

describe("review rules", () => {
  it("clears flags once the record is fixed, keeping flags it can't recompute", () => {
    const r = { ...base, flags: ["client_not_linked", "missing_nav", "low_confidence_0.60"] };
    expect(recomputeFlags(r, today)).toEqual(["low_confidence_0.60"]);
  });

  it("flags stale dates by source and possible structured notes", () => {
    expect(recomputeFlags({ ...base, source: "sanapir", as_of_date: "2026-12-01" }, today)).toContain("stale_16d");
    expect(recomputeFlags({ ...base, fund_name: "Barrier Yield Note 2028" }, today)).toContain("possible_structured_note");
  });

  it("blocks approval until client, value, date, currency and type are set", () => {
    expect(approvalBlockers({ ...base, entity_id: null, asset_class: "unknown" })).toEqual(["Match it to a client", "Set the asset type"]);
    expect(approvalBlockers(base)).toEqual([]);
    expect(isClean(base)).toBe(true);
    expect(isClean({ ...base, flags: ["low_confidence_0.60"] })).toBe(false);
  });
});

describe("value jump", () => {
  it("flags moves above 25% in either direction, same currency only", () => {
    expect(jumpFlag(140, "USD", { nav: 100, currency: "USD" })).toBe("nav_jump_+40pct");
    expect(jumpFlag(60, "USD", { nav: 100, currency: "USD" })).toBe("nav_jump_-40pct");
    expect(jumpFlag(120, "USD", { nav: 100, currency: "USD" })).toBeNull();
    expect(jumpFlag(200, "EUR", { nav: 100, currency: "USD" })).toBeNull();
    expect(jumpFlag(200, "USD", null)).toBeNull();
  });

  it("recalculates the jump only when the previous value is given", () => {
    const r = { ...base, nav: 200, flags: ["nav_jump_+10pct"] };
    expect(recomputeFlags(r, today)).toContain("nav_jump_+10pct");
    expect(recomputeFlags(r, today, { nav: 100, currency: "USD" })).toContain("nav_jump_+100pct");
    expect(recomputeFlags(r, today, null)).not.toContain("nav_jump_+10pct");
  });
});

describe("suggestClients", () => {
  const clients = [
    { id: "e1", names: ["David Cohen"], rejectedKeys: [] },
    { id: "e2", names: ["Cohen Family Trust"], rejectedKeys: [] },
    { id: "e3", names: ["Sarah Levi"], rejectedKeys: [] },
  ];

  it("suggests across Hebrew and Latin spellings", () => {
    expect(suggestClients("דוד כהן", clients)[0]?.entityId).toBe("e1");
    expect(suggestClients("Sarah Levy", clients)[0]?.entityId).toBe("e3");
  });

  it("never suggests a pair ops rejected", () => {
    const first = clients[0];
    if (!first) throw new Error("Expected a client fixture");
    const rejected = [{ ...first, rejectedKeys: ["cohen davd|"] }];
    expect(suggestClients("Davd Cohen", rejected)).toEqual([]);
  });

  it("marks a different legal form", () => {
    const s = suggestClients("Cohen Family", clients).find((x) => x.entityId === "e2");
    expect(s?.legalFormDiffers).toBe(true);
  });
});
