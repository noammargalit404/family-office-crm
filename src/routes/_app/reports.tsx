import { createFileRoute } from "@tanstack/react-router";

import { PagePlaceholder } from "@/components/page-placeholder";

export const Route = createFileRoute("/_app/reports")({
  head: () => ({ meta: [{ title: "Reports | Family Office CRM" }] }),
  component: () => (
    <PagePlaceholder
      title="Reports"
      description="One report per client from approved figures only, split into bank-fed positions, closed and external funds, and structured notes."
    />
  ),
});
