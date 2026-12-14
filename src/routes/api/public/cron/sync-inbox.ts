import { createFileRoute } from "@tanstack/react-router";

import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

// Called by Lovable's scheduler with the LOVABLE_CRON_SECRET bearer token. No user session:
// uses the server-only admin client.
export const Route = createFileRoute("/api/public/cron/sync-inbox")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { importNewEmails } = await import("@/lib/email-import.server");
          const summary = await importNewEmails(supabaseAdmin);
          return Response.json({ ok: true, ...summary, ranAt: new Date().toISOString() });
        } catch (error) {
          console.error("Scheduled inbox sync failed:", error);
          return Response.json(
            { ok: false, error: error instanceof Error ? error.message : "Unknown error" },
            { status: 500 },
          );
        }
      },
    },
  },
});
