import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { FileText } from "lucide-react";

import { PagePlaceholder } from "@/components/page-placeholder";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { isCounted } from "@/lib/positions";
import { supabase } from "@/integrations/supabase/client";
import { formatTotals, type Totals } from "@/lib/holdings";
import { shortAccount } from "@/lib/client-match";
import { LANGUAGES, useI18n, ltr } from "@/lib/i18n";
import { normalizeName } from "@/lib/names";
import { useClientAccounts } from "@/lib/use-client-accounts";

export const Route = createFileRoute("/_app/reports/")({
  head: () => ({ meta: [{ title: "Reports | Family Office CRM" }] }),
  component: ReportsPage,
});

type Summary = { id: string; name: string; holdings: number; totals: Totals; oldest: string | null; newest: string | null };

function ReportsPage() {
  const { t, lang, date } = useI18n();
  const locale = LANGUAGES[lang].locale;
  const accounts = useClientAccounts();
  const data = useQuery({
    queryKey: ["reports", "summary"],
    queryFn: async () => {
      const [ents, pos] = await Promise.all([
        supabase.from("entities").select("id, display_name").order("display_name"),
        supabase.from("current_positions").select("entity_id, nav, currency, as_of_date, suppressed, not_in_latest_bank_file"),
      ]);
      if (ents.error) throw ents.error;
      if (pos.error) throw pos.error;
      const by = new Map<string, Summary>();
      for (const e of ents.data) by.set(e.id, { id: e.id, name: e.display_name, holdings: 0, totals: {}, oldest: null, newest: null });
      for (const p of pos.data) {
        if (!isCounted(p) || !p.entity_id) continue;
        const s = by.get(p.entity_id);
        if (!s) continue;
        s.holdings++;
        if (p.nav !== null) s.totals[p.currency ?? "?"] = (s.totals[p.currency ?? "?"] ?? 0) + p.nav;
        if (p.as_of_date) {
          if (!s.oldest || p.as_of_date < s.oldest) s.oldest = p.as_of_date;
          if (!s.newest || p.as_of_date > s.newest) s.newest = p.as_of_date;
        }
      }
      return [...by.values()];
    },
  });

  const sharesName = (s: Summary) => {
    const key = normalizeName(s.name).exactKey;
    return (data.data ?? []).some((o) => o.id !== s.id && normalizeName(o.name).exactKey === key);
  };

  return (
    <PagePlaceholder
      title={t("reports.title")}
      description={t("reports.desc")}
    >
      {data.isLoading ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : data.error ? (
        <p role="alert" className="text-sm text-destructive">{t("common.couldntLoad", { error: data.error.message })}</p>
      ) : (data.data ?? []).length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">{t("reports.noClients")}</div>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("reports.colClient")}</TableHead>
                <TableHead className="text-end">{t("reports.colApproved")}</TableHead>
                <TableHead>{t("reports.colTotal")}</TableHead>
                <TableHead>{t("reports.colDates")}</TableHead>
                <TableHead><span className="sr-only">{t("reports.create")}</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.data!.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="font-medium">
                    <div dir="auto">{s.name}</div>
                    {sharesName(s) && (
                      <div className="text-xs font-normal text-muted-foreground">
                        {accounts.data?.get(s.id)?.length
                          ? t("clients.sameNameAccounts", { accounts: accounts.data.get(s.id)!.map((a) => ltr(shortAccount(a))).join(", ") })
                          : t("clients.sameNameNoAccount")}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-end tabular-nums">{s.holdings}</TableCell>
                  <TableCell className="tabular-nums">{s.holdings ? ltr(formatTotals(s.totals, locale)) : "—"}</TableCell>
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                    {s.oldest ? (s.oldest === s.newest ? date(s.oldest) : t("reports.dateRange", { from: date(s.oldest), to: date(s.newest) })) : "—"}
                  </TableCell>
                  <TableCell className="text-end">
                    {s.holdings > 0 ? (
                      <Button asChild size="sm" variant="outline">
                        <Link to="/reports/$clientId" params={{ clientId: s.id }}>
                          <FileText className="me-1 h-4 w-4" aria-hidden /> {t("reports.create")}
                        </Link>
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">{t("reports.nothing")}</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </PagePlaceholder>
  );
}
