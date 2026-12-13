import { createFileRoute } from "@tanstack/react-router";

import { PagePlaceholder } from "@/components/page-placeholder";

export const Route = createFileRoute("/_app/inbox")({
  head: () => ({ meta: [{ title: "Inbox | Family Office CRM" }] }),
  component: () => (
    <PagePlaceholder
      title="Inbox"
      description="Incoming bank-feed files, fund and administrator statements, and emails. Uploads and the email inbox arrive in a later step."
    />
  ),
});
