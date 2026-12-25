create or replace view public.current_positions with (security_invoker = on) as
with base as (
  select r.*,
    coalesce(lk.corrected_value, coalesce(r.isin, 'name:' || lower(r.fund_name))) as asset_key,
    upper(regexp_replace(coalesce(r.admin_id, ''), '[^[:alnum:]]', '', 'g')) as acct,
    (r.source = 'sanapir' or coalesce(rf.full_snapshot, false)) as from_full_snapshot
  from public.holdings_records r
  left join public.raw_files rf on rf.id = r.raw_file_id
  left join public.corrections lk
    on lk.stage = 'dedup'
   and lk.status = 'active'
   and lk.corrected_value is not null
   and lk.scope_key = 'holding:' || coalesce(r.isin, 'name:' || lower(r.fund_name))
  where r.entity_id is not null
    and r.status in ('approved', 'pending_ops_review', 'flagged')
),
keyed as (
  select b.*,
    case
      when b.acct <> '' then b.acct
      when min(nullif(b.acct, '')) over by_client = max(nullif(b.acct, '')) over by_client
        then min(nullif(b.acct, '')) over by_client
      when min(nullif(b.acct, '')) over by_asset = max(nullif(b.acct, '')) over by_asset
        then min(nullif(b.acct, '')) over by_asset
      else ''
    end as account_key
  from base b
  window
    by_client as (partition by b.entity_id, b.source),
    by_asset as (partition by b.entity_id, b.source, b.asset_key)
),
latest as (
  select k.*,
    coalesce(am.asset_class, k.asset_class) as effective_class,
    row_number() over (
      partition by k.entity_id, k.asset_key, k.source, k.account_key
      order by k.as_of_date desc nulls last, k.created_at desc
    ) as rn
  from keyed k
  left join public.asset_master am on am.isin = k.isin
  where k.status = 'approved'
),
snapshot as (
  select entity_id, source, account_key, max(as_of_date) as snapshot_date
  from keyed
  where status = 'approved' and from_full_snapshot and as_of_date is not null
  group by entity_id, source, account_key
)
select
  l.id,
  l.entity_id,
  l.source,
  l.fund_name,
  l.isin,
  l.currency,
  l.as_of_date,
  l.nav,
  l.contributions_cumulative,
  l.distributions_cumulative,
  l.unfunded_commitment,
  l.effective_class,
  l.extracted_asset_class,
  (current_date - l.as_of_date) as lag_days,
  (
    l.source = 'sanapir'
    and l.effective_class <> 'bond'
    and exists (
      select 1 from latest x
      where x.rn = 1
        and x.entity_id = l.entity_id
        and x.asset_key = l.asset_key
        and x.source <> 'sanapir'
    )
  ) as suppressed,
  l.admin_id,
  s.snapshot_date as bank_snapshot_date,
  (
    l.as_of_date is not null
    and exists (
      select 1 from keyed f
      where f.status = 'approved'
        and f.from_full_snapshot
        and f.entity_id = l.entity_id
        and f.source = l.source
        and f.account_key = l.account_key
        and f.as_of_date is not null
        and (
          f.as_of_date > l.as_of_date
          or (
            f.as_of_date = l.as_of_date
            and f.created_at > l.created_at
            and f.raw_file_id is distinct from l.raw_file_id
          )
        )
    )
    and not exists (
      select 1 from keyed p
      where p.status in ('pending_ops_review', 'flagged')
        and p.entity_id = l.entity_id
        and p.source = l.source
        and p.asset_key = l.asset_key
        and p.account_key = l.account_key
    )
  ) as not_in_latest_bank_file,
  l.asset_key,
  l.quantity,
  l.unit_price,
  l.stated_gain,
  l.stated_return,
  l.account_key
from latest l
left join snapshot s
  on s.entity_id = l.entity_id
 and s.source = l.source
 and s.account_key = l.account_key
where l.rn = 1;