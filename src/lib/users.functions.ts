import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { ROLES } from "@/lib/users";
import type { Caller } from "@/lib/users.server";

// Who may do what is checked in users.server.ts, for every call.
async function server(context: { supabase: Caller["db"]; userId: string; claims: { aal?: unknown } }) {
  const [{ supabaseAdmin }, users] = await Promise.all([import("@/integrations/supabase/client.server"), import("./users.server")]);
  const caller: Caller = { db: context.supabase, admin: supabaseAdmin, userId: context.userId, level: context.claims.aal };
  return { users, caller };
}
const id = z.string().uuid();

export const listUsersFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { users, caller } = await server(context);
    return users.listUsers(caller);
  });

export const setRoleFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ userId: id, role: z.enum(ROLES).nullable() }).parse(data))
  .handler(async ({ data, context }) => {
    const { users, caller } = await server(context);
    await users.setRole(caller, data.userId, data.role);
    return { ok: true };
  });

export const setBlockedFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ userId: id, blocked: z.boolean() }).parse(data))
  .handler(async ({ data, context }) => {
    const { users, caller } = await server(context);
    await users.setBlocked(caller, data.userId, data.blocked);
    return { ok: true };
  });

export const resetTwoStepFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ userId: id }).parse(data))
  .handler(async ({ data, context }) => {
    const { users, caller } = await server(context);
    return { devices: await users.resetTwoStep(caller, data.userId) };
  });
