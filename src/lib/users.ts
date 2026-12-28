import type { Database } from "@/integrations/supabase/types";

export type AppRole = Database["public"]["Enums"]["app_role"];
/** Most access first. */
export const ROLES = ["admin", "ops", "rm", "viewer"] as const satisfies readonly AppRole[];

export type UserRow = {
  id: string;
  email: string | null;
  created_at: string;
  last_sign_in_at: string | null;
  /** The person proved that the email address is theirs. */
  confirmed: boolean;
  role: AppRole | null;
  /** Phones set up for two-step login. */
  devices: number;
  blocked: boolean;
};

export const highestRole = (roles: AppRole[]): AppRole | null => ROLES.find((r) => roles.includes(r)) ?? null;

export const isWaiting = (u: UserRow) => !u.role && !u.blocked;

/** People waiting for a role first, blocked ones last, otherwise by email. */
export function sortUsers(users: UserRow[]): UserRow[] {
  const rank = (u: UserRow) => (u.blocked ? 2 : isWaiting(u) ? 0 : 1);
  return [...users].sort((a, b) => rank(a) - rank(b) || (a.email ?? "").localeCompare(b.email ?? ""));
}
