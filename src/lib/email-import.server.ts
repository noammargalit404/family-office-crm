// Server only: imports statement attachments from the connected Gmail inbox into raw_files.
// Works with either the signed-in user's Supabase client (RLS applies) or the admin client (cron).
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import {
  MAX_FILE_BYTES, detectSource, formatBytes, hasAcceptedExtension, sha256Hex, storagePath,
} from "@/lib/files";
import {
  decodeBase64Url, findAttachments, findLinks, header, plainText, receivedAt, type GmailMessage,
} from "@/lib/gmail-parse";

const GATEWAY = "https://connector-gateway.lovable.dev/google_mail/gmail/v1";
const BUCKET = "raw-files";
/**
 * Which emails to look at. Read-only access: nothing in the mailbox is ever changed.
 * Google's own account emails (security alerts, welcome mail) and promotions/social mail
 * are skipped, so they don't turn into "retrieve statement" tasks.
 */
const DEFAULT_QUERY = [
  "in:inbox",
  "newer_than:30d",
  "-from:accounts.google.com",
  "-from:google.com",
  "-category:promotions",
  "-category:social",
].join(" ");
const MAX_MESSAGES_PER_RUN = 25;

export type ImportSummary = {
  checked: number;
  newEmails: number;
  filesImported: number;
  duplicates: number;
  tasksCreated: number;
  failed: number;
  errors: string[];
};

function gatewayHeaders(): HeadersInit {
  const lovableKey = process.env["LOVABLE_API_KEY"];
  const connectionKey = process.env["GOOGLE_MAIL_API_KEY"];
  if (!lovableKey || !connectionKey) {
    throw new Error("Gmail is not connected (missing LOVABLE_API_KEY or GOOGLE_MAIL_API_KEY).");
  }
  return { Authorization: `Bearer ${lovableKey}`, "X-Connection-Api-Key": connectionKey, Accept: "application/json" };
}

