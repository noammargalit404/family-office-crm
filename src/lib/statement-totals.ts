// Totals that a statement prints about itself, and the check of those totals against what was approved.
import { accountKey } from "./client-match";
import { ASSET_CLASSES, toNumber, type AssetClass, type ExtractedRecord, type TableTotal } from "./extraction";
import { normalizeName } from "./names";

export type StatementGroup = { name: string; asset_class: AssetClass; value: number | null; gain: number | null; return: number | null };
export type StatementTotal = {
  investor_name: string | null;
  account: string | null;
  currency: string | null;
  as_of_date: string | null;
  total: number | null;
  groups: StatementGroup[];
};

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Keeps only well-formed entries (from the AI or the database). Entries with neither a total nor groups are dropped. */
export function parseTotals(raw: unknown): StatementTotal[] {
  if (!Array.isArray(raw)) return [];
  const out: StatementTotal[] = [];
  for (const x of raw as unknown[]) {
    if (!x || typeof x !== "object") continue;
    const o = x as Record<string, unknown>;
    const day = str(o["as_of_date"]);
    const groups: StatementGroup[] = [];
    for (const g of Array.isArray(o["groups"]) ? (o["groups"] as unknown[]) : []) {
      if (!g || typeof g !== "object") continue;
      const q = g as Record<string, unknown>;
      const name = str(q["name"]);
      if (!name) continue;
      const cls = str(q["asset_class"]);
      groups.push({
        name, asset_class: cls && (ASSET_CLASSES as readonly string[]).includes(cls) ? (cls as AssetClass) : "unknown",
        value: toNumber(q["value"]), gain: toNumber(q["gain"]), return: toNumber(q["return"]),
      });
    }
    const total = toNumber(o["total"]);
    if (total === null && groups.length === 0) continue;
    out.push({
      investor_name: str(o["investor_name"]), account: str(o["account"]), currency: str(o["currency"])?.toUpperCase() ?? null,
      as_of_date: day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null, total, groups,
    });
  }
  return out;
}

export type CheckRow = {
  id: string;
  investor_name: string | null;
  admin_id: string | null;
  fund_name: string | null;
  isin: string | null;
  currency: string | null;
  nav: number | null;
  extracted_nav: number | null;
  status: string;
  notes: string[] | null;
};

export type StatementCheck = {
  total: number;
  approved: number;
  /** Holdings that the statement lists but that aren't counted, because ops haven't decided or rejected them. */
  waiting: CheckRow[];
  rejected: CheckRow[];
  /** Part of the total that no holding explains: something wasn't read, or a value was read wrong. */
  unexplained: number;
  ok: boolean;
};

/** Rounding on statements; anything larger is reported. */
export const tolerance = (total: number) => Math.max(5, Math.abs(total) * 0.0001);

const REPLACED = "replaced by a newer read of the same file";

/** The rows of a file that belong to one printed total: same account, else same name, else all when it is the only total. */
export function rowsOfTotal<T extends CheckRow>(t: StatementTotal, rows: T[], totalsInFile: number): T[] {
  const acc = accountKey(t.account);
  if (acc) {
    const same = rows.filter((r) => accountKey(r.admin_id) === acc);
    if (same.length) return same;
  }
  if (t.investor_name) {
    const key = normalizeName(t.investor_name).exactKey;
    const same = rows.filter((r) => r.investor_name && normalizeName(r.investor_name).exactKey === key);
    if (same.length) return same;
  }
  return totalsInFile === 1 ? rows : [];
}

/** A printed total can be compared only when every holding is in its currency; amounts in different currencies can't be added up. */
export const canCompare = (t: StatementTotal, rows: CheckRow[]) =>
  t.total !== null && new Set([t.currency, ...rows.map((r) => r.currency)].filter(Boolean)).size <= 1;

