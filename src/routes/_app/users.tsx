import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { PagePlaceholder } from "@/components/page-placeholder";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import type { MessageKey } from "@/lib/i18n/en";
import { ROLES, isWaiting, sortUsers, type AppRole, type UserRow } from "@/lib/users";
import { listUsersFn, resetTwoStepFn, setBlockedFn, setRoleFn } from "@/lib/users.functions";

export const Route = createFileRoute("/_app/users")({
  head: () => ({ meta: [{ title: "Users | Family Office CRM" }] }),
  component: UsersPage,
});

const KNOWN = ["twoStep", "notAdmin", "self", "blocked"];

type Action = { ask: MessageKey; confirm: MessageKey; done: MessageKey; run: () => Promise<unknown> };

function UsersPage() {
  const { roles, session } = useAuth();
  const { t, dateTime } = useI18n();
  const qc = useQueryClient();
  const isAdmin = roles.includes("admin");
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const q = useQuery({ queryKey: ["users"], enabled: isAdmin, queryFn: () => listUsersFn() });

  const explain = (e: unknown) => {
    const m = e instanceof Error ? e.message : String(e);
    return KNOWN.includes(m) ? t(`users.err.${m}` as MessageKey) : m;
  };
  async function run(user: UserRow, a: Action) {
    setMessage(null);
    try {
      await a.run();
      setMessage({ error: false, text: t(a.done, { email: user.email ?? "—" }) });
    } catch (e) {
      setMessage({ error: true, text: t("users.failed", { error: explain(e) }) });
    }
    await qc.invalidateQueries({ queryKey: ["users"] });
  }

  if (!isAdmin) return <PagePlaceholder title={t("users.title")} description={t("users.err.notAdmin")}>{" "}</PagePlaceholder>;
  const users = sortUsers(q.data ?? []);
  const waiting = users.filter(isWaiting).length;

  return (
    <PagePlaceholder title={t("users.title")} description={t("users.desc")}>
      {waiting > 0 && <p className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:bg-amber-950/30">{t("users.waiting", { n: waiting })}</p>}
      {message && <p role={message.error ? "alert" : "status"} className={`mb-4 text-sm ${message.error ? "text-destructive" : "text-emerald-700"}`}>{message.text}</p>}
      {q.isLoading && <p className="text-sm text-muted-foreground">{t("common.loading")}</p>}
      {q.error && <p role="alert" className="text-sm text-destructive">{t("common.couldntLoad", { error: explain(q.error) })}</p>}
      {q.data && (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("users.col.user")}</TableHead>
                <TableHead>{t("users.col.role")}</TableHead>
                <TableHead>{t("users.col.phone")}</TableHead>
                <TableHead>{t("users.col.lastSeen")}</TableHead>
                <TableHead><span className="sr-only">{t("users.col.actions")}</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => (
                <Row key={`${u.id}|${u.role ?? ""}|${u.blocked}`} u={u} me={u.id === session?.user.id} run={run}
                  lastSeen={u.last_sign_in_at ? dateTime(u.last_sign_in_at) : t("users.never")} />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      <h2 className="mt-8 text-base font-semibold">{t("users.addTitle")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("users.addBody")}</p>
      <h2 className="mt-6 text-base font-semibold">{t("users.rolesTitle")}</h2>
      <dl className="mt-2 grid max-w-2xl grid-cols-[10rem_1fr] gap-y-2 text-sm">
        {ROLES.map((r) => (
          <div key={r} className="contents">
            <dt className="font-medium">{t(`role.${r}`)}</dt>
            <dd className="text-muted-foreground">{t(`users.role.${r}`)}</dd>
          </div>
        ))}
      </dl>
    </PagePlaceholder>
  );
}

function Row({ u, me, lastSeen, run }: { u: UserRow; me: boolean; lastSeen: string; run: (u: UserRow, a: Action) => Promise<void> }) {
  const { t } = useI18n();
  const [role, setRole] = useState<AppRole | "">(u.role ?? "");
  const [pending, setPending] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const cancel = () => { setPending(null); setRole(u.role ?? ""); };

  const pick = (next: AppRole | "") => {
    setRole(next);
    setPending(next === (u.role ?? "") ? null : {
      ask: next === "admin" ? "users.askAdmin" : next ? "users.askRole" : "users.askNoRole", confirm: "users.save", done: next ? "users.doneRole" : "users.doneNoRole",
      run: () => setRoleFn({ data: { userId: u.id, role: next || null } }),
    });
  };
  const small = "h-7 px-2 text-xs";
  return (
    <TableRow className={u.blocked ? "text-muted-foreground" : ""}>
      <TableCell>
        <bdi className="font-medium">{u.email ?? "—"}</bdi>
        <div className="mt-1 flex flex-wrap gap-1">
          {me && <Badge variant="outline">{t("users.you")}</Badge>}
          {u.blocked && <Badge variant="destructive">{t("users.blocked")}</Badge>}
          {isWaiting(u) && <Badge variant="secondary">{t("users.waitingBadge")}</Badge>}
          {!u.confirmed && <Badge variant="outline">{t("users.unconfirmed")}</Badge>}
        </div>
      </TableCell>
      <TableCell>
        <select aria-label={t("users.roleOf", { email: u.email ?? "—" })} className="h-9 rounded-md border bg-background px-2 text-sm disabled:opacity-60"
          value={role} disabled={me || u.blocked || busy} onChange={(e) => pick(e.target.value as AppRole | "")}>
          <option value="">{t("common.noRole")}</option>
          {ROLES.map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}
        </select>
      </TableCell>
      <TableCell className="text-sm">{u.devices ? t("users.phoneSet", { n: u.devices }) : t("users.phoneNone")}</TableCell>
      <TableCell className="text-sm">{lastSeen}</TableCell>
      <TableCell className="text-end">
        {me ? <span className="text-xs text-muted-foreground">{t("users.selfHint")}</span> : pending ? (
          <div className="ms-auto max-w-64 space-y-1 text-start">
            <p className="whitespace-normal text-xs">{t(pending.ask)}</p>
            <div className="flex gap-1">
              <Button size="sm" className={small} disabled={busy}
                onClick={async () => { setBusy(true); await run(u, pending); setBusy(false); cancel(); }}>{t(busy ? "common.saving" : pending.confirm)}</Button>
              <Button size="sm" variant="ghost" className={small} disabled={busy} onClick={cancel}>{t("common.cancel")}</Button>
            </div>
          </div>
        ) : (
          <div className="flex justify-end gap-1">
            {u.devices > 0 && (
              <Button size="sm" variant="ghost" className={small} onClick={() => setPending({
                ask: "users.askReset", confirm: "users.reset", done: "users.doneReset", run: () => resetTwoStepFn({ data: { userId: u.id } }),
              })}>{t("users.reset")}</Button>
            )}
            <Button size="sm" variant="ghost" className={small} onClick={() => setPending(u.blocked
              ? { ask: "users.askUnblock", confirm: "users.unblock", done: "users.doneUnblock", run: () => setBlockedFn({ data: { userId: u.id, blocked: false } }) }
              : { ask: "users.askBlock", confirm: "users.block", done: "users.doneBlock", run: () => setBlockedFn({ data: { userId: u.id, blocked: true } }) })}>
              {t(u.blocked ? "users.unblock" : "users.block")}
            </Button>
          </div>
        )}
      </TableCell>
    </TableRow>
  );
}
