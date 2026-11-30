create table if not exists public.dataset_waitlist (
  id bigint generated always as identity primary key,
  email text not null,
  created_at timestamptz not null default now()
);
create unique index if not exists dataset_waitlist_email_key on public.dataset_waitlist (lower(email));
alter table public.dataset_waitlist enable row level security;