/** Compares a printed total with the file's holdings. A holding read twice is one holding; its best status counts. */
export function checkStatement(total: number, rows: CheckRow[]): StatementCheck {
  const rank = (s: string) => (s === "approved" ? 2 : s === "rejected" ? 0 : 1);
  const best = new Map<string, CheckRow>();
  for (const r of rows) {
    if (r.status === "rejected" && r.notes?.includes(REPLACED)) continue;
    const name = (r.fund_name ?? r.isin ?? r.id).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    const key = `${name}|${r.extracted_nav ?? r.nav ?? ""}`;
    const seen = best.get(key);
    if (!seen || rank(r.status) > rank(seen.status)) best.set(key, r);
  }
  const all = [...best.values()];
  const sum = (l: CheckRow[]) => l.reduce((a, r) => a + (r.nav ?? 0), 0);
  const approvedRows = all.filter((r) => rank(r.status) === 2);
  const waiting = all.filter((r) => rank(r.status) === 1);
  const rejected = all.filter((r) => rank(r.status) === 0);
  const approved = sum(approvedRows);
  if (Math.abs(total - approved) <= tolerance(total)) return { total, approved, waiting, rejected, unexplained: 0, ok: waiting.length === 0 };
  const rest = total - approved - sum(waiting) - sum(rejected);
  return { total, approved, waiting, rejected, unexplained: Math.abs(rest) <= tolerance(total) ? 0 : rest, ok: false };
}

export type TotalsFile = { id: string; filename: string; source: string; received_at: string; statement_totals: unknown };
export type NewestStatement = { file: TotalsFile; total: StatementTotal; totalsInFile: number };

/** The newest statement of each account (else of each name) and source. Older ones are history and aren't checked. */
export function newestStatements(files: TotalsFile[]): NewestStatement[] {
  const best = new Map<string, NewestStatement>();
  const when = (n: NewestStatement) => `${n.total.as_of_date ?? n.file.received_at.slice(0, 10)}|${n.file.received_at}`;
  for (const file of files) {
    const totals = parseTotals(file.statement_totals);
    totals.forEach((total, i) => {
      const who = accountKey(total.account) ?? (total.investor_name ? `name:${normalizeName(total.investor_name).exactKey}` : `file:${file.id}:${i}`);
      const n = { file, total, totalsInFile: totals.length };
      const key = `${file.source}|${who}|${total.currency ?? ""}`;
      const old = best.get(key);
      if (!old || when(old) < when(n)) best.set(key, n);
    });
  }
  return [...best.values()];
}

/**
 * Totals printed inside a list. A total after the rows of one client is that client's; a total over several clients
 * checks the whole list. When a total doesn't match the rows above it, those rows are marked for ops.
 */
export function totalsOfList(records: ExtractedRecord[], totals: TableTotal[]): StatementTotal[] {
  const who = (r: ExtractedRecord) => `${accountKey(r.admin_id) ?? r.investor_name ?? ""}|${r.currency ?? ""}`;
  const out: StatementTotal[] = [];
  let from = 0;
  for (const t of totals) {
    // No new rows since the last total: this one is about everything above it.
    const start = t.after > from ? from : 0;
    let part = records.slice(start, t.after);
    const add = (l: ExtractedRecord[]) => l.reduce((a, r) => a + (r.nav ?? 0), 0);
    // "Client totals, then a grand total" can also end with one last client without a total of its own.
    if (start > 0 && Math.abs(add(part) - t.value) > tolerance(t.value) && Math.abs(add(records.slice(0, t.after)) - t.value) <= tolerance(t.value)) {
      part = records.slice(0, t.after);
    }
    from = t.after;
    const first = part[0];
    if (!first || new Set(part.map((r) => r.currency)).size > 1) continue;
    if (Math.abs(add(part) - t.value) > tolerance(t.value)) {
      for (const r of part) { r.confidence = Math.min(r.confidence, 0.5); r.notes.push(`the holdings read add up to ${add(part)}, the file prints ${t.value}`); }
    }
    if (part.some((r) => who(r) !== who(first))) continue;
    const dates = part.map((r) => r.as_of_date).filter((d): d is string => !!d).sort();
    const entry = { investor_name: first.investor_name, account: first.admin_id, currency: first.currency, as_of_date: dates.at(-1) ?? null, total: t.value, groups: [] };
    // The same client can have a subtotal and then the file's total; the later one counts.
    const same = out.findIndex((x) => x.investor_name === entry.investor_name && accountKey(x.account) === accountKey(entry.account) && x.currency === entry.currency);
    if (same >= 0) out[same] = entry; else out.push(entry);
  }
  return out;
}
