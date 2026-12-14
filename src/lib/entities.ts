import type { Database } from "@/integrations/supabase/types";

export type EntityType = Database["public"]["Enums"]["entity_type"];

export const ENTITY_TYPE_LABELS: Record<EntityType, string> = {
  person: "Person",
  company: "Company",
  trust: "Trust",
  household: "Household",
};
