// CSV/TSV reader: detects the delimiter, handles quotes, strips a UTF-8 BOM.
import type { Cell } from "./xlsx";

export function decodeText(data: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data).replace(/^﻿/, "");
  } catch {
    try {
      return new TextDecoder("windows-1255").decode(data); // Hebrew Windows exports
    } catch {
      return new TextDecoder("latin1").decode(data);
    }
  }
}

function sniff(sample: string): string {
  const lines = sample.split(/\r?\n/).filter(Boolean).slice(0, 10);
  let best = ",";
  let bestScore = -1;
  for (const d of [",", ";", "\t", "|"]) {
    const counts = lines.map((l) => l.split(d).length - 1);
    const consistent = counts.length > 0 && counts.every((c) => c === counts[0]) ? 2 : 1;
    const score = (counts[0] ?? 0) * consistent;
    if (score > bestScore) { best = d; bestScore = score; }
  }
  return best;
}

export function parseCsv(text: string): Cell[][] {
  const d = sniff(text.slice(0, 4096));
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"' && cur === "") quoted = true;
    else if (ch === d) { row.push(cur); cur = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cur); rows.push(row); row = []; cur = "";
    } else cur += ch;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  return rows.map((r) => r.map((c) => (c.trim() === "" ? null : c.trim())));
}
