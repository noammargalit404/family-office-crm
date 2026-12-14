import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download, FileSearch, Mail, Upload } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";

import { PagePlaceholder } from "@/components/page-placeholder";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { checkEmailNow } from "@/lib/email.functions";
import { readFile } from "@/lib/read.functions";
import {
  ACCEPTED_EXTENSIONS, MAX_FILE_BYTES, SOURCE_LABELS, detectSource, formatBytes,
  hasAcceptedExtension, sha256Hex, storagePath, type SourceKind,
} from "@/lib/files";

const BUCKET = "raw-files";

export const Route = createFileRoute("/_app/inbox")({
  head: () => ({ meta: [{ title: "Inbox | Family Office CRM" }] }),
  component: InboxPage,
});

type UploadResult = { name: string; size: number; outcome: "stored" | "duplicate" | "error"; detail?: string };

const EMAIL_STATUS_LABELS: Record<string, string> = {
  imported: "Imported",
  no_attachment: "No attachment: task created",
  unsupported: "Unsupported file: task created",
  failed: "Failed",
};

type EmailSummary = Awaited<ReturnType<typeof checkEmailNow>>;

const STATUS_LABELS: Record<string, string> = {
  stored: "Not read yet",
  extracted: "Read",
  needs_ai: "Needs AI",
  failed: "Couldn't read",
};

