import { describe, expect, it } from "vitest";

import { decodeBase64Url, findAttachments, findLinks, header, plainText, receivedAt, type GmailMessage } from "./gmail-parse";

const b64url = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const msg: GmailMessage = {
  id: "m1",
  internalDate: "1765000000000",
  payload: {
    mimeType: "multipart/mixed",
    headers: [{ name: "From", value: "Apex <reports@apex.example>" }, { name: "Subject", value: "Q3 statement" }],
    parts: [
      {
        mimeType: "multipart/alternative",
        parts: [{ mimeType: "text/plain", body: { data: b64url("See https://portal.example/doc/1 now") } }],
      },
      { mimeType: "application/pdf", filename: "Q3.pdf", body: { size: 10, attachmentId: "att1" } },
      { mimeType: "image/png", filename: "logo.png", body: { size: 5, data: b64url("png") } },
    ],
  },
};

describe("gmail-parse", () => {
  it("reads headers case-insensitively", () => {
    expect(header(msg, "subject")).toBe("Q3 statement");
  });

  it("finds attachments in nested parts", () => {
    expect(findAttachments(msg.payload).map((a) => a.filename)).toEqual(["Q3.pdf", "logo.png"]);
  });

  it("decodes base64url", () => {
    expect(new TextDecoder().decode(decodeBase64Url(b64url("hello?>")))).toBe("hello?>");
  });

  it("extracts the plain-text body and its links", () => {
    expect(findLinks(plainText(msg.payload))).toEqual(["https://portal.example/doc/1"]);
  });

  it("converts Gmail's internal date", () => {
    expect(receivedAt(msg)).toBe(new Date(1765000000000).toISOString());
  });
});
