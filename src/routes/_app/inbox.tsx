import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download, Upload } from "lucide-react";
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

const STATUS_LABELS: Record<string, string> = {
  stored: "Stored",
  extracted: "Extracted",
  needs_ai: "Needs AI",
  failed: "Failed",
};

function InboxPage() {
  const { canWrite } = useAuth();
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<SourceKind | "auto">("auto");
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [results, setResults] = useState<UploadResult[]>([]);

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

      <h2 className="mt-8 text-base font-semibold">Received files</h2>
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
                <TableHead className="w-10"><span className="sr-only">Download</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {files.data!.map((f) => (
                <TableRow key={f.id}>
                  <TableCell className="max-w-72 truncate" dir="auto" title={f.filename}>{f.filename}</TableCell>
                  <TableCell>{SOURCE_LABELS[f.source]}</TableCell>
                  <TableCell className="whitespace-nowrap">{new Date(f.received_at).toLocaleString()}</TableCell>
                  <TableCell><Badge variant="secondary">{STATUS_LABELS[f.status] ?? f.status}</Badge></TableCell>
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
        Reading the files (extracting holdings into the Review queue) comes in the next step.
      </p>
    </PagePlaceholder>
  );
}
