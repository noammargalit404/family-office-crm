import { describe, expect, it } from "vitest";

import type { AppRole, UserRow } from "./users";
import { highestRole, sortUsers } from "./users";
import { listUsers, resetTwoStep, setBlocked, setRole, type Caller } from "./users.server";

/** The database and the login system, in memory. */
function world(level: string | null = "aal2") {
  const roles: { user_id: string; role: AppRole }[] = [{ user_id: "me", role: "admin" }, { user_id: "bo", role: "admin" }, { user_id: "bo", role: "viewer" }];
  const steps: string[] = [];
  const users = ["me", "bo", "new"].map((id) => ({ id, email: `${id}@x.co`, created_at: "2026-12-01", email_confirmed_at: "2026-12-01", banned_until: undefined as string | undefined }));
  const phones: Record<string, { id: string; status: string }[]> = { bo: [{ id: "p1", status: "verified" }, { id: "p2", status: "unverified" }] };
  const caller = (userId: string): Caller => {
    const db = {
      rpc: async () => ({ data: roles.some((r) => r.user_id === userId && r.role === "admin"), error: null }),
      from: () => ({
        select: async () => ({ data: roles, error: null }),
        upsert: async (r: { user_id: string; role: AppRole }) => {
          steps.push(`add ${r.role}`);
          if (!roles.some((x) => x.user_id === r.user_id && x.role === r.role)) roles.push(r);
          return { error: null };
        },
        delete: () => {
          let user = ""; let keep: string | null = null;
          const q = {
            eq: (_: string, v: string) => { user = v; return q; }, neq: (_: string, v: string) => { keep = v; return q; },
            then: (ok: (v: { error: null }) => void) => {
              steps.push("remove");
              for (let i = roles.length - 1; i >= 0; i--) if (roles[i]!.user_id === user && roles[i]!.role !== keep) roles.splice(i, 1);
              ok({ error: null });
            },
          };
          return q;
        },
      }),
    };
    const admin = {
      from: () => ({ insert: async (r: { action: string; row_id: string; actor: string }) => { steps.push(`log ${r.action} ${r.row_id} by ${r.actor}`); return { error: null }; } }),
      auth: { admin: {
        listUsers: async () => ({ data: { users }, error: null }),
        getUserById: async (id: string) => ({ data: { user: users.find((u) => u.id === id)! }, error: null }),
        updateUserById: async (id: string, a: { ban_duration: string }) => {
          steps.push(`ban ${a.ban_duration}`);
          users.find((u) => u.id === id)!.banned_until = a.ban_duration === "none" ? undefined : "2126-01-01T00:00:00Z";
          return { error: null };
        },
        mfa: {
          listFactors: async ({ userId }: { userId: string }) => ({ data: { factors: [...(phones[userId] ?? [])] }, error: null }),
          deleteFactor: async ({ userId, id }: { userId: string; id: string }) => { phones[userId] = phones[userId]!.filter((p) => p.id !== id); return { error: null }; },
        },
      } },
    };
    return { db, admin, userId, level } as unknown as Caller;
  };
  return { caller, roles, steps, of: (id: string) => roles.filter((r) => r.user_id === id).map((r) => r.role) };
}

describe("managing users", () => {
  it("lists everyone with their role, phones and state", async () => {
    const list = await listUsers(world().caller("me"));
    expect(list.map((u) => [u.id, u.role, u.devices, u.blocked])).toEqual([["me", "admin", 0, false], ["bo", "admin", 1, false], ["new", null, 0, false]]);
  });

  it("refuses anyone who isn't an admin, and an admin without the phone code", async () => {
    await expect(listUsers(world().caller("new"))).rejects.toThrow("notAdmin");
    await expect(setRole(world().caller("new"), "new", "admin")).rejects.toThrow("notAdmin");
    for (const act of [(c: Caller) => listUsers(c), (c: Caller) => setRole(c, "bo", null), (c: Caller) => setBlocked(c, "bo", true), (c: Caller) => resetTwoStep(c, "bo")]) {
      await expect(act(world("aal1").caller("me"))).rejects.toThrow("twoStep");
      await expect(act(world(null).caller("me"))).rejects.toThrow("twoStep");
    }
  });

  it("doesn't let an admin change their own access", async () => {
    const w = world();
    const me = w.caller("me");
    await expect(setRole(me, "me", "viewer")).rejects.toThrow("self");
    await expect(setBlocked(me, "me", true)).rejects.toThrow("self");
    await expect(resetTwoStep(me, "me")).rejects.toThrow("self");
    expect(w.of("me")).toEqual(["admin"]);
    expect(w.steps).toEqual([]);
  });

  it("replaces the role, and takes it away", async () => {
    const w = world();
    await setRole(w.caller("me"), "bo", "ops");
    expect(w.of("bo")).toEqual(["ops"]);
    await setRole(w.caller("me"), "bo", null);
    expect(w.of("bo")).toEqual([]);
    expect(w.of("me")).toEqual(["admin"]);
  });

  it("takes the role before blocking, logs it, and needs an unblock before a new role", async () => {
    const w = world();
    await setBlocked(w.caller("me"), "bo", true);
    expect(w.steps).toEqual(["remove", "ban 876000h", "log BLOCK bo by me"]);
    await expect(setRole(w.caller("me"), "bo", "viewer")).rejects.toThrow("blocked");
    await setBlocked(w.caller("me"), "bo", false);
    expect(w.of("bo")).toEqual([]);
    await setRole(w.caller("me"), "bo", "viewer");
    expect(w.of("bo")).toEqual(["viewer"]);
  });

  it("resets a lost phone, unfinished setups included", async () => {
    const w = world();
    expect(await resetTwoStep(w.caller("me"), "bo")).toBe(2);
    expect((await listUsers(w.caller("me"))).find((u) => u.id === "bo")?.devices).toBe(0);
  });

  it("shows people who wait first and blocked ones last", () => {
    const u = (email: string, role: AppRole | null, blocked = false): UserRow => ({ id: email, email, created_at: "", last_sign_in_at: null, confirmed: true, role, devices: 0, blocked });
    expect(sortUsers([u("a", null, true), u("c", "ops"), u("b", "admin"), u("z", null)]).map((x) => x.email)).toEqual(["z", "b", "c", "a"]);
    expect(highestRole(["viewer", "ops"])).toBe("ops");
  });
});
