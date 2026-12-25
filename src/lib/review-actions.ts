// Review-queue actions. They run as the signed-in user, so row-level security limits them to
// Admin and Operations. Every manual fix is written to the corrections ledger so later files
// get the same fix automatically.
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

import { rememberedOriginal } from "./amounts";
import type { AssetClass } from "./extraction";
import { accountKey, accountScope, notAccountScope } from "./client-match";
import { differentScope, linkScope, rawHoldingKey } from "./holding-links";
import { normalizeName } from "./names";
import { recomputeFlags, approvalBlockers } from "./review-rules";
import { investedScope, valueScope } from "./review-scope";
import { previousApproved } from "./previous-value";

type Stage = Database["public"]["Enums"]["correction_stage"];
type EntityType = Database["public"]["Enums"]["entity_type"];

export type QueueRecord = {
  id: string;
  source: Database["public"]["Enums"]["source_kind"];
  investor_name: string | null;
  entity_id: string | null;
  fund_name: string | null;
  isin: string | null;
  /** The client's account number, as printed. */
  admin_id: string | null;
  currency: string | null;
  as_of_date: string | null;
  nav: number | null;
  extracted_nav: number | null;
  contributions_cumulative: number | null;
  distributions_cumulative: number | null;
  asset_class: AssetClass;
  extracted_asset_class: AssetClass | null;
  flags: string[];
  notes: string[];
  status: Database["public"]["Enums"]["record_status"];
};

function fail(error: { message: string } | null) {
  if (error) throw new Error(error.message);
}

/** Supersedes any active correction for the same scope, then records the new one. */
async function recordCorrection(stage: Stage, scope: string, original: unknown, corrected: unknown, reason: string) {
  fail((await supabase.from("corrections").update({ status: "superseded" })
    .eq("stage", stage).eq("scope_key", scope).eq("status", "active")).error);
  fail((await supabase.from("corrections").insert({
    stage, scope_key: scope,
    original_value: original === null || original === undefined ? null : String(original),
    corrected_value: corrected === null || corrected === undefined ? null : String(corrected),
    reason,
  })).error);
}


/** Flags for a holding, including the value-jump check against the last approved value. */
async function flagsFor(r: QueueRecord): Promise<string[]> {
  const previous = await previousApproved(supabase, r);
  return recomputeFlags({ ...r, source: r.source }, new Date(), previous);
}

async function saveRecord(r: QueueRecord, patch: Partial<QueueRecord>, note?: string) {
  const next = { ...r, ...patch };
  const flags = await flagsFor(next);
  const notes = note ? [...next.notes, note] : next.notes;
  fail((await supabase.from("holdings_records").update({ ...patch, flags, notes }).eq("id", r.id)).error);
}

// ---------------- client matching ----------------

/** Takes a remembered decision out of use, if there is one. */
async function retireCorrection(stage: Stage, scope: string) {
  fail((await supabase.from("corrections").update({ status: "revoked" })
    .eq("stage", stage).eq("scope_key", scope).eq("status", "active")).error);
}

/** Same name and same account on the statement: safe to treat as the same person. */
function samePerson(a: QueueRecord, b: QueueRecord): boolean {
  return !!a.investor_name && !!b.investor_name
    && normalizeName(a.investor_name).exactKey === normalizeName(b.investor_name).exactKey
    && accountKey(a.admin_id) === accountKey(b.admin_id);
}

/** Amounts ops typed earlier for this client's holding, used when the file states none. */
async function rememberedAmounts(r: QueueRecord): Promise<Partial<QueueRecord>> {
  const patch: Partial<QueueRecord> = {};
  for (const field of ["contributions_cumulative", "distributions_cumulative"] as const) {
    const scope = investedScope(r, field);
    if (!scope || r[field] !== null) continue;
    const { data, error } = await supabase.from("corrections").select("original_value, corrected_value")
      .eq("stage", "extraction").eq("scope_key", scope).eq("status", "active").maybeSingle();
    fail(error);
    if (data && data.original_value === null && data.corrected_value !== null) patch[field] = Number(data.corrected_value);
  }
  if (Object.keys(patch).length) patch.flags = [...new Set([...r.flags, "invested_carried_forward"])];
  return patch;
}

