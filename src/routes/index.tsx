import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/")({
  head: () => ({ meta: [{ title: "Family Office CRM" }] }),
  component: Index,
});

// Send people to the app or the sign-in page.
function Index() {
  const { loading, session } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  useEffect(() => {
    if (!loading) void navigate({ to: session ? "/inbox" : "/login", replace: true });
  }, [loading, session, navigate]);
  return <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">{t("common.loading")}</div>;
}
