import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { authenticatorName } from "@/lib/environment";
import { LanguageSwitch, useI18n } from "@/lib/i18n";
import { cleanCode, freeName, nextStep, type Factor } from "@/lib/two-step";

const KEY = "two-step";

/** What this session still has to do. Asks the server for the user's authenticator apps. */
export function useTwoStep() {
  const { session } = useAuth();
  return useQuery({
    queryKey: [KEY, session?.user.id, session?.access_token],
    enabled: !!session,
    staleTime: Infinity,
    queryFn: async () => {
      const level = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (level.error) throw level.error;
      const list = await supabase.auth.mfa.listFactors();
      if (list.error) throw list.error;
      return { ...nextStep(level.data.currentLevel, list.data.all), all: list.data.all as Factor[] };
    },
  });
}

/** Shows the app only after the second step; nothing inside is loaded before that. */
export function TwoStepGate({ children }: { children: ReactNode }) {
  const { signOut } = useAuth();
  const { t } = useI18n();
  const qc = useQueryClient();
  const q = useTwoStep();
  // The session gets a new token now and then; keep the page open while the check repeats,
  // also when the connection drops for a moment.
  const [passed, setPassed] = useState(false);
  if (q.data?.step === "done" && !passed) setPassed(true);
  if (q.data && q.data.step !== "done" && passed) setPassed(false);
  if (q.data?.step === "done" || (passed && !q.data)) return <>{children}</>;

  const refresh = () => qc.invalidateQueries({ queryKey: [KEY] });
  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/40 px-4 py-8">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="flex items-start justify-between gap-2">
            <CardTitle>{t("two.title")}</CardTitle>
            <LanguageSwitch />
          </div>
          {q.data && <CardDescription>{t(q.data.step === "verify" ? "two.verifyHint" : "two.enrollHint")}</CardDescription>}
        </CardHeader>
        <CardContent className="space-y-4">
          {q.isLoading && <p className="text-sm text-muted-foreground">{t("common.loading")}</p>}
          {q.error && (
            <div role="alert" className="space-y-2 text-sm text-destructive">
              <p>{t("common.couldntLoad", { error: q.error.message })}</p>
              <Button size="sm" variant="outline" onClick={() => void q.refetch()}>{t("two.retry")}</Button>
            </div>
          )}
          {q.data?.step === "verify" && <VerifyCode apps={q.data.apps} onDone={refresh} />}
          {q.data?.step === "enroll" && <AddApp all={q.data.all} onDone={refresh} />}
          <button type="button" className="w-full text-center text-sm text-muted-foreground hover:text-foreground" onClick={() => void signOut()}>
            {t("common.signOut")}
          </button>
        </CardContent>
      </Card>
    </div>
  );
}

/** The six-digit field, shared by sign-in and setup. */
function CodeForm({ factorId, submit, onDone }: { factorId: string; submit: string; onDone: () => Promise<unknown> }) {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const code = cleanCode(text);
    if (!code) { setError(t("two.sixDigits")); return; }
    setBusy(true);
    setError(null);
    const res = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
    if (res.error) {
      setError(res.error.code === "mfa_verification_failed" ? t("two.wrongCode") : res.error.message);
      setText("");
    } else {
      await onDone();
    }
    setBusy(false);
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      <div className="space-y-2">
        <Label htmlFor="two-step-code">{t("two.code")}</Label>
        <Input id="two-step-code" dir="ltr" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={10}
          className="text-center text-lg tracking-widest" value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button type="submit" className="w-full" disabled={busy}>{busy ? t("login.wait") : submit}</Button>
    </form>
  );
}

function VerifyCode({ apps, onDone }: { apps: Factor[]; onDone: () => Promise<unknown> }) {
  const { t } = useI18n();
  const [id, setId] = useState(apps[0]!.id);
  return (
    <>
      {apps.length > 1 && (
        <div className="space-y-2">
          <Label htmlFor="two-step-app">{t("two.whichApp")}</Label>
          <select id="two-step-app" className="h-9 w-full rounded-md border bg-background px-3 text-sm" value={id} onChange={(e) => setId(e.target.value)}>
            {apps.map((a) => <option key={a.id} value={a.id}>{a.friendly_name || t("two.appName")}</option>)}
          </select>
        </div>
      )}
      <CodeForm key={id} factorId={id} submit={t("login.signin")} onDone={onDone} />
      <p className="text-xs text-muted-foreground">{t("two.lost")}</p>
    </>
  );
}

