import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Reads one stored file into holdings for review. One file per call keeps each request short. */
export const readFile = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ rawFileId: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { data: allowed, error } = await context.supabase.rpc("can_write");
    if (error) throw new Error(error.message);
    if (!allowed) throw new Error("Only Admin and Operations users can read files.");
    const { readRawFile } = await import("./read-statement.server");
    return readRawFile(context.supabase, data.rawFileId);
  });

/** Reads the totals printed on one already-read file, for the total check. Doesn't touch its holdings. */
export const readTotals = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ rawFileId: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { data: allowed, error } = await context.supabase.rpc("can_write");
    if (error) throw new Error(error.message);
    if (!allowed) throw new Error("Only Admin and Operations users can read files.");
    const { readFileTotals } = await import("./read-statement.server");
    return readFileTotals(context.supabase, data.rawFileId);
  });