/**
 * Confirms that this name and account belong to this client: remembered for every future file.
 * Other waiting holdings are linked only when both the name and the account number match.
 */
export async function linkClient(r: QueueRecord, entityId: string) {
  if (!r.investor_name) throw new Error("This holding has no investor name to match");
  const key = normalizeName(r.investor_name).exactKey;
  const existing = await supabase.from("entity_aliases").select("id, status").eq("entity_id", entityId).eq("alias_key", key).maybeSingle();
  fail(existing.error);
  const nameKnown = existing.data?.status === "confirmed";
  if (existing.data) {
    if (!nameKnown) fail((await supabase.from("entity_aliases").update({ status: "confirmed" }).eq("id", existing.data.id)).error);
  } else {
    fail((await supabase.from("entity_aliases").insert({
      entity_id: entityId, alias_raw: r.investor_name, alias_key: key, status: "confirmed", source: r.source,
    })).error);
  }
  // Two clients can share a name, so an already known name is not recorded again (it would replace the other client's).
  if (!nameKnown) await recordCorrection("entity_match", key, null, entityId, `"${r.investor_name}" is this client`);
  const account = accountKey(r.admin_id);
  if (account) {
    await retireCorrection("entity_match", notAccountScope(account, entityId));
    await recordCorrection("entity_match", accountScope(account), null, entityId, `"${r.investor_name}", account ${r.admin_id ?? ""} is this client`);
  }

  const { data: same, error } = await supabase.from("holdings_records")
    .select(RECORD_COLUMNS)
    .is("entity_id", null).in("status", ["pending_ops_review", "flagged"]).not("investor_name", "is", null);
  fail(error);
  for (const s of (same ?? []) as QueueRecord[]) {
    if (s.id !== r.id && !samePerson(s, r)) continue;
    const amounts = await rememberedAmounts({ ...s, entity_id: entityId });
    await saveRecord(s, { ...amounts, entity_id: entityId }, "client matched by ops");
  }
}

/**
 * "Not this client". When the statement has an account number, only that account is ruled out: the client
 * keeps its own name (another person can have the same one). Otherwise the name is ruled out.
 */
export async function rejectSuggestion(r: QueueRecord, entityId: string) {
  if (!r.investor_name) return;
  const key = normalizeName(r.investor_name).exactKey;
  const existing = await supabase.from("entity_aliases").select("id, status").eq("entity_id", entityId).eq("alias_key", key).maybeSingle();
  fail(existing.error);
  const account = accountKey(r.admin_id);
  if (existing.data?.status === "confirmed") {
    if (!account) throw new Error("This is one of the client's own names, and the statement has no account number to tell them apart");
    await recordCorrection("entity_match", notAccountScope(account, entityId), entityId, null, `"${r.investor_name}", account ${r.admin_id ?? ""} is not this client`);
    return;
  }
  if (existing.data) fail((await supabase.from("entity_aliases").update({ status: "rejected" }).eq("id", existing.data.id)).error);
  else fail((await supabase.from("entity_aliases").insert({
    entity_id: entityId, alias_raw: r.investor_name, alias_key: key, status: "rejected", source: r.source,
  })).error);
  await recordCorrection("entity_match", `${key}|not:${entityId}`, entityId, null, `"${r.investor_name}" is not this client`);
}

/**
 * Takes a wrong match back: the waiting holdings with this name and account leave the client, and the
 * account is remembered as not theirs. Amounts copied from that client are cleared.
 */
