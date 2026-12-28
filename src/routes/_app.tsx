import { Link, Outlet, createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  ClipboardCheck, FileText, History, Inbox, LogOut, Settings, UserCog, Users, type LucideIcon,
} from "lucide-react";
import { useEffect } from "react";

import { TwoStepGate } from "@/components/two-step";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { LanguageSwitch, useI18n } from "@/lib/i18n";
import type { MessageKey } from "@/lib/i18n/en";

// Pathless layout: every page inside src/routes/_app/ requires a signed-in user who passed two-step login.
export const Route = createFileRoute("/_app")({
  component: AppLayout,
});

const NAV: { to: string; label: MessageKey; icon: LucideIcon; admin?: true }[] = [
  { to: "/inbox", label: "nav.inbox", icon: Inbox },
  { to: "/review", label: "nav.review", icon: ClipboardCheck },
  { to: "/clients", label: "nav.clients", icon: Users },
  { to: "/reports", label: "nav.reports", icon: FileText },
  { to: "/corrections", label: "nav.corrections", icon: History },
  { to: "/users", label: "nav.users", icon: UserCog, admin: true },
  { to: "/settings", label: "nav.settings", icon: Settings },
];

function AppLayout() {
  const { loading, session, roles, signOut } = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && !session) void navigate({ to: "/login" });
  }, [loading, session, navigate]);

  if (loading || !session) {
    return <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">{t("common.loading")}</div>;
  }

  return (
    <TwoStepGate>
    <div className="flex min-h-screen bg-background text-foreground print:block print:bg-white">
      <aside className="flex w-56 shrink-0 flex-col border-e bg-muted/30 print:hidden">
        <div className="px-4 py-4 text-sm font-semibold">{t("app.name")}</div>
        <nav className="flex-1 space-y-1 px-2">
          {NAV.filter((n) => !n.admin || roles.includes("admin")).map(({ to, label, icon: Icon }) => (
            <Link key={to} to={to}
              className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
              activeProps={{ className: "bg-accent font-medium text-foreground" }}>
              <Icon className="h-4 w-4" aria-hidden />
              {t(label)}
            </Link>
          ))}
        </nav>
        <div className="border-t px-4 py-3 text-xs text-muted-foreground">
          <div className="truncate" title={session.user.email ?? ""}>{session.user.email}</div>
          <div className="mt-0.5">{roles.length ? roles.map((r) => t(`role.${r}`)).join(", ") : t("common.noRole")}</div>
          <LanguageSwitch className="mt-2" />
          <Button variant="ghost" size="sm" className="mt-1 h-8 w-full justify-start px-2"
            onClick={() => void signOut()}>
            <LogOut className="me-2 h-4 w-4 rtl:rotate-180" aria-hidden /> {t("common.signOut")}
          </Button>
        </div>
      </aside>
      <main className="flex-1 overflow-auto print:overflow-visible">
        {roles.length === 0 ? <NoRole /> : <Outlet />}
      </main>
    </div>
    </TwoStepGate>
  );
}

function NoRole() {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-lg p-10">
      <h1 className="text-lg font-semibold">{t("access.waitingTitle")}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{t("access.waitingBody")}</p>
    </div>
  );
}
