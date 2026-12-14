import { describe, expect, it } from "vitest";

import { detectSource, hasAcceptedExtension, storagePath } from "./files";

describe("files", () => {
  it("detects the source from the file name", () => {
    expect(detectSource("Sanapir_daily_2026-12-14.csv")).toBe("sanapir");
    expect(detectSource("APEX Q3 statement.pdf")).toBe("apex");
    expect(detectSource("Venture Fund II.xlsx")).toBe("fund_report");
    expect(detectSource("statement.pdf", "Reports <noreply@apexgroup.com>")).toBe("apex");
  });

  it("accepts statement formats only", () => {
    expect(hasAcceptedExtension("a.PDF")).toBe(true);
    expect(hasAcceptedExtension("a.docx")).toBe(false);
  });

  it("builds a safe, content-addressed storage path", () => {
    const sha = "ab".repeat(32);
    expect(storagePath(sha, "דוח רבעוני Q3.pdf")).toBe(`ab/${sha}/_Q3.pdf`);
  });
});