export async function unlinkClient(r: QueueRecord) {
  const entityId = r.entity_id;
  if (!entityId) return;
  const account = accountKey(r.admin_id);
  if (account) {
    const { data, error } = await supabase.from("corrections").select("corrected_value")
      .eq("stage", "entity_match").eq("scope_key", accountScope(account)).eq("status", "active").maybeSingle();
    fail(error);
    if (data?.corrected_value === entityId) await retireCorrection("entity_match", accountScope(account));
    await recordCorrection("entity_match", notAccountScope(account, entityId), entityId, null, `"${r.investor_name ?? ""}", account ${r.admin_id ?? ""} is not this client`);
  }
  const { data: waiting, error: wErr } = await supabase.from("holdings_records").select(RECORD_COLUMNS)
    .eq("entity_id", entityId).in("status", ["pending_ops_review", "flagged"]);
  fail(wErr);
  for (const s of (waiting ?? []) as QueueRecord[]) {
    if (s.id !== r.id && !samePerson(s, r)) continue;
    const copied = s.flags.includes("invested_carried_forward");
    await saveRecord(s, {
      entity_id: null,
      ...(copied ? {
        contributions_cumulative: null, distributions_cumulative: null,
        flags: s.flags.filter((f) => f !== "invested_carried_forward"),
      } : {}),
    }, `client match undone by ops (${stamp()})`);
  }
}

export async function createClientAndLink(r: QueueRecord, displayName: string, type: EntityType) {
  const { data, error } = await supabase.from("entities").insert({ display_name: displayName.trim(), type }).select("id").single();
  fail(error);
  fail((await supabase.from("entity_aliases").insert({
    entity_id: data!.id, alias_raw: displayName.trim(), alias_key: normalizeName(displayName).exactKey,
    status: "confirmed", source: "canonical",
  })).error);
  await linkClient(r, data!.id);
  return data!.id;
}

// ---------------- value fixes ----------------

export async function setValue(r: QueueRecord, nav: number | null) {
  if (nav === r.nav) return;
  await recordCorrection("extraction", valueScope(r, "nav"), r.extracted_nav, nav, `value fixed on "${r.fund_name ?? ""}"`);
  await saveRecord(r, { nav }, `value changed by ops (${r.nav ?? "empty"} → ${nav ?? "empty"})`);
}

type AmountField = "contributions_cumulative" | "distributions_cumulative";

/** Remembers an amount for this client's holding, so later statements that don't state it get it too. */
async function rememberAmount(r: QueueRecord, field: AmountField, amount: number | null) {
  const name = field === "contributions_cumulative" ? "amount invested" : "amount paid back";
  if (amount !== null && amount < 0) throw new Error(`The ${name} can't be negative`);
  const scope = investedScope(r, field);
  if (!scope) throw new Error("Match the client first: this amount is remembered per client");
  const { data, error } = await supabase.from("corrections").select("original_value, corrected_value")
    .eq("stage", "extraction").eq("scope_key", scope).eq("status", "active").maybeSingle();
  fail(error);
  await recordCorrection("extraction", scope, rememberedOriginal(r[field], data), amount, `${name} fixed on "${r.fund_name ?? ""}"`);
  return `${name} changed by ops (${r[field] ?? "empty"} → ${amount ?? "empty"})`;
}

/** Amount invested: paid-in capital for funds, purchase cost for securities and notes. Used for return on capital. */
export async function setInvested(r: QueueRecord, amount: number | null) {
  if (amount === r.contributions_cumulative) return;
  const note = await rememberAmount(r, "contributions_cumulative", amount);
  await saveRecord(r, { contributions_cumulative: amount }, note);
}

/** Total paid back so far: distributions, coupons, dividends. */
export async function setPaidBack(r: QueueRecord, amount: number | null) {
  if (amount === r.distributions_cumulative) return;
  const note = await rememberAmount(r, "distributions_cumulative", amount);
  await saveRecord(r, { distributions_cumulative: amount }, note);
}

/**
 * Sets the amounts on an approved holding from the client's page. It stays approved: its value, date and client
 * are not touched, and the change is in the notes, the corrections ledger and the audit log.
 */