/** Adds an authenticator app: QR code to scan, then a first code to prove it works. */
export function AddApp({ all, onDone }: { all: Factor[]; onDone: () => Promise<unknown> }) {
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [setup, setSetup] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    // Setups that were started and never finished.
    const stale = all.filter((f) => f.status === "unverified");
    for (const f of stale) await supabase.auth.mfa.unenroll({ factorId: f.id });
    const res = await supabase.auth.mfa.enroll({
      factorType: "totp", issuer: authenticatorName(import.meta.env["VITE_SUPABASE_PROJECT_ID"] as string | undefined), friendlyName: freeName(name.trim() || t("two.appName"), all),
    });
    if (res.error) setError(res.error.message);
    else setSetup({ id: res.data.id, qr: res.data.totp.qr_code, secret: res.data.totp.secret });
    setBusy(false);
  }

  if (!setup) {
    return (
      <div className="space-y-3">
        <p className="text-sm">{t("two.getApp")}</p>
        <div className="space-y-2">
          <Label htmlFor="two-step-name">{t("two.nameLabel")}</Label>
          <Input id="two-step-name" maxLength={40} placeholder={t("two.appName")} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button className="w-full" disabled={busy} onClick={() => void start()}>{busy ? t("login.wait") : t("two.start")}</Button>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <p className="text-sm">{t("two.scan")}</p>
      <img src={setup.qr} alt={t("two.qrAlt")} className="mx-auto h-48 w-48 rounded-md bg-white p-2" />
      <details className="text-sm">
        <summary className="cursor-pointer text-muted-foreground">{t("two.cantScan")}</summary>
        <code dir="ltr" className="mt-2 block break-all rounded bg-muted p-2 text-center">{setup.secret}</code>
      </details>
      <CodeForm factorId={setup.id} submit={t("two.confirm")} onDone={onDone} />
    </div>
  );
}

/** Settings: the user's authenticator apps. The last one can't be removed. */
export function TwoStepSettings() {
  const { t, date } = useI18n();
  const qc = useQueryClient();
  const q = useTwoStep();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const apps = q.data?.apps ?? [];
  const refresh = async () => { setAdding(false); await qc.invalidateQueries({ queryKey: [KEY] }); };

  async function remove(id: string) {
    setError(null);
    const res = await supabase.auth.mfa.unenroll({ factorId: id });
    if (res.error) setError(res.error.message);
    setRemoving(null);
    await refresh();
  }

  return (
    <section className="mt-8 max-w-md">
      <h2 className="text-base font-semibold">{t("two.title")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("two.settingsHint")}</p>
      <ul className="mt-3 divide-y rounded-md border">
        {apps.map((a) => (
          <li key={a.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
            <span><bdi>{a.friendly_name || t("two.appName")}</bdi> <span className="text-muted-foreground">· {date(a.created_at.slice(0, 10))}</span></span>
            {apps.length > 1 && (removing === a.id ? (
              <span className="flex gap-1">
                <Button size="sm" variant="destructive" onClick={() => void remove(a.id)}>{t("two.removeYes")}</Button>
                <Button size="sm" variant="ghost" onClick={() => setRemoving(null)}>{t("common.cancel")}</Button>
              </span>
            ) : <Button size="sm" variant="ghost" onClick={() => setRemoving(a.id)}>{t("two.remove")}</Button>)}
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
      {adding && q.data ? <div className="mt-4 rounded-md border p-4"><AddApp all={q.data.all} onDone={refresh} /></div>
        : <Button size="sm" variant="outline" className="mt-3" onClick={() => setAdding(true)}>{t("two.addAnother")}</Button>}
    </section>
  );
}
