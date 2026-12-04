alter table public.hands add column if not exists aiev jsonb;

create or replace function public.set_hands_aiev(p_rows jsonb) returns integer
language sql
set search_path = ''
as $$
  with updated as (
    update public.hands h
    set aiev = r.aiev
    from jsonb_to_recordset(p_rows) as r(hand_id text, aiev jsonb)
    where h.hand_id = r.hand_id and h.aiev is null and not (h.doc ? 'aiev')
    returning 1
  )
  select count(*)::integer from updated;
$$;

revoke execute on function public.set_hands_aiev(jsonb) from public, anon, authenticated;
grant execute on function public.set_hands_aiev(jsonb) to service_role;
