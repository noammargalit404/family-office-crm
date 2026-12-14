create type public.email_status as enum ('imported', 'no_attachment', 'unsupported', 'failed');



create table public.email_messages (

  id uuid primary key default gen_random_uuid(),

  gmail_message_id text not null unique,

  thread_id text,

  sender text,

  subject text,

  received_at timestamptz,

  attachment_count integer not null default 0,

  imported_count integer not null default 0,

  status public.email_status not null,

  note text,

  processed_at timestamptz not null default now(),

  processed_by uuid default auth.uid()

);

create index email_messages_processed_at on public.email_messages (processed_at desc);



alter table public.raw_files add column email_message_id uuid references public.email_messages(id);



alter table public.email_messages enable row level security;

create policy "staff read" on public.email_messages for select to authenticated using (public.is_staff());

create policy "ops insert" on public.email_messages for insert to authenticated with check (public.can_write());

create policy "ops update" on public.email_messages for update to authenticated using (public.can_write()) with check (public.can_write());



create trigger audit_email_messages after insert or update or delete on public.email_messages

  for each row execute function public.write_audit();