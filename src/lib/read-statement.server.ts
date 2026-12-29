// Server only: reads one stored file into holdings_records for ops review.
// PDF, Excel and CSV are read inside the app by fixed rules (statement-layout.ts, extraction.ts).
// Outside AI is off: a file goes to the AI gateway only when the server setting AI_READING is "on"
// and the rules don't know its layout. Every value is validated; nothing is guessed.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database, Json } from "@/integrations/supabase/types";
import { decodeText, parseCsv } from "@/lib/csv";
import {
  ASSET_CLASSES, validateRecord, readTable, type AssetClass, type ExtractedRecord,
} from "@/lib/extraction";
import { MATCH_FLAGS, accountKey, decideClient, notAccountScope } from "@/lib/client-match";
import { normalizeName } from "@/lib/names";
import { allPages, forKeys } from "@/lib/db-pages";
import { pickPrevious } from "@/lib/previous-value";
import { jumpFlag } from "@/lib/review-rules";
import { investedScope, valueScope } from "@/lib/review-scope";
import { pdfPages } from "@/lib/pdf-text.server";
import { pagesToRows, parseStatement } from "@/lib/statement-layout";
import { readXlsx, type Cell } from "@/lib/xlsx";
import { linkMap, rawHoldingKey } from "@/lib/holding-links";
import { parseTotals, totalsOfList, type StatementTotal } from "@/lib/statement-totals";

type Db = SupabaseClient<Database>;

const AI_URL = "https://ai.gateway.lovable.dev/v1/chat/completions";
const AI_MODEL = "google/gemini-3.8-flash";
const MAX_AI_BYTES = 20 * 1024 * 1024;
const STRUCTURED_NOTE_WORDS = /barrier|autocall|auto-call|reverse convertible|(equity|index)[- ]linked|yield note|structured|\bnote\b/i;

export type ReadResult = { rawFileId: string; filename: string; ok: boolean; records: number; method?: "table" | "ai"; error?: string; code?: ReadErrorCode };

/** Reasons the app itself can explain (translated in the inbox). */
export type ReadErrorCode = "layout_unknown" | "scanned";
class ReadError extends Error {
  constructor(readonly code: ReadErrorCode, message: string) { super(message); }
}
const aiAllowed = () => process.env["AI_READING"] === "on";
const layoutUnknown = () => new ReadError("layout_unknown", "The app doesn't know this file's layout yet. Nothing was sent to outside AI.");

// ---------------- AI ----------------

const FIELD_SCHEMA = {
  investor_name: { type: ["string", "null"], description: "Investor / client / account holder exactly as written" },
  fund_name: { type: ["string", "null"], description: "Fund, security or instrument name" },
  isin: { type: ["string", "null"] },
  admin_id: { type: ["string", "null"], description: "The client's own account or investor number as printed; never a security number, ticker or ISIN" },
  currency: { type: ["string", "null"], description: "ISO 4217 code, e.g. USD" },
  as_of_date: { type: ["string", "null"], description: "Valuation / statement date, YYYY-MM-DD" },
  nav: { type: ["number", "null"], description: "Current valuation (NAV / market value / capital account)" },
  contributions_period: { type: ["number", "null"] },
  contributions_cumulative: { type: ["number", "null"] },
  distributions_period: { type: ["number", "null"] },
  distributions_cumulative: { type: ["number", "null"] },
  unfunded_commitment: { type: ["number", "null"] },
  quantity: { type: ["number", "null"], description: "Units / shares / nominal held, as printed" },
  unit_price: { type: ["number", "null"], description: "Price per unit, as printed" },
  stated_gain: { type: ["number", "null"], description: "Gain or loss amount as printed, in the same currency as nav; negative for a loss" },
  stated_return: { type: ["number", "null"], description: "Return as printed, as a fraction: 24.1% is 0.241, -3.5% is -0.035" },
  asset_class: { type: "string", enum: ASSET_CLASSES },
  confidence: { type: "number", description: "0 to 1: how sure you are this row is read correctly" },
  source_snippet: { type: ["string", "null"], description: "The short text the numbers were read from" },
} as const;