function InboxPage() {
  const { canWrite } = useAuth();
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<SourceKind | "auto">("auto");
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [results, setResults] = useState<UploadResult[]>([]);
  const [checking, setChecking] = useState(false);
  const [reading, setReading] = useState<string | null>(null);
  const [readLog, setReadLog] = useState<string[]>([]);

  /** Reads files one by one (each AI read can take a while). Without ids: every file not read yet. */
  async function readFiles(ids?: string[]) {
    let todo = ids;
    if (!todo) {
      const { data, error } = await supabase.from("raw_files").select("id").eq("status", "stored")
        .order("received_at", { ascending: true }).limit(20);
      if (error) { setReadLog([`Couldn't list files to read: ${error.message}`]); return; }
      todo = data.map((d) => d.id);
    }
    if (todo.length === 0) return;
    const log: string[] = [];
    for (const id of todo) {
      const f = files.data?.find((x) => x.id === id);
      setReading(f?.filename ?? "file");
      try {
        const r = await readFile({ data: { rawFileId: id } });
        log.push(r.ok
          ? `${r.filename}: ${r.records} holding${r.records === 1 ? "" : "s"} read${r.method === "ai" ? " by AI" : ""}`
          : `${r.filename}: couldn't read (${r.error})`);
      } catch (e) {
        log.push(`${f?.filename ?? id}: couldn't read (${e instanceof Error ? e.message : String(e)})`);
      }
      setReadLog([...log]);
      await qc.invalidateQueries({ queryKey: ["raw_files"] });
    }
    setReading(null);
    await qc.invalidateQueries({ queryKey: ["holdings_records"] });
  }
  const [emailResult, setEmailResult] = useState<{ ok: true; summary: EmailSummary } | { ok: false; error: string } | null>(null);

  const emails = useQuery({
    queryKey: ["email_messages"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("email_messages")
        .select("id, sender, subject, received_at, attachment_count, imported_count, status, note")
        .order("processed_at", { ascending: false })
        .limit(20);
      if (error) throw error;
      return data;
    },
  });

  async function onCheckEmail() {
    setChecking(true);
    setEmailResult(null);
    try {
      const summary = await checkEmailNow();
      setEmailResult({ ok: true, summary });
    } catch (e) {
      setEmailResult({ ok: false, error: e instanceof Error ? e.message : String(e) });
    } finally {
      setChecking(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["raw_files"] }),
        qc.invalidateQueries({ queryKey: ["email_messages"] }),
      ]);
    }
    await readFiles();
  }

  const files = useQuery({
    queryKey: ["raw_files"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("raw_files")
        .select("id, filename, source, received_at, status, note, storage_path")
        .order("received_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data;
    },
  });

  async function uploadOne(file: File): Promise<UploadResult> {
    const base = { name: file.name, size: file.size };
    if (!hasAcceptedExtension(file.name)) {
      return { ...base, outcome: "error", detail: `Not a supported file type (${ACCEPTED_EXTENSIONS.join(", ")})` };
    }
    if (file.size > MAX_FILE_BYTES) {
      return { ...base, outcome: "error", detail: `Larger than ${formatBytes(MAX_FILE_BYTES)}` };
    }
    try {
      const sha = await sha256Hex(file);
      const existing = await supabase.from("raw_files").select("filename").eq("sha256", sha).maybeSingle();
      if (existing.error) throw existing.error;
      if (existing.data) {
        return { ...base, outcome: "duplicate", detail: `Same content as "${existing.data.filename}", already in the inbox` };
      }
      const path = storagePath(sha, file.name);
      const up = await supabase.storage.from(BUCKET).upload(path, file, {
        contentType: file.type || "application/octet-stream",
        upsert: false,
      });
      // "already exists" means an earlier attempt stored the file but not its record: carry on.
      if (up.error && !/exists|duplicate/i.test(up.error.message)) throw up.error;
      const { error } = await supabase.from("raw_files").insert({
        sha256: sha,
        filename: file.name,
        source: source === "auto" ? detectSource(file.name) : source,
        storage_path: path,
        status: "stored",
        note: `Uploaded manually (${formatBytes(file.size)})`,
      });
      if (error) {
        if (error.code === "23505") return { ...base, outcome: "duplicate", detail: "Already in the inbox" };
        throw error;
      }
      return { ...base, outcome: "stored" };
    } catch (e) {
      return { ...base, outcome: "error", detail: e instanceof Error ? e.message : String(e) };
    }
  }

  async function handleFiles(list: FileList | null) {
    if (!list || list.length === 0 || busy) return;
    setBusy(true);
    setResults([]);
    const out: UploadResult[] = [];
    for (const f of Array.from(list)) {
      out.push(await uploadOne(f));
      setResults([...out]);
    }
    setBusy(false);
    if (inputRef.current) inputRef.current.value = "";
    await qc.invalidateQueries({ queryKey: ["raw_files"] });
    if (out.some((r) => r.outcome === "stored")) await readFiles();
  }

  async function download(path: string, filename: string) {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 60, { download: filename });
    if (error) {
      setResults([{ name: filename, size: 0, outcome: "error", detail: `Download failed: ${error.message}` }]);
      return;
    }
    window.location.assign(data.signedUrl);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragOver(false);
    if (canWrite) void handleFiles(e.dataTransfer.files);
  }

  return (
    <PagePlaceholder
      title="Inbox"
      description="Statements and bank-feed files. Each file is kept unchanged for audit; uploading the same file twice is skipped."
    >
      {canWrite ? (
        <div
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          className={`rounded-lg border-2 border-dashed p-6 text-center transition-colors ${dragOver ? "border-primary bg-primary/5" : "border-border"}`}
        >
          <Upload className="mx-auto h-6 w-6 text-muted-foreground" aria-hidden />
          <p className="mt-2 text-sm">Drop PDF, Excel or CSV files here</p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Select value={source} onValueChange={(v) => setSource(v as SourceKind | "auto")}>
              <SelectTrigger className="w-60" aria-label="Source of these files"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">Source: detect from file name</SelectItem>
                {(["sanapir", "apex", "fund_report", "manual"] as SourceKind[]).map((s) => (
                  <SelectItem key={s} value={s}>Source: {SOURCE_LABELS[s]}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="button" disabled={busy} onClick={() => inputRef.current?.click()}>
              {busy ? "Uploading…" : "Choose files"}
            </Button>
            <input ref={inputRef} type="file" multiple hidden accept={ACCEPTED_EXTENSIONS.join(",")}
              onChange={(e) => void handleFiles(e.target.files)} />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Use synthetic or test files until the app is approved for real client data.
          </p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Only Admin and Operations users can upload files.</p>
      )}

      {results.length > 0 && (
        <ul className="mt-4 space-y-1 text-sm" aria-live="polite">
          {results.map((r, i) => (
            <li key={`${r.name}-${i}`} className={r.outcome === "error" ? "text-destructive" : r.outcome === "duplicate" ? "text-muted-foreground" : ""}>
              <span dir="auto">{r.name}</span>:{" "}
              {r.outcome === "stored" ? "uploaded" : r.outcome === "duplicate" ? "skipped" : "failed"}
              {r.detail ? ` (${r.detail})` : ""}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-8 rounded-lg border p-4">
        <div className="flex flex-wrap items-center gap-3">
          <Mail className="h-5 w-5 text-muted-foreground" aria-hidden />
          <div className="flex-1">
            <h2 className="text-base font-semibold">Email inbox</h2>
            <p className="text-sm text-muted-foreground">
              Imports PDF, Excel and CSV attachments from the connected statements mailbox (last 30 days). Emails without an attachment become a task.
            </p>
          </div>
          {canWrite && (
            <Button type="button" variant="outline" disabled={checking} onClick={() => void onCheckEmail()}>
              {checking ? "Checking…" : "Check email now"}
            </Button>
          )}
        </div>
        {emailResult && (
          <p role={emailResult.ok ? "status" : "alert"} className={`mt-3 text-sm ${emailResult.ok ? "" : "text-destructive"}`}>
            {emailResult.ok
              ? `Checked ${emailResult.summary.checked} emails: ${emailResult.summary.newEmails} new, ${emailResult.summary.filesImported} files imported, ` +
                `${emailResult.summary.duplicates} duplicates skipped, ${emailResult.summary.tasksCreated} tasks created` +
                (emailResult.summary.failed ? `, ${emailResult.summary.failed} failed (${emailResult.summary.errors.join("; ")})` : ".")
              : `Email check failed: ${emailResult.error}`}
          </p>
        )}
        {(emails.data ?? []).length > 0 && (
          <div className="mt-3 rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Email</TableHead>
                  <TableHead>Received</TableHead>
                  <TableHead>Files</TableHead>
                  <TableHead>Result</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {emails.data!.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell className="max-w-80">
                      <div className="truncate font-medium" dir="auto" title={m.subject ?? ""}>{m.subject ?? "(no subject)"}</div>
                      <div className="truncate text-xs text-muted-foreground" title={m.sender ?? ""}>{m.sender}</div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{m.received_at ? new Date(m.received_at).toLocaleString() : "—"}</TableCell>
                    <TableCell className="tabular-nums">{m.imported_count} / {m.attachment_count}</TableCell>
                    <TableCell>
                      <Badge variant={m.status === "failed" ? "destructive" : "secondary"} title={m.note ?? ""}>
                        {EMAIL_STATUS_LABELS[m.status] ?? m.status}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      {(reading || readLog.length > 0) && (
        <div className="mt-6 rounded-lg border bg-muted/30 p-4 text-sm" aria-live="polite">
          <div className="flex items-center gap-2 font-medium">
            <FileSearch className="h-4 w-4" aria-hidden />
            {reading ? `Reading ${reading}…` : "Reading finished. Results are in the Review queue."}
          </div>
          {readLog.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-muted-foreground">
              {readLog.map((l, i) => <li key={i} dir="auto">{l}</li>)}
            </ul>
          )}
        </div>
      )}

      <div className="mt-8 flex flex-wrap items-center gap-2">
        <h2 className="flex-1 text-base font-semibold">Received files</h2>
        {canWrite && (files.data ?? []).some((f) => f.status === "stored") && (
          <Button type="button" variant="outline" size="sm" disabled={!!reading} onClick={() => void readFiles()}>
            Read new files
          </Button>
        )}
      </div>
      {files.isLoading ? (
        <p className="mt-2 text-sm text-muted-foreground">Loading…</p>
      ) : files.error ? (
        <p role="alert" className="mt-2 text-sm text-destructive">Couldn't load files: {files.error.message}</p>
      ) : (files.data ?? []).length === 0 ? (
        <div className="mt-2 rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">No files yet.</div>
      ) : (
        <div className="mt-2 rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>File</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>Received</TableHead>
                <TableHead>Status</TableHead>
                <TableHead><span className="sr-only">Read</span></TableHead>
                <TableHead className="w-10"><span className="sr-only">Download</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {files.data!.map((f) => (
                <TableRow key={f.id}>
                  <TableCell className="max-w-72 truncate" dir="auto" title={f.filename}>{f.filename}</TableCell>
                  <TableCell>{SOURCE_LABELS[f.source]}</TableCell>
                  <TableCell className="whitespace-nowrap">{new Date(f.received_at).toLocaleString()}</TableCell>
                  <TableCell>
                    <Badge variant={f.status === "failed" ? "destructive" : "secondary"} title={f.note ?? ""}>
                      {STATUS_LABELS[f.status] ?? f.status}
                    </Badge>
                    {f.note && f.status !== "stored" && (
                      <div className="mt-1 max-w-56 truncate text-xs text-muted-foreground" title={f.note}>{f.note}</div>
                    )}
                  </TableCell>
                  <TableCell>
                    {canWrite && (
                      <Button variant="ghost" size="sm" disabled={!!reading} onClick={() => void readFiles([f.id])}>
                        {f.status === "stored" ? "Read" : "Read again"}
                      </Button>
                    )}
                  </TableCell>
                  <TableCell>
                    <Button variant="ghost" size="icon" aria-label={`Download ${f.filename}`}
                      onClick={() => void download(f.storage_path, f.filename)}>
                      <Download className="h-4 w-4" aria-hidden />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        Files are read automatically after upload or email import. Excel and CSV files with clear columns are read directly;
        PDFs and other layouts are read by AI. Everything goes to the Review queue for ops to check.
      </p>
    </PagePlaceholder>
  );
}
