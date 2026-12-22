create or replace view public.current_positions with (security_invoker = on) as
with latest as (
  select
    r.*,
    coalesce(am.asset_class, r.asset_class) as effective_class,
    coalesce(r.isin, 'name:' || lower(r.fund_name)) as asset_key,
    case when r.source = 'sanapir' then coalesce(r.admin_id, '') else '' end as account_key,
    row_number() over (
      partition by
        r.entity_id,
        coalesce(r.isin, 'name:' || lower(r.fund_name)),
        r.source,
        case when r.source = 'sanapir' then coalesce(r.admin_id, '') else '' end
      order by r.as_of_date desc nulls last, r.created_at desc
    ) as rn
  from public.holdings_records r
  left join public.asset_master am on am.isin = r.isin
  where r.status = 'approved' and r.entity_id is not null
),
bank_snapshot as (
  select
    entity_id,
    coalesce(admin_id, '') as account_key,
    max(as_of_date) as snapshot_date
  from public.holdings_records
  where status = 'approved'
    and source = 'sanapir'
    and entity_id is not null
    and as_of_date is not null
  group by entity_id, coalesce(admin_id, '')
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
      select 1
      from latest x
      where x.rn = 1
        and x.entity_id = l.entity_id
        and x.asset_key = l.asset_key
        and x.source <> 'sanapir'
    )
  ) as suppressed,
  l.admin_id,
  bs.snapshot_date as bank_snapshot_date,
  (
    l.source = 'sanapir'
    and l.as_of_date is not null
    and bs.snapshot_date is not null
    and l.as_of_date < bs.snapshot_date
    and not exists (
      select 1
      from public.holdings_records p
      where p.status in ('pending_ops_review', 'flagged')
        and p.source = 'sanapir'
        and p.entity_id = l.entity_id
        and coalesce(p.isin, 'name:' || lower(p.fund_name)) = l.asset_key
        and coalesce(p.admin_id, '') = l.account_key
    )
  ) as not_in_latest_bank_file
from latest l
left join bank_snapshot bs
  on l.source = 'sanapir'
  and bs.entity_id = l.entity_id
  and bs.account_key = l.account_key
where l.rn = 1;
