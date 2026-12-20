// Pure helpers for Gmail API message payloads (no network), so they can be unit tested.

export type GmailHeader = { name: string; value: string };
export type GmailPart = {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: { size?: number; attachmentId?: string; data?: string };
  parts?: GmailPart[];
};
export type GmailMessage = {
  id: string;
  threadId?: string;
  internalDate?: string;
  snippet?: string;
  payload?: GmailPart;
};

export type AttachmentRef = {
  filename: string;
  mimeType: string;
  size: number;
  attachmentId?: string;
  /** Inline base64url data, when Gmail returns the bytes directly instead of an attachmentId. */
  data?: string;
};

export function header(msg: GmailMessage, name: string): string | undefined {
  const lower = name.toLowerCase();
  return msg.payload?.headers?.find((h) => h.name.toLowerCase() === lower)?.value;
}

/** Every part that is a file (has a filename), walking nested multipart parts. */
export function findAttachments(part: GmailPart | undefined): AttachmentRef[] {
  if (!part) return [];
  const own: AttachmentRef[] =
    part.filename && (part.body?.attachmentId || part.body?.data)
      ? [{
          filename: part.filename,
          mimeType: part.mimeType ?? "application/octet-stream",
          size: part.body?.size ?? 0,
          ...(part.body?.attachmentId ? { attachmentId: part.body.attachmentId } : {}),
          ...(part.body?.data ? { data: part.body.data } : {}),
        }]
      : [];
  return [...own, ...(part.parts ?? []).flatMap(findAttachments)];
}

export function decodeBase64Url(data: string): Uint8Array {
  const b64 = data.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Plain-text body (first text/plain part), used to find portal links in emails without attachments. */
export function plainText(part: GmailPart | undefined): string {
  if (!part) return "";
  if (part.mimeType === "text/plain" && part.body?.data && !part.filename) {
    return new TextDecoder().decode(decodeBase64Url(part.body.data));
  }
  for (const p of part.parts ?? []) {
    const t = plainText(p);
    if (t) return t;
  }
  return "";
}

export function findLinks(text: string, max = 3): string[] {
  return [...new Set(text.match(/https?:\/\/[^\s<>"')\]]+/g) ?? [])].slice(0, max);
}

export function receivedAt(msg: GmailMessage): string | null {
  const ms = Number(msg.internalDate);
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;
}
