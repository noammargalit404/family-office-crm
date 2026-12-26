// Two-step login: which step a signed-in user still has to do. The rules have no React, so they can be tested.
export type Factor = { id: string; friendly_name?: string | undefined; factor_type: string; status: string; created_at: string };
export type TwoStep = { step: "done" | "verify" | "enroll"; apps: Factor[] };

/**
 * `level` is what the session has proved so far: aal1 = password only, aal2 = password and code.
 * `all` must come from the server: a session saved before a phone was added doesn't list it.
 */
export function nextStep(level: string | null, all: Factor[]): TwoStep {
  const apps = all.filter((f) => f.factor_type === "totp" && f.status === "verified")
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  if (apps.length === 0) return { step: "enroll", apps };
  return { step: level === "aal2" ? "done" : "verify", apps };
}

/** The six digits of a typed or pasted code ("123 456"), or null while it isn't complete. */
export function cleanCode(text: string): string | null {
  const digits = text.normalize("NFKC").replace(/\D/g, "");
  return digits.length === 6 ? digits : null;
}

/** A name for a new authenticator that isn't taken yet; the server refuses duplicates. */
export function freeName(wanted: string, all: Factor[]): string {
  const taken = new Set(all.map((f) => f.friendly_name ?? ""));
  if (!taken.has(wanted)) return wanted;
  let n = 2;
  while (taken.has(`${wanted} ${n}`)) n++;
  return `${wanted} ${n}`;
}