const nullable = (type: string, description?: string) => ({ type: [type, "null"], ...(description ? { description } : {}) });
const object = (properties: Record<string, unknown>) =>
  ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

/** Totals the document prints about itself; used to check that every holding was read and approved. */
const TOTALS_SCHEMA = {
  type: "array",
  items: object({
    investor_name: nullable("string"),
    account: nullable("string", "The client's account number as printed"),
    currency: nullable("string", "ISO 4217 code"),
    as_of_date: nullable("string", "Statement date, YYYY-MM-DD"),
    total: nullable("number", "Total portfolio / account value as printed, including cash"),
    groups: {
      type: "array",
      items: object({
        name: { type: "string", description: "Group name as printed, e.g. Equities" },
        asset_class: { type: "string", enum: ASSET_CLASSES },
        value: nullable("number", "Group market value as printed"),
        gain: nullable("number", "Accumulated gain or loss of the group as printed; negative for a loss"),
        return: nullable("number", "Return of the group as printed, as a fraction: 15.7% is 0.157"),
      }),
    },
  }),
};

const TOTALS_RULES = `- totals: one entry per client account (a document can hold several). Copy the total portfolio value and the
  per-group summary (equities, bonds, structured notes, cash...) exactly as printed. Never add numbers up yourself:
  when the document prints no total, use null, and when it prints no group summary, use an empty list.
  Group asset_class: fund_open for equities and listed funds, unknown when a group mixes types.`;

const PROMPT = `You read financial statements for a family office (fund administrator statements, capital account
statements, bank/custodian holdings reports, structured note valuations). Extract one record per investor + holding.
Rules:
- Use null for anything the document does not state. Never guess, estimate or calculate a value.
- Copy names exactly as written (keep Hebrew as Hebrew).
- Dates as YYYY-MM-DD. Numbers as plain numbers without separators; negative numbers in parentheses are negative.
- nav is the current valuation of the holding for that investor, not a fund total or a per-unit price.
- asset_class: bond, structured_note (barrier/autocallable/linked/yield notes), fund_open, fund_closed
  (private equity, venture, real estate, private credit), cash, or unknown.
- contributions_cumulative is the total amount the investor has put in: paid-in capital for funds, or the
  purchase cost / cost basis for securities and notes. distributions_cumulative is the total paid back to date
  (distributions, coupons, dividends). Only fill them when the document states them.
- quantity, unit_price, stated_gain and stated_return: copy them only when the document prints them for that
  holding. stated_return is a return or change %, never a bond's yield to maturity. If the document says the
  return covers a period (e.g. year to date), add a note saying so.
- Skip subtotal and total rows.
- confidence: lower it when a value was hard to read or ambiguous.
${TOTALS_RULES}`;

const TOTALS_PROMPT = `You read financial statements. Return only the totals the document prints about itself.
Numbers as plain numbers without separators; copy names as written (keep Hebrew as Hebrew).
${TOTALS_RULES}`;

type AiAnswer = { records: ExtractedRecord[]; totals: StatementTotal[] };

