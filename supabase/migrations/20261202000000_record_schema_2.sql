alter table public.decision_prompts add column if not exists attempts jsonb;
alter table public.system_prompts add column if not exists settings jsonb;
alter table public.decision_prompts_voided add column if not exists retry_prompt text;
alter table public.decision_prompts_voided add column if not exists attempts jsonb;

create or replace function public.save_hand(
  p_hand jsonb,
  p_prompts jsonb,
  p_system_prompt text,
  p_settings jsonb default null
) returns void
language plpgsql
set search_path = ''
as $$
declare
  v_version text := p_hand->'config'->>'prompt_version';
  v_prompt text := coalesce(p_system_prompt, '');
  v_settings jsonb := nullif(p_settings, 'null'::jsonb);
begin
  if coalesce((p_hand->>'schema')::integer, 1) >= 2 and v_prompt = '' and not exists (
    select 1 from public.system_prompts s where s.prompt_version = v_version and s.system_prompt <> ''
  ) then
    raise exception 'hand % has no system prompt for prompt_version %', p_hand->>'hand_id', v_version
      using errcode = 'not_null_violation';
  end if;

  insert into public.system_prompts (prompt_version, system_prompt, settings)
  values (v_version, v_prompt, v_settings)
  on conflict (prompt_version) do update
    set system_prompt = case when public.system_prompts.system_prompt = '' then excluded.system_prompt
                             else public.system_prompts.system_prompt end,
        settings = coalesce(public.system_prompts.settings, excluded.settings)
    where (public.system_prompts.system_prompt = '' and excluded.system_prompt <> '')
       or (public.system_prompts.settings is null and excluded.settings is not null);

  insert into public.hands (hand_id, table_id, table_key, hand_number, started_at, ended_at, prompt_version, doc)
  values (
    p_hand->>'hand_id',
    p_hand->>'table_id',
    p_hand->>'table_key',
    (p_hand->>'hand_number')::integer,
    (p_hand->>'started_at')::timestamptz,
    (p_hand->>'ended_at')::timestamptz,
    v_version,
    p_hand
  )
  on conflict (hand_id) do nothing;

  insert into public.decision_prompts (prompt_id, hand_id, n, prompt, raw_reply, retry_prompt, attempts)
  select p->>'prompt_id', p_hand->>'hand_id', (p->>'n')::integer, p->>'prompt', p->>'raw_reply', p->>'retry_prompt',
         nullif(p->'attempts', 'null'::jsonb)
  from jsonb_array_elements(p_prompts) as p
  on conflict (prompt_id) do nothing;
end;
$$;

drop function if exists public.save_hand(jsonb, jsonb, text);

revoke execute on function public.save_hand(jsonb, jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function public.save_hand(jsonb, jsonb, text, jsonb) to service_role;
