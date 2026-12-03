-- 0073: ticks de entrega, dimensiones de media y preferencias de conversación.
-- No toca activities ni el pipeline de push.

alter table public.direct_messages
  add column if not exists delivered_at timestamptz,
  add column if not exists media_width integer,
  add column if not exists media_height integer;

create index if not exists direct_messages_delivered_idx
  on public.direct_messages (delivered_at)
  where delivered_at is not null;

-- El destinatario puede marcar delivered_at / read_at en mensajes recibidos.
grant update (body, edited_at, deleted_at, read_at, delivered_at) on public.direct_messages to authenticated;

create table if not exists public.conversation_settings (
  user_id uuid not null references auth.users (id) on delete cascade,
  peer_id uuid not null references auth.users (id) on delete cascade,
  pinned_at timestamptz,
  muted_until timestamptz,
  archived_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, peer_id)
);

create index if not exists conversation_settings_user_pinned_idx
  on public.conversation_settings (user_id, pinned_at desc nulls last)
  where pinned_at is not null;

create index if not exists conversation_settings_user_archived_idx
  on public.conversation_settings (user_id, archived_at desc nulls last)
  where archived_at is not null;

alter table public.conversation_settings enable row level security;

drop policy if exists conversation_settings_select_own on public.conversation_settings;
create policy conversation_settings_select_own
  on public.conversation_settings
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists conversation_settings_insert_own on public.conversation_settings;
create policy conversation_settings_insert_own
  on public.conversation_settings
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists conversation_settings_update_own on public.conversation_settings;
create policy conversation_settings_update_own
  on public.conversation_settings
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists conversation_settings_delete_own on public.conversation_settings;
create policy conversation_settings_delete_own
  on public.conversation_settings
  for delete to authenticated
  using (user_id = (select auth.uid()));

grant select, insert, update, delete on public.conversation_settings to authenticated;

-- Nota: muted_until NO silencia push automáticamente; requiere decisión de producto aparte.
