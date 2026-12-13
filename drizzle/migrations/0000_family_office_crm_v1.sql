create type public.app_role as enum ('admin', 'ops', 'rm', 'viewer');



create table public.user_roles (

  user_id uuid not null references auth.users(id) on delete cascade,

  role public.app_role not null,

  primary key (user_id, role)

);



create or replace function public.has_role(_role public.app_role)

returns boolean language sql stable security definer set search_path = public as $$

  select exists (select 1 from public.user_roles where user_id = auth.uid() and role = _role)

$$;



create or replace function public.is_staff()

returns boolean language sql stable security definer set search_path = public as $$

  select exists (select 1 from public.user_roles where user_id = auth.uid())

$$;



create or replace function public.can_write()

returns boolean language sql stable security definer set search_path = public as $$

  select exists (select 1 from public.user_roles where user_id = auth.uid() and role in ('admin', 'ops'))

$$;



create type public.entity_type as enum ('person', 'company', 'trust', 'household');



create table public.entities (

  id uuid primary key default gen_random_uuid(),

  display_name text not null,

  type public.entity_type not null default 'person',

  household_id uuid references public.entities(id),

  relationship_manager uuid references auth.users(id),

  created_by uuid default auth.uid(),

  created_at timestamptz not null default now()

);



create type public.alias_status as enum ('confirmed', 'rejected');



create table public.entity_aliases (

  id bigint generated always as identity primary key,

  entity_id uuid not null references public.entities(id) on delete cascade,

  alias_raw text not null,

  alias_key text not null,          -- normalized name + legal form (computed by the app)

  status public.alias_status not null,

  source text,

  created_by uuid default auth.uid(),

  created_at timestamptz not null default now(),

  unique (alias_key, entity_id)

);

create index entity_aliases_confirmed_key on public.entity_aliases (alias_key) where status = 'confirmed';



create type public.asset_class as enum ('bond', 'structured_note', 'fund_open', 'fund_closed', 'cash', 'unknown');



create table public.asset_master (

  isin text primary key check (isin ~ '^[A-Z]{2}[A-Z0-9]{9}[0-9]$'),

  name text,

  asset_class public.asset_class not null,

  locked boolean not null default true,

  updated_by uuid default auth.uid(),

  updated_at timestamptz not null default now()

);



create type public.source_kind as enum ('sanapir', 'apex', 'fund_report', 'email', 'manual');



create table public.raw_files (

  id uuid primary key default gen_random_uuid(),

  sha256 text not null unique,

  filename text not null,

  source public.source_kind not null,

  sender text,

  storage_path text not null,

  received_at timestamptz not null default now(),

  status text not null default 'stored' check (status in ('stored', 'extracted', 'needs_ai', 'failed')),

  note text

);



create type public.record_status as enum ('pending_ops_review', 'flagged', 'approved', 'rejected');



create table public.holdings_records (

  id uuid primary key default gen_random_uuid(),

  raw_file_id uuid references public.raw_files(id),

  source public.source_kind not null,

  investor_name text,

  entity_id uuid references public.entities(id),

  fund_name text,

  isin text,

  admin_id text,

  currency char(3),

  as_of_date date,

  nav numeric(20, 2),

  contributions_period numeric(20, 2),

  contributions_cumulative numeric(20, 2),

  distributions_period numeric(20, 2),

  distributions_cumulative numeric(20, 2),

  unfunded_commitment numeric(20, 2),

  asset_class public.asset_class not null default 'unknown',

  extracted_asset_class public.asset_class,   -- what the file/AI said, kept for corrections

  extracted_nav numeric(20, 2),

  confidence numeric(3, 2) check (confidence between 0 and 1),

  flags text[] not null default '{}',

  notes text[] not null default '{}',

  source_snippet text,

  status public.record_status not null default 'pending_ops_review',

  approved_by uuid references auth.users(id),

  approved_at timestamptz,

  created_at timestamptz not null default now()

);

create index holdings_records_status on public.holdings_records (status);

create index holdings_records_entity on public.holdings_records (entity_id, isin);



create type public.correction_stage as enum ('extraction', 'entity_match', 'classification', 'dedup');



create table public.corrections (

  id bigint generated always as identity primary key,

  stage public.correction_stage not null,

  scope_key text not null,

  original_value text,

  corrected_value text,

  reason text,

  status text not null default 'active' check (status in ('active', 'superseded', 'revoked')),

  created_by uuid default auth.uid(),

  created_at timestamptz not null default now()

);