export async function setApprovedAmounts(recordId: string, amounts: { invested: number | null; paidBack: number | null }) {
  const { data, error } = await supabase.from("holdings_records").select(RECORD_COLUMNS).eq("id", recordId).single();
  fail(error);
  const r = data as QueueRecord;
  if (r.status !== "approved") throw new Error("This holding is no longer approved; edit it in the review queue");
  const patch: Partial<QueueRecord> = {};
  const notes = [...r.notes];
  for (const [field, amount] of [["contributions_cumulative", amounts.invested], ["distributions_cumulative", amounts.paidBack]] as const) {
    if (amount === r[field]) continue;
    notes.push(await rememberAmount(r, field, amount));
    patch[field] = amount;
  }
  if (Object.keys(patch).length === 0) return;
  fail((await supabase.from("holdings_records").update({
    ...patch, notes, flags: r.flags.filter((f) => f !== "invested_carried_forward"),
  }).eq("id", recordId)).error);
}

/**
 * Ops confirm that this holding is the same as one the client already has under another name
 * (or the bank's ISIN). Remembered for every client and every future file; revocable on the Corrections page.
 */
export async function linkSameHolding(r: QueueRecord, targetKey: string, targetName: string) {
  const raw = rawHoldingKey(r);
  if (!raw) throw new Error("This holding has no name or ISIN to link");
  if (raw === targetKey) return;
  await recordCorrection("dedup", linkScope(raw), null, targetKey, `"${r.fund_name ?? raw}" is the same holding as "${targetName}"`);
}

/** Ops say the two names are different holdings, so the pair is not suggested again. */
export async function markDifferentHolding(r: QueueRecord, targetKey: string, targetName: string) {
  const raw = rawHoldingKey(r);
  if (!raw) return;
  await recordCorrection("dedup", differentScope(raw, targetKey), null, "different", `"${r.fund_name ?? raw}" is not the same holding as "${targetName}"`);
}

export async function setDate(r: QueueRecord, date: string | null) {
  if (date === r.as_of_date) return;
  await recordCorrection("extraction", valueScope(r, "as_of_date"), r.as_of_date, date, `date fixed on "${r.fund_name ?? ""}"`);
  await saveRecord(r, { as_of_date: date }, `date changed by ops (${r.as_of_date ?? "empty"} → ${date ?? "empty"})`);
}

export async function setCurrency(r: QueueRecord, currency: string | null) {
  const c = currency?.trim().toUpperCase() || null;
  if (c && !/^[A-Z]{3}$/.test(c)) throw new Error("Use a 3-letter currency code, e.g. USD");
  if (c === r.currency) return;
  await recordCorrection("extraction", valueScope(r, "currency"), r.currency, c, `currency fixed on "${r.fund_name ?? ""}"`);
  await saveRecord(r, { currency: c }, `currency changed by ops (${r.currency ?? "empty"} → ${c ?? "empty"})`);
}

/** Sets the asset type. With an ISIN it is locked in the Asset Master for all files from now on. */
export async function setAssetClass(r: QueueRecord, cls: AssetClass) {
  if (cls === r.asset_class) return;
  if (r.isin) {
    fail((await supabase.from("asset_master").upsert({ isin: r.isin, name: r.fund_name, asset_class: cls, locked: true })).error);
    await recordCorrection("classification", r.isin, r.extracted_asset_class ?? r.asset_class, cls, `type locked for "${r.fund_name ?? r.isin}"`);
    const { data, error } = await supabase.from("holdings_records")
      .select("id, source, investor_name, entity_id, fund_name, isin, admin_id, currency, as_of_date, nav, extracted_nav, contributions_cumulative, distributions_cumulative, asset_class, extracted_asset_class, flags, notes, status")
      .eq("isin", r.isin).in("status", ["pending_ops_review", "flagged"]);
    fail(error);
    for (const s of (data ?? []) as QueueRecord[]) await saveRecord(s, { asset_class: cls }, `type set to ${cls} by ops`);
  } else {
    // No ISIN (e.g. Israeli statements that print only the TASE number): remember the type by name.
    const key = rawHoldingKey(r);
    if (key) {
      await recordCorrection("classification", key, r.extracted_asset_class ?? r.asset_class, cls, `type remembered for "${r.fund_name ?? key}"`);
      const { data, error } = await supabase.from("holdings_records")
        .select("id, source, investor_name, entity_id, fund_name, isin, admin_id, currency, as_of_date, nav, extracted_nav, contributions_cumulative, distributions_cumulative, asset_class, extracted_asset_class, flags, notes, status")
        .is("isin", null).ilike("fund_name", r.fund_name ?? "").in("status", ["pending_ops_review", "flagged"]);
      fail(error);
      const same = ((data ?? []) as QueueRecord[]).filter((s) => rawHoldingKey(s) === key);
      if (!same.some((s) => s.id === r.id)) same.push(r);
      for (const s of same) await saveRecord(s, { asset_class: cls }, `type set to ${cls} by ops`);
    } else {
      await saveRecord(r, { asset_class: cls }, `type set to ${cls} by ops`);
    }
  }
}

