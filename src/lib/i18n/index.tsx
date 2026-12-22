// Languages: texts, text direction (Hebrew is right to left), and number/date formatting.
// To add a language: add a file like he.ts, then an entry in LANGUAGES (core.ts).
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import type { MessageKey } from "./en";

export * from "./core";
import { LANGUAGES, DEFAULT_LANG, translate, formatNumber, formatDate, formatDateTime, STORAGE_KEY, type Lang, type Dir, type Vars } from "./core";

type I18n = {
  lang: Lang;
  dir: Dir;
  setLang: (l: Lang) => void;
  t: (key: MessageKey, vars?: Vars) => string;
  num: (n: number, maxDecimals?: number) => string;
  date: (iso: string | null | undefined) => string;
  dateTime: (ts: string | Date) => string;
};

const I18nContext = createContext<I18n | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(DEFAULT_LANG);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === "he" || saved === "en") setLangState(saved);
    } catch {
      // storage unavailable: keep the default
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = LANGUAGES[lang].dir;
  }, [lang]);

  const setLang = useCallback((l: Lang) => {
    setLangState(l);
    try {
      localStorage.setItem(STORAGE_KEY, l);
    } catch {
      // not saved; still applies for this visit
    }
  }, []);

  const value = useMemo<I18n>(() => ({
    lang,
    dir: LANGUAGES[lang].dir,
    setLang,
    t: (key, vars) => translate(lang, key, vars),
    num: (n, d) => formatNumber(lang, n, d),
    date: (iso) => formatDate(lang, iso),
    dateTime: (ts) => formatDateTime(lang, ts),
  }), [lang, setLang]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** Text direction for components that need it explicitly (e.g. Radix Select). Safe outside the provider. */
export function useDir(): Dir {
  return useContext(I18nContext)?.dir ?? "ltr";
}

export function useI18n(): I18n {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used inside <I18nProvider>");
  return ctx;
}

/** Language switch (sidebar, sign-in page, settings). */
export function LanguageSwitch({ className = "" }: { className?: string }) {
  const { lang, setLang, t } = useI18n();
  return (
    <div className={`flex items-center gap-1 text-xs ${className}`} role="group" aria-label={t("common.language")}>
      {(Object.keys(LANGUAGES) as Lang[]).map((l) => (
        <button key={l} type="button" onClick={() => setLang(l)} aria-pressed={lang === l} lang={l}
          className={`rounded px-2 py-1 ${lang === l ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
          {LANGUAGES[l].label}
        </button>
      ))}
    </div>
  );
}
