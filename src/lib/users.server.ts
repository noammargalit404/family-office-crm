// Server only: accounts and roles, for admins. Roles are changed as the signed-in admin, so the database's own
// rules and change log apply; the service role is used only for what the login system keeps (accounts, phones).
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database, Json } from "@/integrations/supabase/types";
import { highestRole, type AppRole, type UserRow } from "@/lib/users";

type Db = SupabaseClient<Database>;
export type Caller = { db: Db; admin: Db; userId: string; level: unknown };

/** The message is a code that the page translates. */
export class UsersError extends Error {}

/** Every action here needs an admin who passed two-step login in this session. */
export async function requireAdmin({ db, level }: Caller): Promise<void> {
  if (level !== "aal2") throw new UsersError("twoStep");
  const { data, error } = await db.rpc("has_role", { _role: "admin" });
  if (error) throw new Error(error.message);
  if (!data) throw new UsersError("notAdmin");
}

/** Nobody changes their own access: it prevents locking yourself out, and there is always an admin left. */
async function requireOther(c: Caller, target: string): Promise<void> {
  await requireAdmin(c);
  if (target === c.userId) throw new UsersError("self");
}

/** Changes in the login system don't reach the database's change log by themselves. */
async function log(c: Caller, target: string, action: string, data: Json = null): Promise<void> {
  const { error } = await c.admin.from("audit_log").insert({ actor: c.userId, table_name: "auth.users", row_id: target, action, new_data: data });
  if (error) throw new Error(error.message);
}

export async function listUsers(c: Caller): Promise<UserRow[]> {
  await requireAdmin(c);
  const roles = await c.db.from("user_roles").select("user_id, role");
  if (roles.error) throw new Error(roles.error.message);
  const out: UserRow[] = [];
  const perPage = 100;
  for (let page = 1; ; page++) {
    const { data, error } = await c.admin.auth.admin.listUsers({ page, perPage });
    if (error) throw new Error(error.message);
    out.push(...(await Promise.all(data.users.map(async (u): Promise<UserRow> => {
      const phones = await c.admin.auth.admin.mfa.listFactors({ userId: u.id });
      if (phones.error) throw new Error(phones.error.message);
      return {
        id: u.id, email: u.email ?? null, created_at: u.created_at, last_sign_in_at: u.last_sign_in_at ?? null,
        confirmed: !!u.email_confirmed_at,
        role: highestRole(roles.data.filter((r) => r.user_id === u.id).map((r) => r.role)),
        devices: phones.data.factors.filter((f) => f.status === "verified").length,
        blocked: !!u.banned_until && Date.parse(u.banned_until) > Date.now(),
      };
    }))));
    if (data.users.length < perPage) return out;
  }
}

/** One role per person; null takes all access away. */
export async function setRole(c: Caller, target: string, role: AppRole | null): Promise<void> {
  await requireOther(c, target);
  if (role) {
    const { data, error } = await c.admin.auth.admin.getUserById(target);
    if (error) throw new Error(error.message);
    if (data.user.banned_until && Date.parse(data.user.banned_until) > Date.now()) throw new UsersError("blocked");
    const add = await c.db.from("user_roles").upsert({ user_id: target, role }, { onConflict: "user_id,role", ignoreDuplicates: true });
    if (add.error) throw new Error(add.error.message);
  }
  let rest = c.db.from("user_roles").delete().eq("user_id", target);
  if (role) rest = rest.neq("role", role);
  const { error } = await rest;
  if (error) throw new Error(error.message);
}

/** Blocking takes the role first, so an open session stops seeing data at once, and then stops new sign-ins. */
export async function setBlocked(c: Caller, target: string, blocked: boolean): Promise<void> {
  if (blocked) await setRole(c, target, null);
  else await requireOther(c, target);
  const { error } = await c.admin.auth.admin.updateUserById(target, { ban_duration: blocked ? "876000h" : "none" });
  if (error) throw new Error(error.message);
  await log(c, target, blocked ? "BLOCK" : "UNBLOCK");
}

/** For a lost phone: removes the person's authenticators, so the next sign-in asks them to set one up again. */
export async function resetTwoStep(c: Caller, target: string): Promise<number> {
  await requireOther(c, target);
  const { data, error } = await c.admin.auth.admin.mfa.listFactors({ userId: target });
  if (error) throw new Error(error.message);
  for (const f of data.factors) {
    const res = await c.admin.auth.admin.mfa.deleteFactor({ userId: target, id: f.id });
    if (res.error) throw new Error(res.error.message);
  }
  await log(c, target, "RESET_TWO_STEP", { devices: data.factors.length });
  return data.factors.length;
}