// ---------------- decisions ----------------

export async function approve(r: QueueRecord) {
  const blockers = approvalBlockers({ ...r, source: r.source });
  if (blockers.length) throw new Error(`Can't approve yet, missing: ${blockers.join(", ")}`);
  const { data: auth } = await supabase.auth.getUser();
  fail((await supabase.from("holdings_records").update({
    status: "approved", approved_by: auth.user?.id ?? null, approved_at: new Date().toISOString(),
  }).eq("id", r.id)).error);
}

export async function reject(r: QueueRecord, reason: string) {
  fail((await supabase.from("holdings_records").update({
    status: "rejected", notes: [...r.notes, `rejected by ops${reason ? `: ${reason}` : ""}`],
  }).eq("id", r.id)).error);
}

export async function toggleFlagged(r: QueueRecord) {
  fail((await supabase.from("holdings_records").update({
    status: r.status === "flagged" ? "pending_ops_review" : "flagged",
  }).eq("id", r.id)).error);
}

// ---------------- undo ----------------

const RECORD_COLUMNS =
  "id, source, investor_name, entity_id, fund_name, isin, admin_id, currency, as_of_date, nav, extracted_nav, contributions_cumulative, distributions_cumulative, asset_class, extracted_asset_class, flags, notes, status";

const stamp = () => new Date().toISOString().slice(0, 16).replace("T", " ");

/** Takes an approval back: the holding returns to the review queue and leaves client pages and reports. */
export async function undoApproval(recordId: string) {
  const { data, error } = await supabase.from("holdings_records").select(RECORD_COLUMNS).eq("id", recordId).single();
  fail(error);
  const r = data as QueueRecord;
  if (r.status !== "approved") throw new Error("This holding is not approved");
  const flags = await flagsFor(r);
  fail((await supabase.from("holdings_records").update({
    status: "pending_ops_review", approved_by: null, approved_at: null, flags,
    notes: [...r.notes, `approval undone by ops (${stamp()})`],
  }).eq("id", recordId)).error);
}

/** Brings a rejected holding back to the review queue. */
export async function restoreRejected(recordId: string) {
  const { data, error } = await supabase.from("holdings_records").select(RECORD_COLUMNS).eq("id", recordId).single();
  fail(error);
  const r = data as QueueRecord;
  if (r.status !== "rejected") throw new Error("This holding is not rejected");
  fail((await supabase.from("holdings_records").update({
    status: "pending_ops_review", flags: await flagsFor(r),
    notes: [...r.notes, `restored by ops (${stamp()})`],
  }).eq("id", recordId)).error);
}

export type CorrectionRow = {
  id: number;
  stage: Stage;
  scope_key: string;
  original_value: string | null;
  corrected_value: string | null;
  status: string;
};

