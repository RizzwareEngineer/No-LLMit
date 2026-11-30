create table if not exists public.hands_voided (like public.hands including all);
create table if not exists public.decision_prompts_voided (like public.decision_prompts including all);
alter table public.hands_voided enable row level security;
alter table public.decision_prompts_voided enable row level security;