async function gmail<T>(path: string): Promise<T> {
  const res = await fetch(`${GATEWAY}${path}`, { headers: gatewayHeaders() });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Gmail request failed (${res.status}): ${body.slice(0, 300)}`);
  }
  return (await res.json()) as T;
}

async function listMessageIds(query: string, limit: number): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({ q: query, maxResults: String(Math.min(100, limit)) });
    if (pageToken) params.set("pageToken", pageToken);
    const page = await gmail<{ messages?: { id: string }[]; nextPageToken?: string }>(`/users/me/messages?${params}`);
    ids.push(...(page.messages ?? []).map((m) => m.id));
    pageToken = page.nextPageToken;
  } while (pageToken && ids.length < limit);
  return ids.slice(0, limit);
}

type Db = SupabaseClient<Database>;

export async function importNewEmails(db: Db, opts: { query?: string; limit?: number } = {}): Promise<ImportSummary> {
  const summary: ImportSummary = {
    checked: 0, newEmails: 0, filesImported: 0, duplicates: 0, tasksCreated: 0, failed: 0, errors: [],
  };
  const ids = await listMessageIds(opts.query ?? DEFAULT_QUERY, opts.limit ?? 200);
  summary.checked = ids.length;
  if (ids.length === 0) return summary;

  const { data: seen, error: seenError } = await db
    .from("email_messages").select("gmail_message_id, status").in("gmail_message_id", ids);
  if (seenError) throw seenError;
  // Emails that failed part-way are tried again; everything else is done.
  const seenIds = new Set(seen.filter((r) => r.status !== "failed").map((r) => r.gmail_message_id));
  // Oldest first, so a partial run still leaves a clean "done up to here" history.
  const todo = ids.filter((id) => !seenIds.has(id)).reverse().slice(0, MAX_MESSAGES_PER_RUN);

  for (const id of todo) {
    try {
      await importOne(db, id, summary);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      summary.failed++;
      summary.errors.push(`${id}: ${message}`);
      // Mark it so the next run retries it (files already saved are skipped as duplicates).
      await db.from("email_messages").update({ status: "failed", note: `Will retry: ${message}`.slice(0, 300) })
        .eq("gmail_message_id", id);
    }
  }
  return summary;
}

async function importOne(db: Db, id: string, summary: ImportSummary) {
  const msg = await gmail<GmailMessage>(`/users/me/messages/${encodeURIComponent(id)}?format=full`);
  const sender = header(msg, "From") ?? null;
  const subject = header(msg, "Subject") ?? "(no subject)";
  const attachments = findAttachments(msg.payload);
  const usable = attachments.filter((a) => hasAcceptedExtension(a.filename));

  // Claim the email first: the unique gmail_message_id stops two runs importing it twice.
  const { data: row, error: claimError } = await db.from("email_messages").insert({
    gmail_message_id: id,
    thread_id: msg.threadId ?? null,
    sender,
    subject,
    received_at: receivedAt(msg),
    attachment_count: attachments.length,
    status: "imported",
  }).select("id").single();
  let emailRowId: string;
  if (claimError) {
    if (claimError.code !== "23505") throw claimError;
    // Already recorded: retry only if the earlier attempt failed. Claiming the retry by flipping the status
    // stops two runs from retrying the same email at once.
    const { data: retry, error: retryError } = await db.from("email_messages")
      .update({ status: "imported", note: null }).eq("gmail_message_id", id).eq("status", "failed")
      .select("id").maybeSingle();
    if (retryError) throw retryError;
    if (!retry) return; // another run got here first, or it is already done
    emailRowId = retry.id;
  } else {
    emailRowId = row.id;
    summary.newEmails++;
  }

  if (usable.length === 0) {
    const links = findLinks(plainText(msg.payload));
    const none = attachments.length === 0;
    await db.from("email_messages").update({
      status: none ? "no_attachment" : "unsupported",
      note: none ? "No attachment" : `Unsupported attachment(s): ${attachments.map((a) => a.filename).join(", ")}`,
    }).eq("id", emailRowId);
    const { error: taskError } = await db.from("tasks").insert({
      kind: none ? "retrieve_from_portal" : "unsupported_attachment",
      title: none ? `Retrieve statement: ${subject}` : `Check attachment format: ${subject}`,
      details: [
        `From: ${sender ?? "unknown"}`,
        none ? "The email has no attachment. Download the statement from the portal and upload it in the Inbox." :
          `Attachments: ${attachments.map((a) => a.filename).join(", ")}`,
        ...links.map((l) => `Link: ${l}`),
      ].join("\n"),
    });
    if (taskError) throw taskError;
    summary.tasksCreated++;
    return;
  }

  let imported = 0;
  const notes: string[] = [];
  for (const att of usable) {
    if (att.size > MAX_FILE_BYTES) {
      notes.push(`${att.filename}: larger than ${formatBytes(MAX_FILE_BYTES)}, skipped`);
      continue;
    }
    const bytes = att.data
      ? decodeBase64Url(att.data)
      : decodeBase64Url((await gmail<{ data: string }>(
          `/users/me/messages/${encodeURIComponent(id)}/attachments/${encodeURIComponent(att.attachmentId!)}`,
        )).data);
    const blob = new Blob([Uint8Array.from(bytes).buffer], { type: att.mimeType });
    const sha = await sha256Hex(blob);

    const { data: existing, error: existingError } = await db
      .from("raw_files").select("id").eq("sha256", sha).maybeSingle();
    if (existingError) throw existingError;
    if (existing) {
      summary.duplicates++;
      notes.push(`${att.filename}: already in the inbox`);
      continue;
    }

    const path = storagePath(sha, att.filename);
    const up = await db.storage.from(BUCKET).upload(path, blob, { contentType: att.mimeType, upsert: false });
    if (up.error && !/exists|duplicate/i.test(up.error.message)) throw up.error;

    const { error: fileError } = await db.from("raw_files").insert({
      sha256: sha,
      filename: att.filename,
      source: detectSource(att.filename, sender ?? ""),
      sender,
      storage_path: path,
      status: "stored",
      note: `From email: ${subject}`,
      email_message_id: emailRowId,
    });
    if (fileError) {
      if (fileError.code === "23505") { summary.duplicates++; continue; }
      throw fileError;
    }
    imported++;
    summary.filesImported++;
  }

  await db.from("email_messages").update({
    imported_count: imported,
    note: notes.length ? notes.join("; ") : null,
  }).eq("id", emailRowId);
}