async function callAi(content: unknown[], totalsOnly = false): Promise<AiAnswer> {
  const key = process.env["LOVABLE_API_KEY"];
  if (!key) throw new Error("AI is not configured (LOVABLE_API_KEY missing)");
  const res = await fetch(AI_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: AI_MODEL,
      messages: [{ role: "system", content: totalsOnly ? TOTALS_PROMPT : PROMPT }, { role: "user", content }],
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "statement_records",
          strict: true,
          schema: object(totalsOnly
            ? { totals: TOTALS_SCHEMA }
            : { records: { type: "array", items: object(FIELD_SCHEMA) }, totals: TOTALS_SCHEMA }),
        },
      },
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    if (res.status === 429) throw new Error("AI is busy (rate limited). Try again in a minute.");
    if (res.status === 402) throw new Error("AI credits are used up for this workspace.");
    throw new Error(`AI request failed (${res.status}): ${body.slice(0, 300)}`);
  }
  const json = (await res.json()) as { choices?: { message?: { content?: string } }[] };
  const text = json.choices?.[0]?.message?.content;
  if (!text) throw new Error("AI returned no content");
  let parsed: { records?: Record<string, unknown>[]; totals?: unknown };
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("AI returned invalid JSON");
  }
  const records = (parsed.records ?? []).map((r) => {
    const v = validateRecord(r, { confidence: 0.5 });
    v.notes.unshift("read by AI");
    return v;
  });
  return { records, totals: parseTotals(parsed.totals) };
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function rowsToText(rows: Cell[][]): string {
  return rows.map((r) => r.map((c) => (c === null ? "" : String(c))).join(" | ")).join("\n").slice(0, 200_000);
}

// ---------------- reading ----------------

async function extract(filename: string, bytes: Uint8Array, isBankFeed: boolean, totalsOnly = false): Promise<AiAnswer & { method: "table" | "ai" }> {
  const lower = filename.toLowerCase();
  const ask = totalsOnly ? "Return the printed totals." : "Extract every holding record.";
  if (lower.endsWith(".pdf")) {
    if (bytes.length > MAX_AI_BYTES) throw new Error("PDF is too large to read (over 20 MB)");
    // The PDF library takes over the bytes it is given, so it gets a copy.
    const pages = await pdfPages(bytes.slice());
    const scanned = pages.every((p) => p.length === 0);
    const read = parseStatement(pagesToRows(pages));
    if (read.records.length) return { method: "table", records: read.records, totals: read.totals };
    if (!aiAllowed()) {
      throw scanned ? new ReadError("scanned", "This PDF is a scanned picture without text. Nothing was sent to outside AI.") : layoutUnknown();
    }
    return {
      method: "ai",
      ...(await callAi([
        { type: "text", text: `File name: ${filename}. ${ask}` },
        { type: "image_url", image_url: { url: `data:application/pdf;base64,${toBase64(bytes)}` } },
      ], totalsOnly)),
    };
  }
  let rows: Cell[][];
  if (lower.endsWith(".xlsx") || lower.endsWith(".xlsm")) rows = await readXlsx(bytes);
  else if (lower.endsWith(".csv") || lower.endsWith(".tsv")) rows = parseCsv(decodeText(bytes));
  else if (lower.endsWith(".xls")) throw new Error("Old .xls format can't be read. Save it as .xlsx and upload again.");
  else throw new Error("Unsupported file type");

  // A report with several tables (stocks, bonds, notes...); a plain list has one.
  const statement = parseStatement(rows);
  if (statement.tables > 1 && statement.records.length) return { method: "table", records: statement.records, totals: statement.totals };
  // Empty lines inside a CSV list don't end it. (In Excel an empty row here means the next sheet.)
  const list = readTable(/\.[ct]sv$/.test(lower) ? rows.filter((r) => r.some((c) => c !== null && c !== "")) : rows, isBankFeed);
  if (list.records.length) return { method: "table", records: list.records, totals: totalsOfList(list.records, list.totals) };
  if (statement.records.length) return { method: "table", records: statement.records, totals: statement.totals };
  if (!aiAllowed()) throw layoutUnknown();
  return {
    method: "ai",
    ...(await callAi([{ type: "text", text: `File name: ${filename}. ${ask} Spreadsheet contents (cells separated by |):\n\n${rowsToText(rows)}` }], totalsOnly)),
  };
}