create unique index corrections_one_active on public.corrections (stage, scope_key) where status = 'active';



create type public.task_status as enum ('open', 'done');



create table public.tasks (

  id uuid primary key default gen_random_uuid(),

  kind text not null,

  title text not null,

  details text,

  raw_file_id uuid references public.raw_files(id),

  entity_id uuid references public.entities(id),

  assigned_to uuid references auth.users(id),

  status public.task_status not null default 'open',

  created_by uuid default auth.uid(),

  created_at timestamptz not null default now()

);



create table public.audit_log (

  id bigint generated always as identity primary key,

  at timestamptz not null default now(),

  actor uuid default auth.uid(),

  table_name text not null,

  row_id text,

  action text not null,

  old_data jsonb,

  new_data jsonb

);



create or replace function public.write_audit()

returns trigger language plpgsql security definer set search_path = public as $$

declare

  o jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;

  n jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;

begin

  insert into public.audit_log (table_name, row_id, action, old_data, new_data)

  values (tg_table_name, coalesce(n, o) ->> 'id', tg_op, o, n);

  return coalesce(new, old);

end $$;



do $$

declare t text;

begin

  foreach t in array array['user_roles', 'entities', 'entity_aliases', 'asset_master', 'raw_files',

                           'holdings_records', 'corrections', 'tasks'] loop

    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$I

                    for each row execute function public.write_audit()', t);

  end loop;

end $$;



alter table public.user_roles enable row level security;

alter table public.entities enable row level security;

alter table public.entity_aliases enable row level security;

alter table public.asset_master enable row level security;

alter table public.raw_files enable row level security;

alter table public.holdings_records enable row level security;

alter table public.corrections enable row level security;

alter table public.tasks enable row level security;

alter table public.audit_log enable row level security;



create policy "own roles or admin" on public.user_roles for select to authenticated

  using (user_id = auth.uid() or public.has_role('admin'));

create policy "admin manages roles" on public.user_roles for all to authenticated

  using (public.has_role('admin')) with check (public.has_role('admin'));



do $$

declare t text;

begin

  foreach t in array array['entities', 'entity_aliases', 'asset_master', 'raw_files',

                           'holdings_records', 'corrections'] loop

    execute format('create policy "staff read" on public.%I for select to authenticated using (public.is_staff())', t);

    execute format('create policy "ops insert" on public.%I for insert to authenticated with check (public.can_write())', t);

    execute format('create policy "ops update" on public.%I for update to authenticated using (public.can_write()) with check (public.can_write())', t);

  end loop;

end $$;



create policy "staff read tasks" on public.tasks for select to authenticated using (public.is_staff());

create policy "staff insert tasks" on public.tasks for insert to authenticated with check (public.is_staff());

create policy "staff update tasks" on public.tasks for update to authenticated using (public.is_staff()) with check (public.is_staff());



create policy "admin reads audit" on public.audit_log for select to authenticated using (public.has_role('admin'));



create view public.current_positions with (security_invoker = on) as

with latest as (

  select r.*,

         coalesce(am.asset_class, r.asset_class) as effective_class,

         coalesce(r.isin, 'name:' || lower(r.fund_name)) as asset_key,

         row_number() over (partition by r.entity_id, coalesce(r.isin, 'name:' || lower(r.fund_name)), r.source

                            order by r.as_of_date desc nulls last, r.created_at desc) as rn

  from public.holdings_records r

  left join public.asset_master am on am.isin = r.isin

  where r.status = 'approved' and r.entity_id is not null

)

select l.id, l.entity_id, l.source, l.fund_name, l.isin, l.currency, l.as_of_date, l.nav,

       l.contributions_cumulative, l.distributions_cumulative, l.unfunded_commitment,

       l.effective_class, l.extracted_asset_class,

       (current_date - l.as_of_date) as lag_days,

       -- an administrator/fund statement outranks the bank feed for everything except bonds

       (l.source = 'sanapir' and l.effective_class <> 'bond' and exists (

          select 1 from latest x

          where x.rn = 1 and x.entity_id = l.entity_id and x.asset_key = l.asset_key and x.source <> 'sanapir'

       )) as suppressed

from latest l

where l.rn = 1;



create policy "staff read raw files" on storage.objects for select to authenticated

  using (bucket_id = 'raw-files' and public.is_staff());

create policy "ops upload raw files" on storage.objects for insert to authenticated

  with check (bucket_id = 'raw-files' and public.can_write());