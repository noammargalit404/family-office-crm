import { CLASS_COLORS, type Allocation } from "@/lib/allocation";
import { LANGUAGES, useI18n } from "@/lib/i18n";

// Numbers and currency codes keep a fixed order inside right-to-left text.
const iso = (x: string) => `\u2066${x}\u2069`;

/** A stacked bar of investment types. In Hebrew it fills from the right. */
export function AllocationBar({ allocation, className = "h-3" }: { allocation: Allocation; className?: string }) {
  const { t, lang } = useI18n();
  const locale = LANGUAGES[lang].locale;
  const label = allocation.slices
    .map((s) => `${t(`class.${s.key}`)} ${Math.round(s.share * 100)}%`)
    .join(", ");
  return (
    <div className={`flex w-full overflow-hidden rounded-full bg-muted ${className}`} role="img" aria-label={label}>
      {allocation.slices.filter((s) => s.share > 0).map((s) => (
        <div key={s.key} style={{ width: `${s.share * 100}%`, backgroundColor: CLASS_COLORS[s.key] }}
          title={`${t(`class.${s.key}`)}: ${s.value.toLocaleString(locale, { maximumFractionDigits: 0 })} ${allocation.currency} (${Math.round(s.share * 100)}%)`} />
      ))}
    </div>
  );
}

/** Full allocation: bar plus a legend with value and share per type, one block per currency. */
export function AllocationCard({ allocations }: { allocations: Allocation[] }) {
  const { t, lang } = useI18n();
  const locale = LANGUAGES[lang].locale;
  const amount = (v: number, ccy: string) =>
    iso(`${v.toLocaleString(locale, { maximumFractionDigits: 0 })} ${ccy === "?" ? t("alloc.noCurrency") : ccy}`);
  const pct = (v: number) => iso(v.toLocaleString(locale, { style: "percent", maximumFractionDigits: 1 }));

  return (
    <section className="rounded-lg border p-4">
      <h2 className="text-base font-semibold">{t("alloc.title")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("alloc.desc")}</p>
      {allocations.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">{t("alloc.none")}</p>
      ) : (
        <div className="mt-4 space-y-6">
          {allocations.map((a) => (
            <div key={a.currency}>
              <div className="mb-2 flex flex-wrap items-baseline gap-x-3">
                {allocations.length > 1 && (
                  <span className="text-sm font-medium">
                    {t("alloc.perCurrency", { ccy: a.currency === "?" ? t("alloc.noCurrency") : a.currency })}
                  </span>
                )}
                <span className="text-lg font-semibold tabular-nums">{amount(a.total, a.currency)}</span>
                <span className="text-xs text-muted-foreground">{t("alloc.holdings", { n: a.count })}</span>
              </div>
              <AllocationBar allocation={a} className="h-4" />
              <ul className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
                {a.slices.map((s) => (
                  <li key={s.key} className="flex items-center gap-2 text-sm">
                    <span className="h-3 w-3 shrink-0 rounded-sm" style={{ backgroundColor: CLASS_COLORS[s.key] }} aria-hidden />
                    <span className="flex-1">{t(`class.${s.key}`)}</span>
                    <span className="tabular-nums text-muted-foreground">{amount(s.value, a.currency)}</span>
                    <span className="w-14 text-end font-medium tabular-nums">{pct(s.share)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {allocations.length > 1 && <p className="text-xs text-muted-foreground">{t("alloc.notConverted")}</p>}
        </div>
      )}
    </section>
  );
}
