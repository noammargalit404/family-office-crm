// Security rules of this app, checked on its own source code. When one of these fails, a change broke a rule:
// fix the change. Loosen a rule here only after the company approved it.
import { describe, expect, it } from "vitest";

import { LIVE_PROJECT_ID, authenticatorName, isTestCopy } from "./environment";

const files = Object.entries(import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>)
  .filter(([path]) => !/\.test\.tsx?$|^\/src\/test\//.test(path));
const where = (test: (code: string, path: string) => boolean) => files.filter(([path, code]) => test(code, path)).map(([path]) => path).sort();
const source = (path: string) => files.find(([p]) => p === path)?.[1] ?? "";

describe("security rules", () => {
  it("reads the source code", () => expect(files.length).toBeGreaterThan(50));

  it("talks to no outside address except the approved ones", () => {
    const approved = ["ai.gateway.lovable.dev", "connector-gateway.lovable.dev", "lovable.dev", "localhost"];
    const hosts = new Set(files.flatMap(([, code]) => [...code.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map((m) => m[1]!.toLowerCase())));
    expect([...hosts].filter((h) => !approved.includes(h) && h !== "www.w3.org")).toEqual([]);
  });

  it("sends files to outside AI in one place only, and only when the server setting is on", () => {
    expect(where((code) => /ai\.gateway/.test(code))).toEqual(["/src/lib/read-statement.server.ts"]);
    const reader = source("/src/lib/read-statement.server.ts");
    expect(reader).toContain('const aiAllowed = () => process.env["AI_READING"] === "on";');
    // Every way to the AI has a check that stops when it is off.
    const calls = reader.split("await callAi(").length - 1;
    expect(calls).toBeGreaterThan(0);
    expect(reader.split("if (!aiAllowed())").length - 1).toBe(calls);
  });

  it("keeps the database's master key out of pages and components", () => {
    expect(where((code, path) => /SERVICE_ROLE/.test(code) && !path.startsWith("/src/integrations/supabase/"))).toEqual([]);
    expect(where((code, path) => /^import .*client\.server/m.test(code) && !/\.server\.ts$|^\/src\/routes\/api\//.test(path))).toEqual([]);
  });

  it("asks who is calling in every server function", () => {
    for (const [path, code] of files) {
      const made = code.split(/createServerFn\(\{/).length - 1;
      if (made) expect([path, code.split(".middleware([requireSupabaseAuth])").length - 1]).toEqual([path, made]);
    }
    expect(where((code, path) => path.startsWith("/src/routes/api/") && !/authenticateCronRequest\(/.test(code))).toEqual([]);
  });

  it("opens the app only after two-step login", () => {
    expect(source("/src/routes/_app.tsx")).toContain("<TwoStepGate>");
    expect(source("/src/lib/users.server.ts")).toContain('if (level !== "aal2") throw new UsersError("twoStep");');
  });

  it("knows the real app from the test copy", () => {
    expect([isTestCopy(LIVE_PROJECT_ID), isTestCopy("another"), isTestCopy(undefined)]).toEqual([false, true, false]);
    expect([authenticatorName(LIVE_PROJECT_ID), authenticatorName("another")]).toEqual(["Tikly", "Tikly TEST"]);
  });
});
