import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useState, type FormEvent } from "react";

import { ClientHoldings } from "@/components/client-holdings";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { ENTITY_TYPE_LABELS } from "@/lib/entities";
import { normalizeName } from "@/lib/names";

export const Route = createFileRoute("/_app/clients/$clientId")({
  head: () => ({ meta: [{ title: "Client | Family Office CRM" }] }),
  component: ClientDetailPage,
});

function ClientDetailPage() {
  const { clientId } = Route.useParams();
  const { canWrite } = useAuth();

  const client = useQuery({
    queryKey: ["entity", clientId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("entities")
        .select("id, display_name, type, created_at, entity_aliases(id, alias_raw, status, source, created_at)")
        .eq("id", clientId)
        .maybeSingle();
      if (error) throw error;
      return data;
    },
  });

  if (client.isLoading) return <div className="p-8 text-sm text-muted-foreground">Loading…</div>;
  if (client.error) return <div role="alert" className="p-8 text-sm text-destructive">Couldn't load this client: {client.error.message}</div>;
  if (!client.data) return <div className="p-8 text-sm text-muted-foreground">Client not found.</div>;

  const c = client.data;
  const aliases = [...(c.entity_aliases ?? [])].sort((a, b) => a.created_at.localeCompare(b.created_at));

  return (
    <div className="mx-auto max-w-4xl p-8">
      <Link to="/clients" className="inline-flex items-center text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="mr-1 h-4 w-4" aria-hidden /> Clients
      </Link>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <h1 className="flex-1 text-xl font-semibold tracking-tight" dir="auto">{c.display_name}</h1>
        <Button asChild size="sm" variant="outline">
          <Link to="/reports/$clientId" params={{ clientId: c.id }}>Create report</Link>
        </Button>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        {ENTITY_TYPE_LABELS[c.type]} · added {new Date(c.created_at).toLocaleDateString()}
      </p>

      <ClientHoldings clientId={c.id} />

      <h2 className="mt-10 text-base font-semibold">Names used for this client</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Statements that use a confirmed name are linked to this client automatically. A rejected name is never suggested for this client again.
      </p>
      <div className="mt-3 rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name as written</TableHead>
              <TableHead>Source</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {aliases.length === 0 ? (
              <TableRow><TableCell colSpan={3} className="text-sm text-muted-foreground">No names yet.</TableCell></TableRow>
            ) : aliases.map((a) => (
              <TableRow key={a.id}>
                <TableCell dir="auto">{a.alias_raw}</TableCell>
                <TableCell className="text-muted-foreground">{a.source === "canonical" ? "Client name" : a.source ?? "—"}</TableCell>
                <TableCell>
                  <Badge variant={a.status === "confirmed" ? "secondary" : "outline"}>
                    {a.status === "confirmed" ? "Confirmed" : a.status === "rejected" ? "Not this client" : "Unlinked"}
                  </Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {canWrite && <AddAliasForm clientId={c.id} />}
    </div>
  );
}

function AddAliasForm({ clientId }: { clientId: string }) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [source, setSource] = useState("");

  const add = useMutation({
    mutationFn: async () => {
      const raw = name.trim();
      const { error } = await supabase.from("entity_aliases").insert({
        entity_id: clientId,
        alias_raw: raw,
        alias_key: normalizeName(raw).exactKey,
        status: "confirmed",
        source: source.trim() || "manual",
      });
      if (error) {
        if (error.code === "23505") throw new Error("This client already has that name.");
        throw error;
      }
    },
    onSuccess: async () => {
      setName("");
      setSource("");
      await qc.invalidateQueries({ queryKey: ["entity", clientId] });
      await qc.invalidateQueries({ queryKey: ["entities"] });
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (name.trim()) add.mutate();
  }

  return (
    <form onSubmit={onSubmit} className="mt-4 flex flex-wrap items-end gap-2">
      <div className="min-w-56 flex-1">
        <label htmlFor="alias-name" className="text-sm font-medium">Add a name</label>
        <Input id="alias-name" dir="auto" placeholder='e.g. "Cohen David" or "דוד כהן"' value={name}
          onChange={(e) => setName(e.target.value)} className="mt-1" />
      </div>
      <div className="w-48">
        <label htmlFor="alias-source" className="text-sm font-medium">Where it appears</label>
        <Input id="alias-source" placeholder="e.g. Apex" value={source} onChange={(e) => setSource(e.target.value)} className="mt-1" />
      </div>
      <Button type="submit" disabled={add.isPending || !name.trim()}>{add.isPending ? "Saving…" : "Add name"}</Button>
      {add.error && <p role="alert" className="w-full text-sm text-destructive">{add.error.message}</p>}
    </form>
  );
}
