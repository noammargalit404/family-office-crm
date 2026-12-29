// Shared extraction types and validation: whatever reads a file (table parser or AI),
// its output passes through validateRecord. Invalid values become null with a note; nothing is guessed.
import type { Database } from "@/integrations/supabase/types";

import type { Cell } from "./xlsx";

export type AssetClass = Database["public"]["Enums"]["asset_class"];
export const ASSET_CLASSES: AssetClass[] = ["bond", "structured_note", "fund_open", "fund_closed", "cash", "unknown"];

export type ExtractedRecord = {
  investor_name: string | null;
  fund_name: string | null;
  isin: string | null;
  admin_id: string | null;
  currency: string | null;
  as_of_date: string | null;
  nav: number | null;
  contributions_period: number | null;
  contributions_cumulative: number | null;
  distributions_period: number | null;
  distributions_cumulative: number | null;
  unfunded_commitment: number | null;
  /** Units held, as printed. */
  quantity: number | null;
  /** Price per unit, as printed (may be in another currency than the value). */
  unit_price: number | null;
  /** Gain or loss in the value's currency, as printed. */
  stated_gain: number | null;
  /** Return as printed, as a fraction (24.1% → 0.241). */
  stated_return: number | null;
  asset_class: AssetClass;
  confidence: number;
  source_snippet: string | null;
  notes: string[];
};

export const NUMBER_FIELDS = [
  "nav", "contributions_period", "contributions_cumulative", "distributions_period",
  "distributions_cumulative", "unfunded_commitment", "quantity", "unit_price", "stated_gain",
] as const;

/**
 * A printed percentage as a fraction: "+24.1%" → 0.241, "(3.5%)" → -0.035.
 * A number from a percent-formatted spreadsheet cell is already a fraction (0.241) and is kept;
 * a bare number above 1 (e.g. 24.1 in a "Return %" column) is read as percent.
 */
export function toFraction(v: unknown): number | null {
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return null;
    return Math.abs(v) > 1 ? v / 100 : v;
  }
  const n = toNumber(v);
  if (n === null) return null;
  if (String(v).includes("%")) return Number((n / 100).toPrecision(12));
  return Math.abs(n) > 1 ? n / 100 : n;
}

export function toNumber(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let s = String(v).trim();
  const negative = /^\(.*\)$/.test(s) || /^-/.test(s) || /-$/.test(s);
  s = s.replace(/[^\d.,]/g, "");
  if (!s) return null;
  // "1.234.567,89" (European) vs "1,234,567.89"
  if (/,\d{1,2}$/.test(s) && s.includes(".")) s = s.replace(/\./g, "").replace(",", ".");
  else if (/,\d{1,2}$/.test(s) && !s.includes(".") && (s.match(/,/g) ?? []).length === 1) s = s.replace(",", ".");
  else s = s.replace(/,/g, "");
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  return negative ? -Math.abs(n) : n;
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function iso(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  if (y < 1990 || y > 2100) return null;
  return dt.toISOString().slice(0, 10);
}

/** Dates: ISO, Excel serial numbers, and day-first (Israeli/European) numeric dates. */
export function toIsoDate(v: unknown): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const dt = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
    return dt.toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return iso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
  if (m) return iso(Number(m[3]), Number(m[2]), Number(m[1])); // day first
  m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\.?\s+(\d{4})$/);
  if (m) {
    const month = MONTHS[(m[2] ?? "").slice(0, 3).toLowerCase()];
    if (month !== undefined) return iso(Number(m[3]), month, Number(m[1]));
  }
  m = s.match(/^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/);
  if (m) {
    const month = MONTHS[(m[1] ?? "").slice(0, 3).toLowerCase()];
    if (month !== undefined) return iso(Number(m[3]), month, Number(m[2]));
  }
  return null;
}

