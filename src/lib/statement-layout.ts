// Reads bank and fund statements by fixed rules, without AI: a PDF's text is put back into rows and columns
// from its position on the page, then every table that has known column titles is read. Nothing is guessed;
// what the rules don't recognise is left out, and the printed total shows when something is missing.
import { accountKey } from "./client-match";
import { fieldOf, mapAssetClass, toIsoDate, toNumber, validateRecord, type AssetClass, type ExtractedRecord } from "./extraction";
import { tolerance, type StatementGroup, type StatementTotal } from "./statement-totals";
import type { Cell } from "./xlsx";

/** One piece of text on a page. y grows upwards, as in PDF. */
export type TextItem = { x: number; y: number; w: number; h?: number; str: string };

const HEBREW = /[\u0590-\u05FF]/;
const LATIN = /[A-Za-z]/;
const MIRROR: Record<string, string> = { "(": ")", ")": "(", "[": "]", "]": "[" };
/** Space between two words of one cell is smaller than this; between two columns it is larger. */
const COLUMN_GAP = 6.5;
/** Lines closer than this may belong to one row whose text wraps. */
const WRAP_GAP = 15;

type Box = { x0: number; x1: number; text: string };
type Line = { y: number; cells: Box[] };

function cellText(items: TextItem[], rtlPage: boolean): string {
  const rtl = items.some((i) => HEBREW.test(i.str));
  let order = [...items].sort((a, b) => a.x - b.x);
  if (rtl) {
    order.reverse();
    // Neighbouring Latin words inside Hebrew text still run left to right.
    const fixed: TextItem[] = [];
    for (let i = 0; i < order.length;) {
      let j = i;
      while (j < order.length && LATIN.test(order[j]!.str)) j++;
      if (j > i) { fixed.push(...order.slice(i, j).reverse()); i = j; } else fixed.push(order[i++]!);
    }
    order = fixed;
  }
  let out = "";
  order.forEach((it, i) => {
    const prev = order[i - 1];
    const gap = prev ? Math.max(it.x - (prev.x + prev.w), prev.x - (it.x + it.w)) : 0;
    const s = rtl && MIRROR[it.str.trim()] ? MIRROR[it.str.trim()]! : it.str.trim();
    out += (prev && gap > 1.5 ? " " : "") + s;
  });
  out = out.replace(/\s+/g, " ").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")").trim();
  // The end of a wrapped "(No. 513842)" stands alone on its line, with the bracket on the other side.
  if (rtlPage && !rtl) out = out.replace(/^\(([^()]*)$/, "$1)");
  return out;
}

function toLines(items: TextItem[]): Line[] {
  const rtlPage = items.some((i) => HEBREW.test(i.str));
  const sorted = items.filter((i) => i.str.trim()).sort((a, b) => b.y - a.y);
  const groups: TextItem[][] = [];
  for (const it of sorted) {
    const last = groups.at(-1);
    if (last && Math.abs(last[0]!.y - it.y) <= 2.5) last.push(it);
    else groups.push([it]);
  }
  return groups.map((g) => {
    g.sort((a, b) => a.x - b.x);
    const cells: TextItem[][] = [];
    let end = -Infinity;
    for (const it of g) {
      if (it.x - end > Math.max(COLUMN_GAP, (it.h ?? 0) * 0.65) || !cells.length) cells.push([it]);
      else cells.at(-1)!.push(it);
      end = Math.max(end, it.x + it.w);
    }
    return { y: g[0]!.y, cells: cells.map((c) => ({ x0: c[0]!.x, x1: Math.max(...c.map((i) => i.x + i.w)), text: cellText(c, rtlPage) })) };
  });
}

const overlap = (a: { x0: number; x1: number }, b: { x0: number; x1: number }) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
const joinWrapped = (a: string, b: string) => (!a ? b : /[A-Za-z]-$/.test(a) ? a + b : `${a} ${b}`);

