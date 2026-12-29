create table public.saved_records (
  user_id uuid not null references auth.users(id) on delete cascade,
  record_key text not null,
  record jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, record_key),
  check (jsonb_typeof(record) = 'object' and record ?& array['type','id']
    and record->>'type' in ('documents','dockets','comments')
    and jsonb_typeof(record->'id') = 'string'
    and length(record::text) <= 100000)
);
alter table public.saved_records enable row level security;
revoke all on public.saved_records from public, anon, authenticated;
grant select, insert, update, delete on public.saved_records to authenticated;
create policy own_saved_records on public.saved_records for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
