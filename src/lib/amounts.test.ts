import { describe, expect, it } from "vitest";

import { parseAmount, rememberedOriginal } from "./amounts";

describe("parseAmount", () => {
  it("reads typed amounts", () => {
    expect(parseAmount("1,200,000.50")).toBe(1_200_000.5);
    expect(parseAmount("₪ 500 000")).toBe(500_000);
    expect(parseAmount("0")).toBe(0);
    expect(parseAmount("  ")).toBeNull();
  });
  it("rejects anything unclear", () => {
    for (const s of ["-5", "1.200.000", "12k", "abc"]) expect(parseAmount(s)).toBe("invalid");
  });
});

describe("rememberedOriginal", () => {
  it("keeps what the file said when an amount is typed twice", () => {
    expect(rememberedOriginal(null, null)).toBeNull();
    expect(rememberedOriginal(800, { original_value: null, corrected_value: "800" })).toBeNull();
    expect(rememberedOriginal(800, { original_value: "750", corrected_value: "800" })).toBe(750);
  });
  it("uses the file's own amount when it differs from the remembered one", () => {
    expect(rememberedOriginal(900, { original_value: null, corrected_value: "800" })).toBe(900);
  });
});