/** ISIN check digit (Luhn over the letters-as-numbers expansion). */
export function isValidIsin(isin: string): boolean {
  if (!/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(isin)) return false;
  const digits = isin.split("").map((ch) => (/[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch)).join("");
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

export function validateRecord(raw: Record<string, unknown>, defaults: { confidence: number }): ExtractedRecord {
  const notes: string[] = Array.isArray(raw["notes"]) ? raw["notes"].map(String) : [];
  const str = (k: string) => {
    const v = raw[k];
    return v === null || v === undefined || String(v).trim() === "" ? null : String(v).trim();
  };
  let isin = str("isin")?.toUpperCase().replace(/\s/g, "") ?? null;
  if (isin && !isValidIsin(isin)) { notes.push(`invalid ISIN "${isin}" dropped`); isin = null; }
  let currency = str("currency")?.toUpperCase() ?? null;
  if (currency === "$") currency = "USD";
  if (currency === "₪" || currency === "NIS") currency = "ILS";
  if (currency === "€") currency = "EUR";
  if (currency && !/^[A-Z]{3}$/.test(currency)) { notes.push(`invalid currency "${currency}" dropped`); currency = null; }
  const as_of_date = toIsoDate(raw["as_of_date"]);
  if (raw["as_of_date"] && !as_of_date) notes.push(`unreadable date "${String(raw["as_of_date"])}"`);
  const nums = {} as Record<(typeof NUMBER_FIELDS)[number], number | null>;
  for (const k of NUMBER_FIELDS) {
    nums[k] = toNumber(raw[k]);
    if (raw[k] !== null && raw[k] !== undefined && raw[k] !== "" && nums[k] === null) notes.push(`unreadable ${k} "${String(raw[k])}"`);
  }
  const stated_return = toFraction(raw["stated_return"]);
  if (raw["stated_return"] !== null && raw["stated_return"] !== undefined && raw["stated_return"] !== "" && stated_return === null) {
    notes.push(`unreadable stated_return "${String(raw["stated_return"])}"`);
  }
  const cls = str("asset_class");
  const asset_class = (ASSET_CLASSES as string[]).includes(cls ?? "") ? (cls as AssetClass) : "unknown";
  const c = Number(raw["confidence"]);
  return {
    investor_name: str("investor_name"),
    fund_name: str("fund_name"),
    isin,
    admin_id: str("admin_id"),
    currency,
    as_of_date,
    ...nums,
    stated_return,
    asset_class,
    confidence: Number.isFinite(c) ? Math.min(1, Math.max(0, c)) : defaults.confidence,
    source_snippet: str("source_snippet")?.slice(0, 500) ?? null,
    notes,
  };
}

// ---------------- table files (CSV / Excel) ----------------

const ALIASES: Record<string, string[]> = {
  investor_name: ["investor", "investor name", "client", "client name", "account holder", "holder", "shareholder",
    "partner", "limited partner", "lp", "lp name", "beneficiary", "owner",
    "לקוח", "שם לקוח", "שם משקיע", "משקיע", "בעל חשבון", "בעל החשבון", "שם בעל החשבון"],
  fund_name: ["fund", "fund name", "security", "security name", "instrument", "instrument name", "description",
    "asset", "asset name", "holding", "investment", "name", "שם נכס", "שם קרן", "קרן", "נייר ערך", "שם נייר", "שם נייר ערך",
    "שם נייר הערך", "שם המוצר", "שם אגרת החוב", "שם הקרן", "שם הפיקדון", "שם הקרן הפיקדון", "product name", "bond name", "fund structure"],
  isin: ["isin", "isin code", "קוד isin", "מספר נייר", "מס נייר"],
  admin_id: ["administrator id", "admin id", "investor id", "account", "account number", "account no", "מספר חשבון"],
  currency: ["currency", "ccy", "cur", "base currency", "reporting currency", "מטבע", "מטבע דוח", "מטבע הדוח"],
  as_of_date: ["as of", "as of date", "valuation date", "statement date", "date", "nav date", "period end",
    "report date", "statement period", "תאריך", "תאריך שערוך", "תאריך דוח", "תאריך הדוח", "תאריך ערך"],
  nav: ["nav", "value", "market value", "valuation", "current value", "fair value", "ending balance", "closing balance",
    "capital account", "ending capital", "net asset value", "שווי", "שווי שוק", "שווי נקי", "שווי אחזקה", "יתרה"],
  contributions_period: ["contributions period", "contributions", "capital called", "contributions this period", "capital calls"],
  contributions_cumulative: ["contributions cumulative", "cumulative contributions", "paid in capital", "paid in",
    "total contributions", "contributions to date", "called to date",
    // securities and notes: what was paid for the holding
    "cost", "cost basis", "total cost", "book cost", "book value", "purchase cost", "purchase value", "amount invested",
    "invested", "invested amount", "investment amount", "עלות", "עלות מתואמת", "עלות רכישה", "שווי עלות", "סכום השקעה",
    "סכום מושקע", "סכום ההשקעה"],
  distributions_period: ["distributions period", "distributions", "distributions this period"],
  distributions_cumulative: ["distributions cumulative", "cumulative distributions", "total distributions", "distributions to date",
    "income received", "total income", "coupons received", "dividends received", "הכנסות שהתקבלו", "קופונים שהתקבלו"],
  unfunded_commitment: ["unfunded commitment", "unfunded", "remaining commitment", "uncalled commitment", "uncalled capital"],
  quantity: ["quantity", "qty", "units", "shares", "units shares", "nominal", "nominal value", "holdings quantity", "כמות", "יחידות",
    "כמות יחידות", "ערך נקוב", "ע נ"],
  unit_price: ["price", "unit price", "last price", "market price", "closing price", "nav per unit", "nav price", "שער", "מחיר",
    "שער אחרון", "שער נוכחי", "מחיר ליחידה"],
  stated_gain: ["gain loss", "gain/loss", "unrealized gain", "unrealised gain", "unrealized gain loss", "unrealized p l",
    "profit loss", "p l", "pnl", "רווח הפסד", "רווח/הפסד", "רווח והפסד", "רווח / הפסד", "רווח", "רווח הפסד צבור"],
  stated_return: ["return", "return %", "% return", "performance", "total return", "change %", "% change",
    "תשואה", "תשואה %", "% תשואה", "שינוי %", "% שינוי", "תשואה מצטברת", "תשואה משוקללת"],
  asset_class: ["asset class", "type", "instrument type", "security type", "asset type", "סוג נכס", "סוג", "סוג נייר"],
};

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const LOOKUP = new Map<string, string>();
for (const [field, names] of Object.entries(ALIASES)) for (const n of names) LOOKUP.set(norm(n), field);

/** The field a column title or label stands for. A currency in the title, as in "Market Value (USD)", is ignored. */
export const fieldOf = (title: unknown): string | null =>
  LOOKUP.get(norm(title)) ?? LOOKUP.get(norm(String(title ?? "").replace(/\(?\b(ILS|NIS|USD|EUR|GBP)\b\)?|ש["״]ח/g, ""))) ?? null;

export function mapAssetClass(text: unknown): AssetClass {
  const t = norm(text);
  if (!t) return "unknown";
  if (/structured|autocall|barrier|\bnote\b|מובנ/.test(t)) return "structured_note";
  if (/private|venture|\bpe\b|\bvc\b|real estate|closed|alternative|נדל|פרטי|הון סיכון/.test(t)) return "fund_closed";
  if (/cash|deposit|money market|מזומנ|מזומן|פיקדונ|פיקדון|עו"ש|עוש/.test(t)) return "cash";
  if (/bond|gov|corporate|treasury|debenture|אג|אגח|אג"ח/.test(t)) return "bond";
  if (/fund|etf|equity|stock|share|קרן|קרנות|מניה|מניות|תעודת סל/.test(t)) return "fund_open";
  return "unknown";
}

function findHeader(rows: Cell[][]): number {
  for (let i = 0; i < Math.min(rows.length, 50); i++) {
    const row = rows[i];
    if (!row) continue;
    const mapped = new Set(row.map((c) => LOOKUP.get(norm(c))).filter(Boolean));
    if (mapped.size >= 2 && mapped.has("nav")) return i;
  }
  return -1;
}

/**
 * Reads a statement-style table. Returns [] when no recognizable header row exists
 * (the caller then falls back to AI). Values above the header such as "Investor: X" apply to every row.
 */
/** A row label that says "total". "Total Return Fund" or "Total Stock Market ETF" is a holding, not a total. */
export function isTotalLabel(v: unknown): boolean {
  const t = norm(v);
  return /^(sub ?total|grand total|סה כ|סהכ|סך הכל|סיכום ביניים)(\s|$)/.test(t)
    || /^total(?! (return|world|stock|international|bond market|(us )?market(?! value)))(\s|$)/.test(t);
}

/** A total row: its amount, and how many holdings stood above it. */
export type TableTotal = { value: number; after: number };

/** Reads the first table of a list: one holding per row, for one client or for many. */
export function readTable(rows: Cell[][], isBankFeed: boolean): { records: ExtractedRecord[]; totals: TableTotal[] } {
  const totals: TableTotal[] = [];
  const out: ExtractedRecord[] = [];
  const h = findHeader(rows);
  const header = h < 0 ? undefined : rows[h];
  if (!header) return { records: out, totals };
  const cols = new Map<string, number>();
  header.forEach((c, j) => {
    const f = LOOKUP.get(norm(c));
    if (f && !cols.has(f)) cols.set(f, j);
  });
  const meta: Record<string, Cell> = {};
  for (const r of rows.slice(0, h)) {
    const cells = r.filter((c) => c !== null && c !== "");
    if (cells.length >= 2) {
      const f = LOOKUP.get(norm(cells[0]));
      const value = cells[1];
      if (f && value !== undefined && !(f in meta)) meta[f] = value;
    }
  }
  // Lists often print the client only on the first of its rows.
  let above: { investor_name: Cell; admin_id: Cell } | null = null;
  for (const r of rows.slice(h + 1)) {
    if (!r.length || r.every((c) => c === null || c === "")) {
      if (out.length) break; // end of this table / sheet
      continue;
    }
    const printed: Record<string, Cell> = {};
    for (const [f, j] of cols) {
      const value = r[j];
      if (value !== null && value !== undefined && value !== "") printed[f] = value;
    }
    const first = r.find((c) => c !== null && c !== "");
    if (isTotalLabel(first) || isTotalLabel(printed["fund_name"])) {
      const value = toNumber(printed["nav"]);
      if (value !== null) totals.push({ value, after: out.length });
      above = null;
      continue;
    }
    if (printed["nav"] === undefined && printed["fund_name"] === undefined) continue;
    let fromAbove = false;
    if (cols.has("investor_name")) {
      const name = printed["investor_name"];
      const account = printed["admin_id"];
      if (name !== undefined) above = { investor_name: name, admin_id: account ?? null };
      else if (above && (account === undefined || account === above.admin_id)) {
        printed["investor_name"] = above.investor_name;
        if (above.admin_id !== null) printed["admin_id"] = above.admin_id;
        // The account number on the row proves it is the same client; without it ops should look.
        fromAbove = account === undefined;
      }
    }
    const raw: Record<string, unknown> = { ...meta, ...printed };
    raw["asset_class"] = raw["asset_class"] !== undefined ? mapAssetClass(raw["asset_class"]) : isBankFeed ? "unknown" : "fund_closed";
    raw["source_snippet"] = r.filter((c) => c !== null && c !== "").join(" | ");
    const rec = validateRecord(raw, { confidence: fromAbove ? 0.5 : 1 });
    if (fromAbove) rec.notes.push("the client isn't printed on this row; taken from the row above");
    out.push(rec);
  }
  return { records: out, totals };
}

export const parseStatementTable = (rows: Cell[][], isBankFeed: boolean): ExtractedRecord[] => readTable(rows, isBankFeed).records;
