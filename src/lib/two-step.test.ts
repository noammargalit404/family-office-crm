import { describe, expect, it } from "vitest";

import { cleanCode, freeName, nextStep, type Factor } from "./two-step";

const app = (o: Partial<Factor> = {}): Factor => ({ id: "a", factor_type: "totp", status: "verified", created_at: "2026-12-26", ...o });

describe("two-step login", () => {
  it("asks for setup until an app was confirmed with a code", () => {
    expect(nextStep("aal1", []).step).toBe("enroll");
    expect(nextStep("aal1", [app({ status: "unverified" })]).step).toBe("enroll");
    // Even a session that says aal2 needs an app that still exists.
    expect(nextStep("aal2", []).step).toBe("enroll");
  });
  it("asks for the code after the password, once per sign-in", () => {
    expect(nextStep("aal1", [app()]).step).toBe("verify");
    expect(nextStep(null, [app()]).step).toBe("verify");
    expect(nextStep("aal2", [app()]).step).toBe("done");
  });
  it("accepts a pasted code with a space and nothing shorter or longer", () => {
    expect(cleanCode(" 123 456 ")).toBe("123456");
    expect(cleanCode("12345")).toBeNull();
    expect(cleanCode("1234567")).toBeNull();
  });
  it("gives a second phone its own name", () => {
    expect(freeName("Phone", [app({ friendly_name: "Phone" }), app({ friendly_name: "Phone 2" })])).toBe("Phone 3");
  });
});
