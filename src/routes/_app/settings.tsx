import { createFileRoute } from "@tanstack/react-router";

import { PagePlaceholder } from "@/components/page-placeholder";
import { ROLE_LABELS, useAuth } from "@/lib/auth";

export const Route = createFileRoute("/_app/settings")({
  head: () => ({ meta: [{ title: "Settings | Family Office CRM" }] }),
  component: SettingsPage,
});

function SettingsPage() {
  const { session, roles } = useAuth();
  return (
    <PagePlaceholder title="Settings" description="Your account and access.">
      <dl className="grid max-w-md grid-cols-[8rem_1fr] gap-y-2 text-sm">
        <dt className="text-muted-foreground">Email</dt>
        <dd>{session?.user.email}</dd>
        <dt className="text-muted-foreground">Roles</dt>
        <dd>{roles.map((r) => ROLE_LABELS[r]).join(", ")}</dd>
      </dl>
      <p className="mt-6 text-sm text-muted-foreground">
        Managing other users' roles comes in a later step.
      </p>
    </PagePlaceholder>
  );
}
