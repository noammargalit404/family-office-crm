import { Link, Outlet, createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  ClipboardCheck, FileText, History, Inbox, LogOut, Settings, Users, type LucideIcon,
} from "lucide-react";
import { useEffect } from "react";

import { Button } from "@/components/ui/button";
import { ROLE_LABELS, useAuth } from "@/lib/auth";

// Pathless layout: every page inside src/routes/_app/ requires a signed-in user.
export const Route = createFileRoute("/_app")({
  component: AppLayout,
});

const NAV: { to: string; label: string; icon: LucideIcon }[] = [
  { to: "/inbox", label: "Inbox", icon: Inbox },
  { to: "/review", label: "Review queue", icon: ClipboardCheck },
  { to: "/clients", label: "Clients", icon: Users },
  { to: "/reports", label: "Reports", icon: FileText },
  { to: "/corrections", label: "Corrections", icon: History },
  { to: "/settings", label: "Settings", icon: Settings },
];

function AppLayout() {
  const { loading, session, roles, signOut } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && !session) void navigate({ to: "/login" });
  }, [loading, session, navigate]);

  if (loading || !session) {
    return <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">Loading…</div>;
  }

  return (
    <div className="flex min-h-screen bg-background text-foreground print:block print:bg-white">
      <aside className="flex w-56 shrink-0 flex-col border-r bg-muted/30 print:hidden">
        <div className="px-4 py-4 text-sm font-semibold">Family Office CRM</div>
        <nav className="flex-1 space-y-1 px-2">
          {NAV.map(({ to, label, icon: Icon }) => (
            <Link key={to} to={to}
              className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
              activeProps={{ className: "bg-accent font-medium text-foreground" }}>
              <Icon className="h-4 w-4" aria-hidden />
              {label}
            </Link>
          ))}
        </nav>
        <div className="border-t px-4 py-3 text-xs text-muted-foreground">
          <div className="truncate" title={session.user.email ?? ""}>{session.user.email}</div>
          <div className="mt-0.5">{roles.length ? roles.map((r) => ROLE_LABELS[r]).join(", ") : "No role yet"}</div>
          <Button variant="ghost" size="sm" className="mt-2 h-8 w-full justify-start px-2"
            onClick={() => void signOut()}>
            <LogOut className="mr-2 h-4 w-4" aria-hidden /> Sign out
          </Button>
        </div>
      </aside>
      <main className="flex-1 overflow-auto print:overflow-visible">
        {roles.length === 0 ? <NoRole /> : <Outlet />}
      </main>
    </div>
  );
}

function NoRole() {
  return (
    <div className="mx-auto max-w-lg p-10">
      <h1 className="text-lg font-semibold">Waiting for access</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        You're signed in, but no role has been assigned to your account yet. Ask an admin to give you
        a role (Admin, Operations, Relationship manager or Viewer). Client data stays hidden until then.
      </p>
    </div>
  );
}
