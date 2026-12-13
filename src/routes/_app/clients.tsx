import { createFileRoute } from "@tanstack/react-router";

import { PagePlaceholder } from "@/components/page-placeholder";

export const Route = createFileRoute("/_app/clients")({
  head: () => ({ meta: [{ title: "Clients | Family Office CRM" }] }),
  component: () => (
    <PagePlaceholder
      title="Clients"
      description="Clients, households and entities, with the names each source uses for them."
    />
  ),
});
