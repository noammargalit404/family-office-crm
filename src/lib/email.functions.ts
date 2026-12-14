import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** "Check email now" on the Inbox page. Runs as the signed-in user, so only Admin/Operations can import. */
export const checkEmailNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data: allowed, error } = await context.supabase.rpc("can_write");
    if (error) throw new Error(error.message);
    if (!allowed) throw new Error("Only Admin and Operations users can import email.");
    const { importNewEmails } = await import("./email-import.server");
    return importNewEmails(context.supabase);
  });