/** Reads only the printed totals of a file that was read before totals were kept. Its holdings are not touched. */
export async function readFileTotals(db: Db, rawFileId: string): Promise<{ totals: number }> {
  const { data: file, error } = await db.from("raw_files").select("filename, source, storage_path").eq("id", rawFileId).single();
  if (error) throw error;
  const dl = await db.storage.from("raw-files").download(file.storage_path);
  if (dl.error) throw dl.error;
  let totals: StatementTotal[] = [];
  try {
    ({ totals } = await extract(file.filename, new Uint8Array(await dl.data.arrayBuffer()), file.source === "sanapir", true));
  } catch (e) {
    // A layout the rules don't know has no totals to compare; it is listed as such instead of being tried again.
    if (!(e instanceof ReadError)) throw e;
  }
  const { error: saveError } = await db.from("raw_files").update({ statement_totals: totals as unknown as Json }).eq("id", rawFileId);
  if (saveError) throw saveError;
  return { totals: totals.length };
}

function staleAfterDays(source: string): number {
  return source === "sanapir" ? 5 : 120;
}

/**
 * Matches statements to clients by confirmed name plus account number (rules in client-match.ts).
 * Everything is loaded for the whole file at once, so a file with hundreds of clients needs few requests.
 */
async function matchClients(db: Db, records: ExtractedRecord[]) {
  const nameKeyOf = (r: ExtractedRecord) => (r.investor_name ? normalizeName(r.investor_name).exactKey : null);
  const named = [...new Set(records.map(nameKeyOf).filter((k): k is string => !!k))];
  const aliases = await forKeys(named, (part) => allPages((a, b) => db
    .from("entity_aliases").select("entity_id, alias_key").in("alias_key", part).eq("status", "confirmed").order("id").range(a, b)));
  const candidatesOf = new Map<string, string[]>();
  for (const a of aliases) {
    const l = candidatesOf.get(a.alias_key) ?? [];
    if (!l.includes(a.entity_id)) l.push(a.entity_id);
    candidatesOf.set(a.alias_key, l);
  }
  const ids = [...new Set([...candidatesOf.values()].flat())];
  // What these clients hold today: tells their accounts apart, and gives the previous values.
  const positions = await forKeys(ids, (part) => allPages((a, b) => db.from("current_positions")
    .select("entity_id, admin_id, isin, fund_name, nav, currency, as_of_date").in("entity_id", part).order("id").range(a, b)));
  const accountsOf = new Map<string, Set<string>>();
  const add = (id: string, key: string | null) => {
    if (key) accountsOf.set(id, (accountsOf.get(id) ?? new Set<string>()).add(key));
  };
  for (const h of positions) if (h.entity_id) add(h.entity_id, accountKey(h.admin_id));
  const decided = await forKeys(ids, (part) => allPages((a, b) => db.from("corrections").select("scope_key, corrected_value")
    .eq("stage", "entity_match").eq("status", "active").in("corrected_value", part).order("id").range(a, b)));
  for (const d of decided) if (d.scope_key.startsWith("account:")) add(String(d.corrected_value), d.scope_key.slice("account:".length));

  const pairs = records.flatMap((r) => {
    const account = accountKey(r.admin_id);
    return account ? (candidatesOf.get(nameKeyOf(r) ?? "") ?? []).map((id) => notAccountScope(account, id)) : [];
  });
  const refused = new Set((await forKeys(pairs, (part) => allPages((a, b) => db.from("corrections").select("scope_key")
    .eq("stage", "entity_match").eq("status", "active").in("scope_key", part).order("id").range(a, b)))).map((n) => n.scope_key));

  const matches = records.map((r): ReturnType<typeof decideClient> => {
    const nameKey = nameKeyOf(r);
    if (!nameKey) return { entityId: null, reason: "unknown" };
    const candidates = candidatesOf.get(nameKey) ?? [];
    const account = accountKey(r.admin_id);
    const notThese = new Set(account ? candidates.filter((id) => refused.has(notAccountScope(account, id))) : []);
    return decideClient({ candidates, account, accountsOf: account ? accountsOf : new Map(), notThese });
  });

  const byHolding = new Map<string, typeof positions>();
  const holdingKeys = (h: { isin: string | null; fund_name: string | null }) => [h.isin ? `isin:${h.isin}` : null, h.fund_name ? `name:${h.fund_name}` : null];
  for (const h of [...positions].sort((a, b) => (b.as_of_date ?? "").localeCompare(a.as_of_date ?? ""))) {
    for (const k of holdingKeys(h)) if (k && h.nav !== null) byHolding.set(`${h.entity_id}|${k}`, [...(byHolding.get(`${h.entity_id}|${k}`) ?? []), h]);
  }
  const previous = (entityId: string, r: ExtractedRecord) => {
    const key = holdingKeys(r).find(Boolean);
    return key ? pickPrevious(byHolding.get(`${entityId}|${key}`) ?? [], r.admin_id) : null;
  };
  return { matches, previous };
}

