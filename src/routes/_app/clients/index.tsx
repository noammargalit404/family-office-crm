import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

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
import { useAuth } from "@/lib/auth";
import { ENTITY_TYPE_LABELS, type EntityType } from "@/lib/entities";
import { normalizeName } from "@/lib/names";

export const Route = createFileRoute("/_app/clients/")({
  head: () => ({ meta: [{ title: "Clients | Family Office CRM" }] }),
  component: ClientsPage,
});

function ClientsPage() {
  const { canWrite } = useAuth();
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

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rows = clients.data ?? [];
    return q ? rows.filter((c) => c.display_name.toLowerCase().includes(q)) : rows;
  }, [clients.data, search]);

  return (
    <PagePlaceholder title="Clients" description="Clients, households and entities, with the names each source uses for them.">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Input placeholder="Search by name" value={search} onChange={(e) => setSearch(e.target.value)}
          className="max-w-xs" aria-label="Search clients" />
        {canWrite && (
          <Button onClick={() => setOpen(true)} className="ml-auto">
            <Plus className="mr-1 h-4 w-4" aria-hidden /> Add client
          </Button>
        )}
      </div>

      {clients.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : clients.error ? (
        <p role="alert" className="text-sm text-destructive">Couldn't load clients: {clients.error.message}</p>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          {search ? "No client matches that search." : "No clients yet."}
        </div>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="text-right">Known names</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <Link to="/clients/$clientId" params={{ clientId: c.id }} className="font-medium hover:underline" dir="auto">
                      {c.display_name}
                    </Link>
                  </TableCell>
                  <TableCell>{ENTITY_TYPE_LABELS[c.type]}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.entity_aliases?.[0]?.count ?? 0}</TableCell>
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
  const [name, setName] = useState("");
  const [type, setType] = useState<EntityType>("person");

  const create = useMutation({
    mutationFn: async () => {
      const displayName = name.trim();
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
    },
    onSuccess: async () => {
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
    <Dialog open={open} onOpenChange={(v) => { if (!v) create.reset(); onOpenChange(v); }}>
      <DialogContent>
        <form onSubmit={onSubmit}>
          <DialogHeader>
            <DialogTitle>Add client</DialogTitle>
            <DialogDescription>Use the client's full name as it should appear in reports.</DialogDescription>
          </DialogHeader>
          <div className="my-4 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="client-name">Name</Label>
              <Input id="client-name" required dir="auto" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="client-type">Type</Label>
              <Select value={type} onValueChange={(v) => setType(v as EntityType)}>
                <SelectTrigger id="client-type"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(Object.keys(ENTITY_TYPE_LABELS) as EntityType[]).map((t) => (
                    <SelectItem key={t} value={t}>{ENTITY_TYPE_LABELS[t]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {create.error && <p role="alert" className="text-sm text-destructive">{create.error.message}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={create.isPending || !name.trim()}>
              {create.isPending ? "Saving…" : "Add client"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
