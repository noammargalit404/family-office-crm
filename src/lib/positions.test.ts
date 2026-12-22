import { describe, expect, it } from "vitest";

import { isCounted, isMissingFromBankFile } from "./positions";

describe("isCounted", () => {
  it("counts normal holdings and leaves out suppressed and sold ones", () => {
    expect(isCounted({ suppressed: false, not_in_latest_bank_file: false })).toBe(true);
    expect(isCounted({ suppressed: null })).toBe(true);
    expect(isCounted({ suppressed: true, not_in_latest_bank_file: false })).toBe(false);
    expect(isCounted({ suppressed: false, not_in_latest_bank_file: true })).toBe(false);
  });
  it("lists a holding as missing from the bank file only when it is not already covered elsewhere", () => {
    expect(isMissingFromBankFile({ suppressed: false, not_in_latest_bank_file: true })).toBe(true);
    expect(isMissingFromBankFile({ suppressed: true, not_in_latest_bank_file: true })).toBe(false);
    expect(isMissingFromBankFile({ suppressed: false, not_in_latest_bank_file: false })).toBe(false);
  });
});
