-- 0081: eventos del carrusel del mapa. Solo los administradores los crean y siempre van ligados a un
-- local administrado: no añaden pines ni locales nuevos.
create table if not exists public.map_events (
  id uuid primary key default gen_random_uuid(),
  venue_id bigint not null references public.venues(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 80),
  image_url text,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint map_events_dates_check check (ends_at > starts_at)
);
create index if not exists map_events_ends_at_idx on public.map_events (ends_at);
create index if not exists map_events_venue_id_idx on public.map_events (venue_id);
create index if not exists map_events_created_by_idx on public.map_events (created_by);

alter table public.map_events enable row level security;
revoke all on public.map_events from anon, authenticated;
grant select, insert, update, delete on public.map_events to authenticated;

drop policy if exists map_events_select on public.map_events;
create policy map_events_select on public.map_events for select to authenticated using (true);

drop policy if exists map_events_insert_admin on public.map_events;
create policy map_events_insert_admin on public.map_events for insert to authenticated
with check (
  (select public.is_admin())
  and exists (select 1 from public.venues v where v.id = venue_id and v.source is distinct from 'device')
);

drop policy if exists map_events_update_admin on public.map_events;
create policy map_events_update_admin on public.map_events for update to authenticated
using ((select public.is_admin()))
with check (
  (select public.is_admin())
  and exists (select 1 from public.venues v where v.id = venue_id and v.source is distinct from 'device')
);

drop policy if exists map_events_delete_admin on public.map_events;
create policy map_events_delete_admin on public.map_events for delete to authenticated
using ((select public.is_admin()));

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'map_events') then
    alter publication supabase_realtime add table public.map_events;
  end if;
end;
$$;

notify pgrst, 'reload schema';