/**
 * Revokes a fix so it is no longer applied:
 * - client name confirmed: the name is unlinked from the client (status 'revoked'), and holdings still
 *   waiting for review that were linked through it go back to "Client not matched";
 * - "not this client": the client can be suggested for that name again;
 * - value / date / currency fix: no longer applied to new files;
 * - asset type: the Asset Master lock for that ISIN is released.
 * Holdings that were already approved are not changed; use "Undo approval" for those.
 */
export type RevokeEffect =
  | { kind: "notApplied" } | { kind: "suggestAgain" } | { kind: "unlinked"; waiting: number } | { kind: "lockReleased" }
  | { kind: "accountUnlinked"; waiting: number }
  | { kind: "holdingUnlinked" } | { kind: "holdingSuggestAgain" };

/** Thrown when someone tries to unlink a client's own (canonical) name. */
export class CanonicalNameError extends Error {}

export async function revokeCorrection(c: CorrectionRow): Promise<RevokeEffect> {
  if (c.status !== "active") throw new Error("Only fixes that are in use can be revoked");
  let effect: RevokeEffect = { kind: "notApplied" };

  if (c.stage === "entity_match") {
    const notMatch = c.scope_key.match(/^(.*)\|not:(.+)$/);
    if (notMatch) {
      const key = notMatch[1];
      const entityId = notMatch[2];
      if (key === undefined || entityId === undefined) throw new Error("Unrecognised correction");
      fail((await supabase.from("entity_aliases").update({ status: "revoked" })
        .eq("alias_key", key).eq("entity_id", entityId).eq("status", "rejected")).error);
      effect = { kind: "suggestAgain" };
    } else if (c.corrected_value && c.scope_key.startsWith("account:")) {
      const entityId = c.corrected_value;
      const account = c.scope_key.slice("account:".length);
      const { data: waiting, error } = await supabase.from("holdings_records").select(RECORD_COLUMNS)
        .eq("entity_id", entityId).in("status", ["pending_ops_review", "flagged"]);
      fail(error);
      let unlinked = 0;
      for (const r of (waiting ?? []) as QueueRecord[]) {
        if (accountKey(r.admin_id) !== account) continue;
        await saveRecord(r, { entity_id: null }, `client match undone by ops (${stamp()})`);
        unlinked++;
      }
      effect = { kind: "accountUnlinked", waiting: unlinked };
    } else if (c.corrected_value) {
      const entityId = c.corrected_value;
      const key = c.scope_key;
      const { data: alias, error } = await supabase.from("entity_aliases")
        .select("id, source").eq("alias_key", key).eq("entity_id", entityId).maybeSingle();
      fail(error);
      if (alias?.source === "canonical") throw new CanonicalNameError("This is the client's own name and can't be unlinked");
      if (alias) fail((await supabase.from("entity_aliases").update({ status: "revoked" }).eq("id", alias.id)).error);
      const { data: waiting, error: wErr } = await supabase.from("holdings_records").select(RECORD_COLUMNS)
        .eq("entity_id", entityId).in("status", ["pending_ops_review", "flagged"]);
      fail(wErr);
      let unlinked = 0;
      for (const r of (waiting ?? []) as QueueRecord[]) {
        if (r.investor_name && normalizeName(r.investor_name).exactKey === key) {
          await saveRecord(r, { entity_id: null }, `client match undone by ops (${stamp()})`);
          unlinked++;
        }
      }
      effect = { kind: "unlinked", waiting: unlinked };
    }
  } else if (c.stage === "dedup") {
    effect = { kind: c.scope_key.startsWith("holding-different:") ? "holdingSuggestAgain" : "holdingUnlinked" };
  } else if (c.stage === "classification") {
    // ISIN types live in asset_master too; name types ("name:…") only in corrections.
    if (!c.scope_key.startsWith("name:")) {
      fail((await supabase.from("asset_master").update({ locked: false }).eq("isin", c.scope_key)).error);
    }
    effect = { kind: "lockReleased" };
  }

  fail((await supabase.from("corrections").update({ status: "revoked" }).eq("id", c.id)).error);
  return effect;
}
