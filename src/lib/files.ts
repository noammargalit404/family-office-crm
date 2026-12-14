import type { Database } from "@/integrations/supabase/types";

export type SourceKind = Database["public"]["Enums"]["source_kind"];

export const SOURCE_LABELS: Record<SourceKind, string> = {
  sanapir: "Bank feed (Sanapir)",
  apex: "Apex statement",
  fund_report: "Fund / administrator report",
  email: "Email",
  manual: "Manual upload",
};

export const ACCEPTED_EXTENSIONS = [".pdf", ".xlsx", ".xlsm", ".xls", ".csv", ".tsv"];
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

export function hasAcceptedExtension(name: string): boolean {
  const lower = name.toLowerCase();
  return ACCEPTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/** Guess the source from the file name (and sender, for emails); ops can override it before uploading. */
export function detectSource(filename: string, sender = ""): SourceKind {
  const s = `${filename} ${sender}`.toLowerCase();
  if (s.includes("sanapir") || s.includes("sanfir")) return "sanapir";
  if (s.includes("apex")) return "apex";
  return "fund_report";
}

export async function sha256Hex(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Storage path: content-addressed so the same file can never be stored twice. */
export function storagePath(sha: string, filename: string): string {
  const safe = filename.replace(/[^A-Za-z0-9._-]+/g, "_").slice(-120) || "file";
  return `${sha.slice(0, 2)}/${sha}/${safe}`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
