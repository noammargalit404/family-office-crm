// Review-queue actions. They run as the signed-in user, so row-level security limits them to
// Admin and Operations. Every manual fix is written to the corrections ledger so later files
// get the same fix automatically.
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";

import type { AssetClass } from "./extraction";
import { normalizeName } from "./names";
import { recomputeFlags, approvalBlockers } from "./review-rules";
import { valueScope } from "./review-scope";

type Stage = Database["public"]["Enums"]["correction_stage"];
type EntityType = Database["public"]["Enums"]["entity_type"];

export type QueueRecord = {
  id: string;
  source: Database["public"]["Enums"]["source_kind"];
  investor_name: string | null;
  entity_id: string | null;
  fund_name: string | null;
  isin: string | null;
  currency: string | null;
  as_of_date: string | null;
  nav: number | null;
  extracted_nav: number | null;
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


async function saveRecord(r: QueueRecord, patch: Partial<QueueRecord>, note?: string) {
  const next = { ...r, ...patch };
  const flags = recomputeFlags({ ...next, source: next.source });
  const notes = note ? [...next.notes, note] : next.notes;
  fail((await supabase.from("holdings_records").update({ ...patch, flags, notes }).eq("id", r.id)).error);
}

// ---------------- client matching ----------------

/** Confirms that this name means this client: remembered for every future file. */
export async function linkClient(r: QueueRecord, entityId: string) {
  if (!r.investor_name) throw new Error("This holding has no investor name to match");
  const key = normalizeName(r.investor_name).exactKey;
  const existing = await supabase.from("entity_aliases").select("id, status").eq("entity_id", entityId).eq("alias_key", key).maybeSingle();
  fail(existing.error);
  if (existing.data) {
    fail((await supabase.from("entity_aliases").update({ status: "confirmed" }).eq("id", existing.data.id)).error);
  } else {
    fail((await supabase.from("entity_aliases").insert({
      entity_id: entityId, alias_raw: r.investor_name, alias_key: key, status: "confirmed", source: r.source,
    })).error);
  }
  await recordCorrection("entity_match", key, null, entityId, `"${r.investor_name}" is this client`);

  // Every unapproved holding with the same name is linked too.
  const { data: same, error } = await supabase.from("holdings_records")
    .select("id, source, investor_name, entity_id, fund_name, isin, currency, as_of_date, nav, extracted_nav, asset_class, extracted_asset_class, flags, notes, status")
    .is("entity_id", null).in("status", ["pending_ops_review", "flagged"]).not("investor_name", "is", null);
  fail(error);
  for (const s of (same ?? []) as QueueRecord[]) {
    if (s.id === r.id || normalizeName(s.investor_name!).exactKey === key) {
      await saveRecord(s, { entity_id: entityId }, "client matched by ops");
    }
  }
}

/** Remembers that this name is NOT this client, so it is never suggested again. */
export async function rejectSuggestion(r: QueueRecord, entityId: string) {
  if (!r.investor_name) return;
  const key = normalizeName(r.investor_name).exactKey;
  const existing = await supabase.from("entity_aliases").select("id").eq("entity_id", entityId).eq("alias_key", key).maybeSingle();
  fail(existing.error);
  if (existing.data) fail((await supabase.from("entity_aliases").update({ status: "rejected" }).eq("id", existing.data.id)).error);
  else fail((await supabase.from("entity_aliases").insert({
    entity_id: entityId, alias_raw: r.investor_name, alias_key: key, status: "rejected", source: r.source,
  })).error);
  await recordCorrection("entity_match", `${key}|not:${entityId}`, entityId, null, `"${r.investor_name}" is not this client`);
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
      .select("id, source, investor_name, entity_id, fund_name, isin, currency, as_of_date, nav, extracted_nav, asset_class, extracted_asset_class, flags, notes, status")
      .eq("isin", r.isin).in("status", ["pending_ops_review", "flagged"]);
    fail(error);
    for (const s of (data ?? []) as QueueRecord[]) await saveRecord(s, { asset_class: cls }, `type set to ${cls} by ops`);
  } else {
    await saveRecord(r, { asset_class: cls }, `type set to ${cls} by ops`);
  }
}

// ---------------- decisions ----------------

export async function approve(r: QueueRecord) {
  const blockers = approvalBlockers({ ...r, source: r.source });
  if (blockers.length) throw new Error(`Can't approve yet: ${blockers.join(", ")}`);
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
