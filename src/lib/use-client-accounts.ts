import { useQuery } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { groupAccounts } from "@/lib/client-match";

/** Account numbers seen on each client's approved holdings (client id → accounts as printed). */
export function useClientAccounts() {
  return useQuery({
    queryKey: ["current_positions", "all", "accounts"],
    queryFn: async () => {
      const { data, error } = await supabase.from("current_positions").select("entity_id, admin_id");
      if (error) throw error;
      return groupAccounts(data);
    },
  });
}
