import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download, FileSearch, Mail, Upload } from "lucide-react";
import { useRef, useState, type DragEvent } from "react";

import { PagePlaceholder } from "@/components/page-placeholder";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { checkEmailNow } from "@/lib/email.functions";
import { readFile } from "@/lib/read.functions";
import {
  ACCEPTED_EXTENSIONS, MAX_FILE_BYTES, detectSource, formatBytes,
  hasAcceptedExtension, sha256Hex, storagePath, type SourceKind,
} from "@/lib/files";
import { useI18n } from "@/lib/i18n";
import type { MessageKey } from "@/lib/i18n/en";

const BUCKET = "raw-files";

export const Route = createFileRoute("/_app/inbox")({
  head: () => ({ meta: [{ title: "Inbox | Family Office CRM" }] }),
  component: InboxPage,
});

type UploadResult = { name: string; size: number; outcome: "stored" | "duplicate" | "error"; detail?: string };

const EMAIL_STATUS = ["imported", "no_attachment", "unsupported", "failed"];

type EmailSummary = Awaited<ReturnType<typeof checkEmailNow>>;

const FILE_STATUS = ["stored", "extracted", "needs_ai", "failed"];

function InboxPage() {
  const { canWrite } = useAuth();
  const { t, dateTime } = useI18n();
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<SourceKind | "auto">("auto");
  const [fullSnapshot, setFullSnapshot] = useState(false);
  const [togglingFull, setTogglingFull] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [results, setResults] = useState<UploadResult[]>([]);
  const [checking, setChecking] = useState(false);
  const [reading, setReading] = useState<string | null>(null);
  const [readLog, setReadLog] = useState<string[]>([]);

  /** Reads files one by one (a long file can take a while). Without ids: every file not read yet. */
  async function readFiles(ids?: string[]) {
    let todo = ids;
    if (!todo) {
      const { data, error } = await supabase.from("raw_files").select("id").eq("status", "stored")
        .order("received_at", { ascending: true }).limit(20);
      if (error) { setReadLog([t("inbox.readListFail", { error: error.message })]); return; }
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
          ? t(r.method === "ai" ? "inbox.readOkAi" : "inbox.readOk", { name: r.filename, n: r.records })
          : t("inbox.readFail", { name: r.filename, error: r.code ? t(`readError.${r.code}`) : r.error ?? "" }));
      } catch (e) {
        log.push(t("inbox.readFail", { name: f?.filename ?? id, error: e instanceof Error ? e.message : String(e) }));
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
        .select("id, filename, source, received_at, status, note, storage_path, full_snapshot")
        .order("received_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return data;
    },
  });

  async function uploadOne(file: File): Promise<UploadResult> {
    const base = { name: file.name, size: file.size };
    if (!hasAcceptedExtension(file.name)) {
      return { ...base, outcome: "error", detail: t("inbox.badType", { types: ACCEPTED_EXTENSIONS.join(", ") }) };
    }
    if (file.size > MAX_FILE_BYTES) {
      return { ...base, outcome: "error", detail: t("inbox.tooLarge", { size: formatBytes(MAX_FILE_BYTES) }) };
    }
    try {
      const sha = await sha256Hex(file);
      const existing = await supabase.from("raw_files").select("filename").eq("sha256", sha).maybeSingle();
      if (existing.error) throw existing.error;
      if (existing.data) {
        return { ...base, outcome: "duplicate", detail: t("inbox.duplicateOf", { name: existing.data.filename }) };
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
        full_snapshot: fullSnapshot,
        note: `Uploaded manually (${formatBytes(file.size)})`,
      });
      if (error) {
        if (error.code === "23505") return { ...base, outcome: "duplicate", detail: t("inbox.alreadyIn") };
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

  /** Marks a file as the client's full holdings report, or unmarks it. Holdings missing from it then count as sold. */
  async function toggleFull(id: string, value: boolean) {
    setTogglingFull(id);
    try {
      const { error } = await supabase.from("raw_files").update({ full_snapshot: value }).eq("id", id);
      if (error) throw error;
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["raw_files"] }),
        qc.invalidateQueries({ queryKey: ["current_positions"] }),
      ]);
    } catch (e) {
      setResults([{ name: "", size: 0, outcome: "error", detail: e instanceof Error ? e.message : String(e) }]);
    } finally {
      setTogglingFull(null);
    }
  }

  async function download(path: string, filename: string) {
    const { data, error } = await supabase.storage.from(BUCKET).createSignedUrl(path, 60, { download: filename });
    if (error) {
      setResults([{ name: filename, size: 0, outcome: "error", detail: t("inbox.downloadFailed", { error: error.message }) }]);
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
      title={t("inbox.title")}
      description={t("inbox.desc")}
    >
      {canWrite ? (
        <div
          onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          className={`rounded-lg border-2 border-dashed p-6 text-center transition-colors ${dragOver ? "border-primary bg-primary/5" : "border-border"}`}
        >
          <Upload className="mx-auto h-6 w-6 text-muted-foreground" aria-hidden />
          <p className="mt-2 text-sm">{t("inbox.drop")}</p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <Select value={source} onValueChange={(v) => setSource(v as SourceKind | "auto")}>
              <SelectTrigger className="w-60" aria-label={t("inbox.colSource")}><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">{t("inbox.sourceAuto")}</SelectItem>
                {(["sanapir", "apex", "fund_report", "manual"] as SourceKind[]).map((s) => (
                  <SelectItem key={s} value={s}>{t("inbox.sourceIs", { source: t(`source.${s}`) })}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="button" disabled={busy} onClick={() => inputRef.current?.click()}>
              {busy ? t("inbox.uploading") : t("inbox.choose")}
            </Button>
            <input ref={inputRef} type="file" multiple hidden accept={ACCEPTED_EXTENSIONS.join(",")}
              onChange={(e) => void handleFiles(e.target.files)} />
          </div>
          <div className="mx-auto mt-4 flex max-w-xl items-start justify-center gap-2 text-start">
            <Checkbox id="full-snapshot" checked={fullSnapshot} onCheckedChange={(v) => setFullSnapshot(v === true)} />
            <div>
              <Label htmlFor="full-snapshot" className="text-sm font-normal">{t("inbox.fullSnapshot")}</Label>
              <p className="text-xs text-muted-foreground">{t("inbox.fullSnapshotHint")}</p>
            </div>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">{t("inbox.testOnly")}</p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{t("inbox.onlyOps")}</p>
      )}

      {results.length > 0 && (
        <ul className="mt-4 space-y-1 text-sm" aria-live="polite">
          {results.map((r, i) => (
            <li key={`${r.name}-${i}`} className={r.outcome === "error" ? "text-destructive" : r.outcome === "duplicate" ? "text-muted-foreground" : ""}>
              <span dir="auto">{r.name}</span>:{" "}
              {r.outcome === "stored" ? t("inbox.uploaded") : r.outcome === "duplicate" ? t("inbox.skipped") : t("inbox.failed")}
              {r.detail ? ` (${r.detail})` : ""}
            </li>
          ))}
        </ul>
      )}

      <div className="mt-8 rounded-lg border p-4">
        <div className="flex flex-wrap items-center gap-3">
          <Mail className="h-5 w-5 text-muted-foreground" aria-hidden />
          <div className="flex-1">
            <h2 className="text-base font-semibold">{t("inbox.emailTitle")}</h2>
            <p className="text-sm text-muted-foreground">{t("inbox.emailDesc")}</p>
          </div>
          {canWrite && (
            <Button type="button" variant="outline" disabled={checking} onClick={() => void onCheckEmail()}>
              {checking ? t("inbox.checking") : t("inbox.checkEmail")}
            </Button>
          )}
        </div>
        {emailResult && (
          <p role={emailResult.ok ? "status" : "alert"} className={`mt-3 text-sm ${emailResult.ok ? "" : "text-destructive"}`}>
            {emailResult.ok
              ? t("inbox.emailResult", {
                  checked: emailResult.summary.checked, newEmails: emailResult.summary.newEmails,
                  files: emailResult.summary.filesImported, duplicates: emailResult.summary.duplicates,
                  tasks: emailResult.summary.tasksCreated,
                }) + (emailResult.summary.failed
                  ? ` ${t("inbox.emailFailedSome", { failed: emailResult.summary.failed, errors: emailResult.summary.errors.join("; ") })}`
                  : "")
              : t("inbox.emailFailed", { error: emailResult.error })}
          </p>
        )}
        {(emails.data ?? []).length > 0 && (
          <div className="mt-3 rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("inbox.colEmail")}</TableHead>
                  <TableHead>{t("inbox.colReceived")}</TableHead>
                  <TableHead>{t("inbox.colFiles")}</TableHead>
                  <TableHead>{t("inbox.colResult")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {emails.data!.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell className="max-w-80">
                      <div className="truncate font-medium" dir="auto" title={m.subject ?? ""}>{m.subject ?? t("inbox.noSubject")}</div>
                      <div className="truncate text-xs text-muted-foreground" dir="auto" title={m.sender ?? ""}>{m.sender}</div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{m.received_at ? dateTime(m.received_at) : "—"}</TableCell>
                    <TableCell className="tabular-nums" dir="ltr">{m.imported_count} / {m.attachment_count}</TableCell>
                    <TableCell>
                      {m.status === "imported" && m.attachment_count > 0 && m.imported_count < m.attachment_count
                        && /already in the inbox/.test(m.note ?? "") ? (
                        // Same file as one received before: skipped so it isn't counted twice.
                        <>
                          <Badge variant="outline" title={m.note ?? ""}>{t("inbox.email.duplicate")}</Badge>
                          <div className="mt-1 max-w-56 text-xs text-muted-foreground">{t("inbox.email.duplicateHint")}</div>
                        </>
                      ) : (
                        <Badge variant={m.status === "failed" ? "destructive" : "secondary"} title={m.note ?? ""}>
                          {EMAIL_STATUS.includes(m.status) ? t(`inbox.email.${m.status}` as MessageKey) : m.status}
                        </Badge>
                      )}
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
            {reading ? t("inbox.reading", { name: reading }) : t("inbox.readingDone")}
          </div>
          {readLog.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-muted-foreground">
              {readLog.map((l, i) => <li key={i} dir="auto">{l}</li>)}
            </ul>
          )}
        </div>
      )}

      <div className="mt-8 flex flex-wrap items-center gap-2">
        <h2 className="flex-1 text-base font-semibold">{t("inbox.received")}</h2>
        {canWrite && (files.data ?? []).some((f) => f.status === "stored") && (
          <Button type="button" variant="outline" size="sm" disabled={!!reading} onClick={() => void readFiles()}>
            {t("inbox.readNew")}
          </Button>
        )}
      </div>
      {files.isLoading ? (
        <p className="mt-2 text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : files.error ? (
        <p role="alert" className="mt-2 text-sm text-destructive">{t("common.couldntLoad", { error: files.error.message })}</p>
      ) : (files.data ?? []).length === 0 ? (
        <div className="mt-2 rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">{t("inbox.noFiles")}</div>
      ) : (
        <div className="mt-2 rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("inbox.colFile")}</TableHead>
                <TableHead>{t("inbox.colSource")}</TableHead>
                <TableHead>{t("inbox.colReceived")}</TableHead>
                <TableHead>{t("inbox.colStatus")}</TableHead>
                <TableHead><span className="sr-only">{t("inbox.read")}</span></TableHead>
                <TableHead className="w-10"><span className="sr-only">{t("inbox.colFile")}</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {files.data!.map((f) => (
                <TableRow key={f.id}>
                  <TableCell className="max-w-72">
                    <div className="truncate" dir="auto" title={f.filename}>{f.filename}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      {f.full_snapshot && <Badge variant="outline">{t("inbox.fullBadge")}</Badge>}
                      {canWrite && (
                        <button type="button" className="text-xs text-muted-foreground underline disabled:opacity-50"
                          disabled={togglingFull === f.id} onClick={() => void toggleFull(f.id, !f.full_snapshot)}>
                          {f.full_snapshot ? t("inbox.unmarkFull") : t("inbox.markFull")}
                        </button>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>{t(`source.${f.source}`)}</TableCell>
                  <TableCell className="whitespace-nowrap">{dateTime(f.received_at)}</TableCell>
                  <TableCell>
                    <Badge variant={f.status === "failed" ? "destructive" : "secondary"} title={f.note ?? ""}>
                      {FILE_STATUS.includes(f.status) ? t(`fileStatus.${f.status}` as MessageKey) : f.status}
                    </Badge>
                    {f.note && f.status !== "stored" && (
                      <div className="mt-1 max-w-56 truncate text-xs text-muted-foreground" dir="auto" title={f.note}>{f.note}</div>
                    )}
                  </TableCell>
                  <TableCell>
                    {canWrite && (
                      <Button variant="ghost" size="sm" disabled={!!reading} onClick={() => void readFiles([f.id])}>
                        {f.status === "stored" ? t("inbox.read") : t("inbox.readAgain")}
                      </Button>
                    )}
                  </TableCell>
                  <TableCell>
                    <Button variant="ghost" size="icon" aria-label={t("inbox.download", { name: f.filename })}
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
      <p className="mt-3 text-xs text-muted-foreground">{t("inbox.footer")}</p>
    </PagePlaceholder>
  );
}
