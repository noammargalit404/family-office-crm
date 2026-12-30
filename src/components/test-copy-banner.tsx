import { isTestCopy } from "@/lib/environment";
import { useI18n } from "@/lib/i18n";

/** Shown on every page of the test copy, printed reports included, so it is never mistaken for the real app. */
export function TestCopyBanner() {
  const { t } = useI18n();
  if (!isTestCopy(import.meta.env["VITE_SUPABASE_PROJECT_ID"] as string | undefined)) return null;
  return <p role="note" className="bg-amber-400 px-4 py-1.5 text-center text-sm font-medium text-black">{t("app.testCopy")}</p>;
}
