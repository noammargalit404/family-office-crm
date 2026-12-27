import { createFileRoute } from "@tanstack/react-router";

import { PagePlaceholder } from "@/components/page-placeholder";
import { TwoStepSettings } from "@/components/two-step";
import { useAuth } from "@/lib/auth";
import { LanguageSwitch, useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/_app/settings")({
  head: () => ({ meta: [{ title: "Settings | Family Office CRM" }] }),
  component: SettingsPage,
});

function SettingsPage() {
  const { session, roles } = useAuth();
  const { t } = useI18n();
  return (
    <PagePlaceholder title={t("settings.title")} description={t("settings.desc")}>
      <dl className="grid max-w-md grid-cols-[8rem_1fr] gap-y-2 text-sm">
        <dt className="text-muted-foreground">{t("settings.email")}</dt>
        <dd dir="ltr" className="text-start">{session?.user.email}</dd>
        <dt className="text-muted-foreground">{t("settings.roles")}</dt>
        <dd>{roles.map((r) => t(`role.${r}`)).join(", ")}</dd>
      </dl>
      <TwoStepSettings />
      <h2 className="mt-8 text-base font-semibold">{t("settings.language")}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t("settings.languageHint")}</p>
      <LanguageSwitch className="mt-2 text-sm" />
      <p className="mt-8 text-sm text-muted-foreground">{t("settings.later")}</p>
    </PagePlaceholder>
  );
}