/** Stacks lines into columns by horizontal overlap (a column title can take two or three lines). */
function stack(lines: Line[]): Box[] {
  const cols: Box[] = [];
  for (const l of lines) {
    for (const c of l.cells) {
      const col = cols.find((k) => overlap(k, c) > 0);
      if (col) { col.text = joinWrapped(col.text, c.text); col.x0 = Math.min(col.x0, c.x0); col.x1 = Math.max(col.x1, c.x1); }
      else cols.push({ ...c });
    }
  }
  return cols.sort((a, b) => a.x0 - b.x0);
}

/** A value cell holds one amount, or says there is none. Other text, such as a "Page 1 of 2" footer, is not a value. */
function isValue(c: Cell | undefined): boolean {
  if (typeof c === "number") return true;
  const t = String(c ?? "").replace(/₪|€|£|\$|ש["״]ח|\b(ILS|NIS|USD|EUR|GBP)\b/gi, "").trim();
  return /^[(+\-−\s]*\d[\d.,]*[)\-\s]*$/.test(t) || /^(n\/?a|[—–-])$/i.test(t);
}

type Kind = "holdings" | "groups";
const GROUP_TITLE = /^(אפיק השקעה|אפיק|קבוצת נכסים|asset class|asset type|asset category|category|investment type)$/;

function headerOf(titles: string[]): { kind: Kind; cols: Map<string, number> } | null {
  const cols = new Map<string, number>();
  let group = -1;
  titles.forEach((t, i) => {
    const f = fieldOf(t);
    if (f && !cols.has(f)) cols.set(f, i);
    if (GROUP_TITLE.test(t.toLowerCase().trim())) group = i;
  });
  if (!cols.has("nav") || cols.size + (group >= 0 ? 1 : 0) < 2) return null;
  if (cols.has("fund_name") || cols.has("isin")) return { kind: "holdings", cols };
  if (group < 0) return null;
  cols.set("group", group);
  return { kind: "groups", cols };
}

/** Rows of a PDF: table rows are lined up under their column titles; an empty row ends a table. */
export function pagesToRows(pages: TextItem[][]): Cell[][] {
  const rows: Cell[][] = [];
  for (const page of pages) {
    const lines = toLines(page);
    let table: Box[] | null = null;
    let nav = -1;
    for (let i = 0; i < lines.length;) {
      let best: { k: number; size: number } | null = null;
      for (let k = 1; k <= 3 && i + k <= lines.length; k++) {
        if (k > 1 && lines[i + k - 2]!.y - lines[i + k - 1]!.y > WRAP_GAP) break;
        const h = headerOf(stack(lines.slice(i, i + k)).map((b) => b.text));
        if (h && (!best || h.cols.size > best.size)) best = { k, size: h.cols.size };
      }
      if (best) {
        if (table) rows.push([]);
        let k = best.k;
        // The rest of a wrapped title, such as "(₪)" under "Market value": still no number in the value column.
        while (i + k < lines.length && lines[i + k - 1]!.y - lines[i + k]!.y <= WRAP_GAP
          && !lines[i + k]!.cells.some((c) => /\d/.test(c.text)) && headerOf(stack(lines.slice(i, i + k + 1)).map((b) => b.text))) k++;
        table = stack(lines.slice(i, i + k));
        nav = headerOf(table.map((b) => b.text))!.cols.get("nav")!;
        rows.push(table.map((b) => b.text));
        i += k;
        continue;
      }
      const line = lines[i]!;
      if (table) {
        const cols = table;
        const place = (l: Line, into: string[]) => {
          for (const c of l.cells) {
            let to = 0;
            cols.forEach((b, j) => { if (overlap(b, c) > overlap(cols[to]!, c)) to = j; });
            into[to] = joinWrapped(into[to]!, c.text);
          }
          return into;
        };
        const empty = () => cols.map(() => "");
        const hasValue = (l: Line | undefined) => !!l && isValue(place(l, empty())[nav]);
        const gap = (a: number) => (lines[a] && lines[a + 1] ? lines[a]!.y - lines[a + 1]!.y : Infinity);
        const row = place(line, empty());
        // Text above its value: the value stands in the middle of a row that takes two or three lines.
        let from = i;
        while (!hasValue(lines[from]) && from < i + 2 && gap(from) <= WRAP_GAP) from++;
        if (hasValue(lines[from])) {
          for (let k = i + 1; k <= from; k++) place(lines[k]!, row);
          // Wrapped lines below belong to this row, unless they stand closer to the next line with a value.
          let j = from + 1;
          while (j < lines.length && gap(j - 1) <= WRAP_GAP && !hasValue(lines[j]) && !(hasValue(lines[j + 1]) && gap(j) < gap(j - 1))) place(lines[j++]!, row);
          rows.push(row.map((c) => c || null));
          i = j;
          continue;
        }
        table = null;
        rows.push([]);
      }
      const cells = line.cells.map((c) => c.text);
      rows.push(cells.some((c) => HEBREW.test(c)) ? cells.reverse() : cells);
      i++;
    }
    rows.push([]);
  }
  return rows;
}

// "Total Return Fund" or "Total Stock Market ETF" is a holding, not a total.
const TOTAL_LABEL = /^(total(?!\s+(return|world|stock|international|bond market|(us\s+)?market(?!\s+value)))|grand total|סה["״']{0,2}כ|סך הכל)(\s|$|:)/i;
const SUBTOTAL_LABEL = /^(sub-?total|סיכום ביניים)/i;
const DATES = /\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|[A-Za-z]{3,9}\.? \d{1,2},? \d{4}|\d{1,2} [A-Za-z]{3,9}\.? \d{4}/g;

/** The last date in a text, so a period "1 Nov – 30 Nov" gives its end. */
const lastDate = (v: Cell): string | null =>
  typeof v === "string" ? (v.match(DATES) ?? []).map((d) => toIsoDate(d)).filter((d): d is string => d !== null).at(-1) ?? null : toIsoDate(v);

export function currencyIn(v: unknown): string | null {
  const s = String(v ?? "");
  if (/₪|שקל|ש["״]ח|\b(ILS|NIS)\b/.test(s)) return "ILS";
  if (/€|אירו|\bEUR\b/.test(s)) return "EUR";
  if (/£|\bGBP\b/.test(s)) return "GBP";
  if (/\$|דולר|\bUSD\b/.test(s)) return "USD";
  return s.match(/^\s*([A-Z]{3})\s*$/)?.[1] ?? null;
}

type Meta = { investor_name: string | null; admin_id: string | null; currency: string | null; as_of_date: string | null };
type Draft = Meta & { records: ExtractedRecord[]; groups: StatementGroup[]; total: number | null; sums: number[]; tables: number; readAtTotal: number };

/** Kind of vehicle printed before the name in a "Fund Structure" column, e.g. "Closed-End Bond Fund (CEF)". */
const VEHICLE = /^((open-end|closed-end|target-maturity|exchange-\s?traded|bond|equity|mutual|fund|\(etf\)|\(cef\))\s+)+/i;

function holdingName(text: string, vehicleColumn: boolean): { name: string; cls: AssetClass | null; isin: string | null } {
  const isin = text.match(/ISIN:?\s*([A-Z]{2}[A-Z0-9]{9}\d)/)?.[1] ?? null;
  let name = text.replace(/\s*\(\s*ISIN:?[^)]*\)/i, "").trim();
  let cls: AssetClass | null = null;
  const vehicle = vehicleColumn ? name.match(VEHICLE)?.[0] : undefined;
  if (vehicle && vehicle.length < name.length) {
    cls = /closed-end/i.test(vehicle) ? "fund_closed" : "fund_open";
    name = name.slice(vehicle.length).trim();
  }
  // In right-to-left files the full stop of "Apple Inc." lands in front.
  if (/^\.[A-Za-z]/.test(name)) name = `${name.slice(1)}.`;
  return { name, cls, isin };
}

/**
 * Reads every known table in the rows (from a PDF, or a spreadsheet with several tables), per client account.
 * Returns no records when no holdings table is recognised.
 */
export function parseStatement(rows: Cell[][]): { records: ExtractedRecord[]; totals: StatementTotal[]; tables: number } {
  const fresh = (): Draft => ({
    investor_name: null, admin_id: null, currency: null, as_of_date: null, records: [], groups: [], total: null, sums: [], tables: 0, readAtTotal: -1,
  });
  const drafts: Draft[] = [fresh()];
  const cur = () => drafts.at(-1)!;
  let table: ReturnType<typeof headerOf> = null;
  let titles: Cell[] = [];
  let title: string | null = null;
  let seen = 0;

  const setMeta = (label: unknown, value: Cell | undefined): boolean => {
    const field = fieldOf(label);
    if (value === undefined || value === null || value === "") return false;
    if (field !== "investor_name" && field !== "admin_id" && field !== "currency" && field !== "as_of_date") return false;
    const v = field === "as_of_date" ? lastDate(value) : field === "currency" ? currencyIn(value) : String(value).trim();
    if (v === null) return false;
    // Details that come after a table open the next account's statement.
    if (cur().tables > 0) drafts.push(fresh());
    cur()[field] ??= v;
    return true;
  };

  rows.forEach((r, at) => {
    const filled = r.filter((c) => c !== null && c !== "");
    if (!filled.length) {
      if (seen > 0) table = null;
      return;
    }
    const header = headerOf(r.map((c) => String(c ?? "")));
    if (header) {
      table = header;
      titles = r;
      seen = 0;
      cur().tables++;
      return;
    }
    const value = table ? r[table.cols.get("nav")!] : null;
    if (table && isValue(value)) {
      seen++;
      const get = (f: string) => { const i = table!.cols.get(f); return i === undefined ? null : r[i] ?? null; };
      const label = String(get("fund_name") ?? get("group") ?? filled[0]);
      const ccy = currencyIn(get("currency")) ?? currencyIn(value) ?? currencyIn(titles[table.cols.get("nav")!]);
      if (SUBTOTAL_LABEL.test(label)) return;
      const draft = cur();
      const add = (raw: Record<string, unknown>) => draft.records.push(validateRecord({
        investor_name: get("investor_name"), admin_id: get("admin_id"), as_of_date: get("as_of_date"), currency: ccy, ...raw,
        source_snippet: filled.join(" | "),
      }, { confidence: 1 }));
      const totalLabel = filled.map(String).find((c) => TOTAL_LABEL.test(c));
      if (totalLabel !== undefined) {
        const n = toNumber(value);
        if (table.kind === "groups") draft.total = n;
        else if (n !== null) draft.sums.push(n);
        // "Total … Cash: $12,435": cash that is part of the total but has no row of its own.
        const cash = filled.map((c) => String(c).match(/^(?:cash|מזומן):\s*(.*\d.*)$/i)?.[1]).find(Boolean);
        if (cash) add({ fund_name: /sweep/i.test(filled.join(" ")) ? "Cash Sweep" : "Cash", nav: cash, asset_class: "cash" });
        draft.readAtTotal = draft.records.length;
        return;
      }
      if (table.kind === "groups") {
        const ret = get("stated_return");
        draft.groups.push({
          name: label, asset_class: mapAssetClass(label), value: toNumber(value), gain: toNumber(get("stated_gain")),
          return: validateRecord({ stated_return: ret }, { confidence: 1 }).stated_return,
        });
        return;
      }
      const vehicleColumn = /structure/i.test(String(titles[table.cols.get("fund_name") ?? -1] ?? ""));
      const h = holdingName(String(get("fund_name") ?? ""), vehicleColumn);
      const own = get("asset_class");
      const raw: Record<string, unknown> = { fund_name: h.name, nav: value, isin: get("isin") ?? h.isin };
      for (const f of table.cols.keys()) if (!(f in raw) && !["investor_name", "admin_id", "as_of_date", "currency", "group", "asset_class"].includes(f)) raw[f] = get(f);
      raw["asset_class"] = h.cls ?? (own !== null ? mapAssetClass(own) : title ? mapAssetClass(title) : "unknown");
      add(raw);
      return;
    }

    table = null;
    let meta = false;
    filled.forEach((c, i) => {
      for (const part of String(c).split("|")) {
        const m = part.match(/^([^:]+):\s*(.+)$/);
        if (!m) continue;
        let v = m[2]!;
        // A period that wraps at any point: "Nov 01, 2026 – Nov" / "30, 2026".
        const below = String(rows[at + 1]?.filter((x) => x !== null && x !== "").at(-1) ?? "");
        if (/\d{4}\s*[–-]/.test(v) && below.length <= 14) v += ` ${below}`;
        meta = setMeta(m[1], v) || meta;
      }
      const next = filled[i + 1];
      if (next !== undefined && !/:\s*\S/.test(String(c))) meta = setMeta(String(c).replace(/:\s*$/, ""), next) || meta;
    });
    if (!meta && filled.length === 1) title = String(filled[0]);
  });

  // The same account can come in parts (one per page); each part keeps what the others are missing.
  const merged = new Map<string, Draft>();
  for (const d of drafts) {
    if (!d.records.length && !d.groups.length && d.total === null) continue;
    const key = accountKey(d.admin_id) ?? d.investor_name ?? "";
    const into = key ? merged.get(key) : undefined;
    if (!into) { merged.set(key || `#${merged.size}`, d); continue; }
    for (const f of ["investor_name", "admin_id", "currency", "as_of_date"] as const) into[f] ??= d[f];
    into.readAtTotal = d.readAtTotal < 0 ? into.readAtTotal : into.records.length + d.readAtTotal;
    into.records.push(...d.records);
    into.groups.push(...d.groups);
    into.sums.push(...d.sums);
    into.total ??= d.total;
  }

  const records: ExtractedRecord[] = [];
  const totals: StatementTotal[] = [];
  let tables = 0;
  for (const d of merged.values()) {
    tables += d.tables;
    const list = d.records.map((x) => ({
      ...x, investor_name: x.investor_name ?? d.investor_name, admin_id: x.admin_id ?? d.admin_id,
      currency: x.currency ?? d.currency, as_of_date: x.as_of_date ?? d.as_of_date,
    }));
    // Without a summary table, a holdings total is the statement's only when it is the single one and stands at the end.
    const total = d.total ?? (d.sums.length === 1 && (d.tables === 1 || d.readAtTotal === d.records.length) ? d.sums[0]! : null);
    const sum = list.reduce((a, x) => a + (x.nav ?? 0), 0);
    const oneCurrency = new Set(list.map((x) => x.currency)).size === 1;
    if (total !== null && oneCurrency && Math.abs(sum - total) > tolerance(total)) {
      for (const x of list) { x.confidence = 0.5; x.notes.push(`the holdings read add up to ${sum}, the statement prints ${total}`); }
    }
    records.push(...list);
    if (total !== null || d.groups.length) {
      totals.push({
        investor_name: d.investor_name ?? list[0]?.investor_name ?? null, account: d.admin_id ?? list[0]?.admin_id ?? null,
        currency: d.currency ?? list[0]?.currency ?? null, as_of_date: d.as_of_date ?? list[0]?.as_of_date ?? null, total, groups: d.groups,
      });
    }
  }
  return { records, totals, tables };
}