/** Reads up to `limit` files that are stored but not read yet, oldest first. Used by the hourly job. */
export async function readStoredFiles(db: Db, limit: number): Promise<{ read: number; failed: number; moreWaiting: boolean }> {
  const { data, error } = await db.from("raw_files").select("id").eq("status", "stored")
    .order("created_at", { ascending: true }).limit(limit + 1);
  if (error) throw error;
  const batch = data.slice(0, limit);
  let read = 0;
  let failed = 0;
  for (const f of batch) {
    const r = await readRawFile(db, f.id);
    if (r.ok) read++;
    else failed++;
  }
  return { read, failed, moreWaiting: data.length > limit };
}

export async function readRawFile(db: Db, rawFileId: string): Promise<ReadResult> {
  const { data: file, error } = await db
    .from("raw_files").select("id, filename, source, storage_path, status").eq("id", rawFileId).single();
  if (error) throw error;
  const result: ReadResult = { rawFileId, filename: file.filename, ok: false, records: 0 };

  try {
    const dl = await db.storage.from("raw-files").download(file.storage_path);
    if (dl.error) throw dl.error;
    const bytes = new Uint8Array(await dl.data.arrayBuffer());
    const { records, totals, method } = await extract(file.filename, bytes, file.source === "sanapir");
    result.method = method;
    if (records.length === 0) throw new Error("No holdings found in this file");

    // Re-reading a file replaces its earlier, still-unapproved rows.
    await db.from("holdings_records").update({ status: "rejected", notes: ["replaced by a newer read of the same file"] })
      .eq("raw_file_id", rawFileId).in("status", ["pending_ops_review", "flagged"]);

    const isins = [...new Set(records.map((r) => r.isin).filter((x): x is string => !!x))];
    const locked = new Map<string, AssetClass>();
    if (isins.length) {
      const am = await forKeys(isins, (part) => allPages((a, b) => db.from("asset_master").select("isin, asset_class, locked").in("isin", part).order("isin").range(a, b)));
      for (const a of am) if (a.locked) locked.set(a.isin, a.asset_class);
    }

    // Types remembered by name, for holdings without an ISIN (follows "same holding" links).
    const byName = new Map<string, AssetClass>();
    const nameKeys = [...new Set(records.filter((r) => !r.isin).map((r) => rawHoldingKey(r)).filter((k): k is string => !!k))];
    if (nameKeys.length) {
      const lk = await forKeys(nameKeys.map((k) => `holding:${k}`), (part) => allPages((a, b) => db.from("corrections").select("scope_key, corrected_value")
        .eq("stage", "dedup").eq("status", "active").in("scope_key", part).order("id").range(a, b)));
      const links = linkMap(lk);
      const lookFor = [...new Set(nameKeys.flatMap((k) => [k, links.get(k) ?? k]))];
      const tc = await forKeys(lookFor, (part) => allPages((a, b) => db.from("corrections").select("scope_key, corrected_value")
        .eq("stage", "classification").eq("status", "active").in("scope_key", part).order("id").range(a, b)));
      const typeOf = new Map<string, string>(tc.map((c) => [String(c.scope_key), String(c.corrected_value ?? "")]));
      for (const k of nameKeys) {
        const t = typeOf.get(k) ?? typeOf.get(links.get(k) ?? "");
        if (t && (ASSET_CLASSES as string[]).includes(t)) byName.set(k, t as AssetClass);
      }
    }

    // Remembered manual fixes: same source + holding + same wrong value => apply the fix.
    // The amount invested / paid back is remembered per client, so clients are matched first.
    const { matches, previous } = await matchClients(db, records);
    const investedKey = (r: ExtractedRecord, entityId: string | null, f: "contributions_cumulative" | "distributions_cumulative") =>
      investedScope({ source: file.source, fund_name: r.fund_name, entity_id: entityId, admin_id: r.admin_id }, f);
    const scopes = records.flatMap((r, i) => [
      ...(["nav", "as_of_date", "currency"] as const).map((f) => valueScope({ source: file.source, fund_name: r.fund_name }, f)),
      ...(["contributions_cumulative", "distributions_cumulative"] as const)
        .map((f) => investedKey(r, matches[i]?.entityId ?? null, f)).filter((k): k is string => k !== null),
    ]);
    const fixes = new Map<string, { original_value: string | null; corrected_value: string | null }>();
    for (const f of await forKeys(scopes, (part) => allPages((a, b) => db.from("corrections")
      .select("scope_key, original_value, corrected_value").eq("stage", "extraction").eq("status", "active")
      .in("scope_key", part).order("id").range(a, b)))) fixes.set(f.scope_key, f);

    const rows = [];
    for (const [i, r] of records.entries()) {
      const matched = matches[i] ?? { entityId: null, reason: "unknown" as const };
      const entityId = matched.entityId;
      const appliedFixes: string[] = [];
      const navAsRead = r.nav;
      const navFix = fixes.get(valueScope({ source: file.source, fund_name: r.fund_name }, "nav"));
      if (navFix && r.nav !== null && navFix.original_value !== null && Number(navFix.original_value) === r.nav) {
        r.nav = navFix.corrected_value === null ? null : Number(navFix.corrected_value);
        appliedFixes.push(`value fixed from memory (${navFix.original_value} → ${navFix.corrected_value ?? "empty"})`);
      }
      const dateFix = fixes.get(valueScope({ source: file.source, fund_name: r.fund_name }, "as_of_date"));
      if (dateFix && dateFix.original_value === r.as_of_date) {
        r.as_of_date = dateFix.corrected_value;
        appliedFixes.push(`date fixed from memory (${dateFix.original_value ?? "empty"} → ${dateFix.corrected_value ?? "empty"})`);
      }
      const ccyFix = fixes.get(valueScope({ source: file.source, fund_name: r.fund_name }, "currency"));
      if (ccyFix && ccyFix.original_value === r.currency) {
        r.currency = ccyFix.corrected_value;
        appliedFixes.push(`currency fixed from memory (${ccyFix.original_value ?? "empty"} → ${ccyFix.corrected_value ?? "empty"})`);
      }
      let carriedInvested = false;
      for (const field of ["contributions_cumulative", "distributions_cumulative"] as const) {
        const key = investedKey(r, entityId, field);
        const fix = key ? fixes.get(key) : undefined;
        const asRead = r[field];
        // Same rule as the value: only when the file says exactly what was corrected before (empty counts).
        if (fix && (fix.original_value === null ? asRead === null : asRead !== null && Number(fix.original_value) === asRead)) {
          r[field] = fix.corrected_value === null ? null : Number(fix.corrected_value);
          // The file says nothing, so money may have been added or taken out since: ask ops to confirm.
          if (asRead === null && fix.corrected_value !== null) carriedInvested = true;
          const label = field === "contributions_cumulative" ? "amount invested" : "amount paid back";
          appliedFixes.push(`${label} fixed from memory (${fix.original_value ?? "empty"} → ${fix.corrected_value ?? "empty"})`);
        }
      }
      const notes = [...r.notes, ...appliedFixes];
      let cls = r.asset_class;
      const nameKey = r.isin ? null : rawHoldingKey(r);
      const lockedCls = r.isin ? locked.get(r.isin) : nameKey ? byName.get(nameKey) : undefined;
      if (lockedCls && lockedCls !== cls) {
        notes.push(`classification locked to ${lockedCls} (file said ${cls})`);
        cls = lockedCls;
      }
      if (entityId) notes.push(matched.reason === "account" ? "client linked by name and account number" : "client linked by confirmed name");
      const flags: string[] = [];
      if (!entityId) flags.push("client_not_linked");
      const matchFlag = MATCH_FLAGS[matched.reason];
      if (matchFlag) flags.push(matchFlag);
      if (r.nav === null) flags.push("missing_nav");
      if (!r.as_of_date) flags.push("missing_as_of_date");
      else {
        const lag = Math.floor((Date.now() - Date.parse(r.as_of_date)) / 86_400_000);
        if (lag > staleAfterDays(file.source)) flags.push(`stale_${lag}d`);
        if (lag < -1) flags.push("as_of_date_in_future");
      }
      if (carriedInvested) flags.push("invested_carried_forward");
      if (cls === "unknown") flags.push("classification_unknown");
      else if (cls === "bond" && r.fund_name && STRUCTURED_NOTE_WORDS.test(r.fund_name)) flags.push("possible_structured_note");
      if (r.confidence < 0.8) flags.push(`low_confidence_${r.confidence.toFixed(2)}`);
      if (!r.currency) flags.push("missing_currency");
      if (entityId && r.nav !== null) {
        const j = jumpFlag(r.nav, r.currency, previous(entityId, r));
        if (j) flags.push(j);
      }
      rows.push({
        raw_file_id: rawFileId,
        source: file.source,
        investor_name: r.investor_name,
        entity_id: entityId,
        fund_name: r.fund_name,
        isin: r.isin,
        admin_id: r.admin_id,
        currency: r.currency,
        as_of_date: r.as_of_date,
        nav: r.nav,
        contributions_period: r.contributions_period,
        contributions_cumulative: r.contributions_cumulative,
        distributions_period: r.distributions_period,
        distributions_cumulative: r.distributions_cumulative,
        unfunded_commitment: r.unfunded_commitment,
        quantity: r.quantity,
        unit_price: r.unit_price,
        stated_gain: r.stated_gain,
        stated_return: r.stated_return,
        asset_class: cls,
        extracted_asset_class: r.asset_class,
        extracted_nav: navAsRead,
        confidence: Math.round(r.confidence * 100) / 100,
        flags,
        notes,
        source_snippet: r.source_snippet,
        status: "pending_ops_review" as const,
      });
    }
    const { error: insErr } = await db.from("holdings_records").insert(rows);
    if (insErr) throw insErr;

    await db.from("raw_files").update({
      status: "extracted",
      statement_totals: totals as unknown as Json,
      note: `${rows.length} holding${rows.length === 1 ? "" : "s"} read (${method === "ai" ? "AI" : "table"})`,
    }).eq("id", rawFileId);
    result.ok = true;
    result.records = rows.length;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    result.error = message;
    if (e instanceof ReadError) result.code = e.code;
    await db.from("raw_files").update({ status: "failed", note: message.slice(0, 300) }).eq("id", rawFileId);
    await db.from("tasks").insert({
      kind: "manual_extraction",
      title: `Couldn't read: ${file.filename}`,
      details: `${message}\nCheck the file, or enter its holdings manually.`,
      raw_file_id: rawFileId,
    });
  }
  return result;
}
