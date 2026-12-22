// Languages without React: texts, direction and number/date formatting.
import { en, type MessageKey } from "./en";
import { he } from "./he";

export type Lang = "he" | "en";
export type Dir = "rtl" | "ltr";

export const LANGUAGES: Record<Lang, { label: string; dir: Dir; locale: string; messages: Record<MessageKey, string> }> = {
  he: { label: "עברית", dir: "rtl", locale: "he-IL", messages: he },
  en: { label: "English", dir: "ltr", locale: "en-GB", messages: en },
};

export const DEFAULT_LANG: Lang = "he";
export const STORAGE_KEY = "fo_lang";

/** Keeps a number with its sign and currency code in one fixed left-to-right order inside Hebrew text. */
export function ltr(text: string): string {
  return `\u2066${text}\u2069`;
}

export type Vars = Record<string, string | number>;

export function translate(lang: Lang, key: MessageKey, vars?: Vars): string {
  const text = LANGUAGES[lang].messages[key] ?? en[key] ?? key;
  return vars ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : text;
}

export function formatNumber(lang: Lang, n: number, maxDecimals = 0): string {
  return n.toLocaleString(LANGUAGES[lang].locale, { maximumFractionDigits: maxDecimals });
}

/** ISO date (YYYY-MM-DD) -> 31.12.2026 in Hebrew, 31/12/2026 in English. */
export function formatDate(lang: Lang, iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(LANGUAGES[lang].locale);
}

/** 31 December 2026 / 31 בדצמבר 2026 */
export function formatLongDate(lang: Lang, iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return d.toLocaleDateString(LANGUAGES[lang].locale, { day: "numeric", month: "long", year: "numeric" });
}

export function formatDateTime(lang: Lang, ts: string | Date): string {
  return new Date(ts).toLocaleString(LANGUAGES[lang].locale, { dateStyle: "short", timeStyle: "short" });
}
