import { createFileRoute } from "@tanstack/react-router";

import { PagePlaceholder } from "@/components/page-placeholder";

export const Route = createFileRoute("/_app/review")({
  head: () => ({ meta: [{ title: "Review queue | Family Office CRM" }] }),
  component: () => (
    <PagePlaceholder
      title="Review queue"
      description="Extracted holdings waiting for ops approval, with flags for stale dates, valuation jumps and unmatched clients."
    />
  ),
});
