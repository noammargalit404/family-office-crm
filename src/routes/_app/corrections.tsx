import { createFileRoute } from "@tanstack/react-router";

import { PagePlaceholder } from "@/components/page-placeholder";

export const Route = createFileRoute("/_app/corrections")({
  head: () => ({ meta: [{ title: "Corrections | Family Office CRM" }] }),
  component: () => (
    <PagePlaceholder
      title="Corrections"
      description="Every manual fix ops made, applied automatically to later files. Rules can be revoked here."
    />
  ),
});
