import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { AllocationBar } from "@/components/allocation-chart";
import { PagePlaceholder } from "@/components/page-placeholder";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { allocateByClient } from "@/lib/allocation";
import { isCounted } from "@/lib/positions";
import { useAuth } from "@/lib/auth";
import type { AssetClass } from "@/lib/extraction";
import { ENTITY_TYPE_LABELS, type EntityType } from "@/lib/entities";
import { LANGUAGES, ltr, useI18n } from "@/lib/i18n";
import { shortAccount } from "@/lib/client-match";
import { normalizeName } from "@/lib/names";
import { useClientAccounts } from "@/lib/use-client-accounts";

export const Route = createFileRoute("/_app/clients/")({
  head: () => ({ meta: [{ title: "Clients | Family Office CRM" }] }),
  component: ClientsPage,
});

function ClientsPage() {
  const { canWrite } = useAuth();
  const { t, lang } = useI18n();
  const locale = LANGUAGES[lang].locale;
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);

  const clients = useQuery({
    queryKey: ["entities"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("entities")
        .select("id, display_name, type, created_at, entity_aliases(count)")
        .order("display_name");
      if (error) throw error;
      return data;
    },
  });

  // Approved holdings for every client, for the allocation column (bank rows covered by a statement are skipped).
  const positions = useQuery({
    queryKey: ["current_positions", "all", "allocation"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("current_positions")
        .select("entity_id, nav, currency, effective_class, suppressed, not_in_latest_bank_file");
      if (error) throw error;
      return data;
    },
  });
  const allocations = useMemo(() => allocateByClient((positions.data ?? [])
    .filter((p) => isCounted(p))
    .map((p) => ({ entity_id: p.entity_id, nav: p.nav, currency: p.currency, asset_class: (p.effective_class ?? "unknown") as AssetClass }))),
  [positions.data]);

  const accounts = useClientAccounts();
  // Clients that share a name show their account endings.
  const nameCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of clients.data ?? []) {
      const k = normalizeName(c.display_name).exactKey;
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [clients.data]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = clients.data ?? [];
    return q ? rows.filter((c) => c.display_name.toLowerCase().includes(q)) : rows;
  }, [clients.data, search]);

  return (
    <PagePlaceholder title={t("clients.title")} description={t("clients.desc")}>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Input placeholder={t("clients.search")} value={search} onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs" aria-label={t("clients.search")} />
        {canWrite && (
          <Button onClick={() => setOpen(true)} className="ms-auto">
            <Plus className="me-1 h-4 w-4" aria-hidden /> {t("clients.add")}
          </Button>
        )}
      </div>

      {clients.isLoading ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : clients.error ? (
        <p role="alert" className="text-sm text-destructive">{t("common.couldntLoad", { error: clients.error.message })}</p>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          {search ? t("clients.noMatch") : t("clients.none")}
        </div>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("clients.colName")}</TableHead>
                <TableHead>{t("clients.colType")}</TableHead>
                <TableHead className="text-end">{t("clients.colTotal")}</TableHead>
                <TableHead className="w-56">{t("clients.colAllocation")}</TableHead>
                <TableHead className="text-end">{t("clients.colNames")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <Link to="/clients/$clientId" params={{ clientId: c.id }} className="font-medium hover:underline" dir="auto">
                      {c.display_name}
                    </Link>
                    {(nameCount.get(normalizeName(c.display_name).exactKey) ?? 0) > 1 && (
                      <div className="text-xs text-muted-foreground">
                        {accounts.data?.get(c.id)?.length
                          ? t("clients.sameNameAccounts", { accounts: accounts.data.get(c.id)!.map((a) => ltr(shortAccount(a))).join(", ") })
                          : t("clients.sameNameNoAccount")}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>{t(`entity.${c.type}`)}</TableCell>
                  <TableCell className="whitespace-nowrap text-end tabular-nums">
                    {(allocations.get(c.id) ?? []).map((a) => (
                      <div key={a.currency}>{`\u2066${a.total.toLocaleString(locale, { maximumFractionDigits: 0 })} ${a.currency === "?" ? t("alloc.noCurrency") : a.currency}\u2069`}</div>
                    ))}
                    {!allocations.get(c.id) && <span className="text-muted-foreground">—</span>}
                  </TableCell>
                  <TableCell>
                    {(allocations.get(c.id) ?? []).slice(0, 1).map((a) => (
                      <Link key={a.currency} to="/clients/$clientId" params={{ clientId: c.id }} className="block py-1">
                        <AllocationBar allocation={a} className="h-2.5" />
                      </Link>
                    ))}
                  </TableCell>
                  <TableCell className="text-end tabular-nums">{c.entity_aliases?.[0]?.count ?? 0}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <AddClientDialog open={open} onOpenChange={setOpen} />
    </PagePlaceholder>
  );
}

function AddClientDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const qc = useQueryClient();
  const { t } = useI18n();
  const [name, setName] = useState("");
  const [type, setType] = useState<EntityType>("person");
  // Name for which the "already exists" warning was shown; adding it again is then a deliberate choice.
  const [warnedFor, setWarnedFor] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: async () => {
      const displayName = name.trim();
      const key = normalizeName(displayName).exactKey;
      if (warnedFor !== key) {
        const { data: same, error: sameError } = await supabase.from("entity_aliases")
          .select("entity_id").eq("alias_key", key).eq("status", "confirmed").limit(1);
        if (sameError) throw sameError;
        if (same.length > 0) {
          setWarnedFor(key);
          return false;
        }
      }
      const { data: entity, error } = await supabase
        .from("entities")
        .insert({ display_name: displayName, type })
        .select("id")
        .single();
      if (error) throw error;
      // The client's own name is always a confirmed alias, so statements using it link automatically.
      const { error: aliasError } = await supabase.from("entity_aliases").insert({
        entity_id: entity.id,
        alias_raw: displayName,
        alias_key: normalizeName(displayName).exactKey,
        status: "confirmed",
        source: "canonical",
      });
      if (aliasError) throw aliasError;
      return true;
    },
    onSuccess: async (added) => {
      if (!added) return;
      setWarnedFor(null);
      await qc.invalidateQueries({ queryKey: ["entities"] });
      setName("");
      setType("person");
      onOpenChange(false);
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (name.trim()) create.mutate();
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) { create.reset(); setWarnedFor(null); } onOpenChange(v); }}>
      <DialogContent>
        <form onSubmit={onSubmit}>
          <DialogHeader>
            <DialogTitle>{t("clients.addTitle")}</DialogTitle>
            <DialogDescription>{t("clients.addHint")}</DialogDescription>
          </DialogHeader>
          <div className="my-4 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="client-name">{t("clients.name")}</Label>
              <Input id="client-name" required dir="auto" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="client-type">{t("clients.type")}</Label>
              <Select value={type} onValueChange={(v) => setType(v as EntityType)}>
                <SelectTrigger id="client-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(ENTITY_TYPE_LABELS) as EntityType[]).map((et) => (
                    <SelectItem key={et} value={et}>{t(`entity.${et}`)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {name.trim() && warnedFor === normalizeName(name).exactKey && (
              <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm dark:bg-amber-950/30">{t("clients.sameNameWarning")}</p>
            )}
            {create.error && <p role="alert" className="text-sm text-destructive">{create.error.message}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t("common.cancel")}</Button>
            <Button type="submit" disabled={create.isPending || !name.trim()}>
              {create.isPending ? t("common.saving") : name.trim() && warnedFor === normalizeName(name).exactKey ? t("clients.addAnyway") : t("clients.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
