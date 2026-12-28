-- 0080: Juntes (encuentros privados con chat, encuestas, álbum, invitaciones y recordatorios).
-- Las escrituras delicadas pasan por funciones; el cliente solo inserta mensajes propios.
-- Los avisos usan notification_outbox sin pasar por activities para no llenar la campana.

-- ---------------------------------------------------------------- tablas
create table if not exists public.juntes (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 60),
  category text not null check (category in ('birthday', 'coffee', 'drinks', 'food', 'sports', 'party', 'trip', 'other')),
  starts_at timestamptz not null,
  time_zone text not null default 'UTC',
  place text check (char_length(place) <= 120),
  venue_id bigint references public.venues(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'cancelled')),
  reminders_enabled boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- El código va aparte: solo lo leen los miembros, nunca viaja por Realtime.
create table if not exists public.junte_invite_links (
  junte_id uuid primary key references public.juntes(id) on delete cascade,
  code text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{10}$'),
  created_at timestamptz not null default now()
);

create table if not exists public.junte_members (
  junte_id uuid not null references public.juntes(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'member' check (role in ('admin', 'member')),
  status text not null default 'invited' check (status in ('invited', 'joined')),
  invited_by uuid references auth.users(id) on delete set null,
  muted boolean not null default false,
  joined_at timestamptz,
  last_read_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  primary key (junte_id, user_id)
);
create index if not exists junte_members_user_idx on public.junte_members (user_id, status);

create table if not exists public.junte_polls (
  id uuid primary key default gen_random_uuid(),
  junte_id uuid not null references public.juntes(id) on delete cascade,
  kind text not null default 'custom' check (kind in ('attendance', 'custom')),
  question text not null check (char_length(btrim(question)) between 1 and 200),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists junte_polls_junte_idx on public.junte_polls (junte_id);
create unique index if not exists junte_polls_one_attendance on public.junte_polls (junte_id) where kind = 'attendance';

create table if not exists public.junte_poll_options (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.junte_polls(id) on delete cascade,
  position smallint not null,
  label text not null check (char_length(btrim(label)) between 1 and 80),
  rsvp text check (rsvp in ('going', 'maybe', 'declined')),
  unique (poll_id, position),
  unique (poll_id, id)
);

-- Un voto por persona: cambiar de voto es un UPDATE. junte_id se repite para filtrar Realtime.
create table if not exists public.junte_poll_votes (
  poll_id uuid not null references public.junte_polls(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  option_id uuid not null,
  junte_id uuid not null references public.juntes(id) on delete cascade,
  updated_at timestamptz not null default now(),
  primary key (poll_id, user_id),
  foreign key (poll_id, option_id) references public.junte_poll_options(poll_id, id) on delete cascade
);
create index if not exists junte_poll_votes_junte_idx on public.junte_poll_votes (junte_id);

-- El álbum son los mensajes de tipo foto: una sola fuente, nada que sincronizar.
create table if not exists public.junte_messages (
  id uuid primary key default gen_random_uuid(),
  junte_id uuid not null references public.juntes(id) on delete cascade,
  sender_id uuid references auth.users(id) on delete cascade,
  kind text not null check (kind in ('text', 'photo', 'poll', 'system')),
  body text not null default '' check (char_length(body) <= 2000),
  poll_id uuid references public.junte_polls(id) on delete cascade,
  media_path text,
  media_width integer check (media_width between 1 and 10000),
  media_height integer check (media_height between 1 and 10000),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (deleted_at is not null or kind <> 'text' or char_length(btrim(body)) > 0),
  check (deleted_at is not null or kind <> 'photo' or media_path is not null),
  check (kind <> 'poll' or poll_id is not null),
  check ((kind = 'system') = (sender_id is null))
);
create index if not exists junte_messages_feed_idx on public.junte_messages (junte_id, created_at desc, id desc);
create index if not exists junte_messages_album_idx on public.junte_messages (junte_id, created_at desc) where kind = 'photo' and deleted_at is null;

create table if not exists public.junte_reminders (
  junte_id uuid not null references public.juntes(id) on delete cascade,
  kind text not null check (kind in ('day_before', 'same_day')),
  due_at timestamptz not null,
  sent_at timestamptz,
  primary key (junte_id, kind)
);
create index if not exists junte_reminders_due_idx on public.junte_reminders (due_at) where sent_at is null;

-- ---------------------------------------------------------------- acceso
create or replace function public.junte_role(p_junte_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select role from public.junte_members
   where junte_id = p_junte_id and user_id = auth.uid() and status = 'joined';
$$;

create or replace function public.is_junte_participant(p_junte_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.junte_members where junte_id = p_junte_id and user_id = auth.uid());
$$;

alter table public.juntes enable row level security;
alter table public.junte_invite_links enable row level security;
alter table public.junte_members enable row level security;
alter table public.junte_polls enable row level security;
alter table public.junte_poll_options enable row level security;
alter table public.junte_poll_votes enable row level security;
alter table public.junte_messages enable row level security;
alter table public.junte_reminders enable row level security;

-- Supabase concede todo por defecto: se retira y se da solo lo necesario.
revoke all on public.juntes, public.junte_invite_links, public.junte_members, public.junte_polls, public.junte_poll_options,
  public.junte_poll_votes, public.junte_messages, public.junte_reminders from anon, authenticated;
grant select on public.juntes, public.junte_invite_links, public.junte_members, public.junte_polls, public.junte_poll_options,
  public.junte_poll_votes, public.junte_messages to authenticated;
grant update (muted) on public.junte_members to authenticated;
grant insert (id, junte_id, sender_id, kind, body, media_path, media_width, media_height) on public.junte_messages to authenticated;

drop policy if exists juntes_select on public.juntes;
create policy juntes_select on public.juntes for select to authenticated using (public.is_junte_participant(id));
drop policy if exists junte_invite_links_select on public.junte_invite_links;
create policy junte_invite_links_select on public.junte_invite_links for select to authenticated using (public.junte_role(junte_id) is not null);
drop policy if exists junte_members_select on public.junte_members;
create policy junte_members_select on public.junte_members for select to authenticated
  using (user_id = (select auth.uid()) or public.junte_role(junte_id) is not null);
drop policy if exists junte_members_mute_own on public.junte_members;
create policy junte_members_mute_own on public.junte_members for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists junte_polls_select on public.junte_polls;
create policy junte_polls_select on public.junte_polls for select to authenticated using (public.junte_role(junte_id) is not null);
drop policy if exists junte_poll_options_select on public.junte_poll_options;
create policy junte_poll_options_select on public.junte_poll_options for select to authenticated
  using (exists (select 1 from public.junte_polls p where p.id = poll_id and public.junte_role(p.junte_id) is not null));
drop policy if exists junte_poll_votes_select on public.junte_poll_votes;
create policy junte_poll_votes_select on public.junte_poll_votes for select to authenticated using (public.junte_role(junte_id) is not null);
drop policy if exists junte_messages_select on public.junte_messages;
create policy junte_messages_select on public.junte_messages for select to authenticated using (public.junte_role(junte_id) is not null);
drop policy if exists junte_messages_insert_own on public.junte_messages;
create policy junte_messages_insert_own on public.junte_messages for insert to authenticated with check (
  sender_id = (select auth.uid())
  and public.junte_role(junte_id) is not null
  and (
    (kind = 'text' and media_path is null)
    or (kind = 'photo' and media_path like (select auth.uid())::text || '/' || junte_id::text || '/%')
  )
);

-- ---------------------------------------------------------------- almacenamiento: <usuario>/<junte>/<mensaje>.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('junte-media', 'junte-media', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Convierte la carpeta en uuid sin fallar con rutas de otros buckets.
create or replace function public.junte_id_from_path(p_path text)
returns uuid language sql immutable set search_path = public as $$
  select case when split_part(p_path, '/', 2) ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then split_part(p_path, '/', 2)::uuid end;
$$;

drop policy if exists junte_media_select on storage.objects;
create policy junte_media_select on storage.objects for select to authenticated
  using (bucket_id = 'junte-media' and public.junte_role(public.junte_id_from_path(name)) is not null);
drop policy if exists junte_media_insert on storage.objects;
create policy junte_media_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'junte-media'
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and public.junte_role(public.junte_id_from_path(name)) is not null
);
drop policy if exists junte_media_delete on storage.objects;
create policy junte_media_delete on storage.objects for delete to authenticated using (
  bucket_id = 'junte-media'
  and ((storage.foldername(name))[1] = (select auth.uid())::text or public.junte_role(public.junte_id_from_path(name)) = 'admin')
);

-- ---------------------------------------------------------------- avisos push
alter table public.notification_outbox alter column activity_id drop not null;

create or replace function public.enqueue_junte_push(
  p_recipient uuid, p_actor uuid, p_junte_id uuid, p_type text, p_title text, p_body text
) returns void language plpgsql security definer set search_path = public, net as $$
declare
  v_id uuid := gen_random_uuid();
  v_payload jsonb := jsonb_build_object(
    'id', v_id, 'type', p_type, 'recipient_id', p_recipient, 'actor_id', p_actor,
    'junte_id', p_junte_id, 'title', p_title, 'body', left(p_body, 180));
begin
  -- Sin teléfono registrado no hay nada que reintentar.
  if not exists (select 1 from public.push_tokens where user_id = p_recipient) then return; end if;
  insert into public.notification_outbox (id, payload, next_attempt_at) values (v_id, v_payload, now() + interval '30 seconds');
  begin
    perform net.http_post(
      url := 'https://cymhbwgxmezrwofkbdqz.supabase.co/functions/v1/notify-activity',
      headers := public.notify_activity_auth_headers(),
      body := jsonb_build_object('record', v_payload, 'outbox_id', v_id),
      timeout_milliseconds := 5000);
  exception when others then
    raise warning 'Aviso de junte % queda para pg_cron: %', p_junte_id, sqlerrm;
  end;
end;
$$;

create or replace function public.junte_display_name(p_user uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(nullif(btrim(name), ''), nullif(btrim(username), '')) from public.profiles where id = p_user), 'Alguien');
$$;

create or replace function public.junte_system_message(p_junte_id uuid, p_body text)
returns void language sql security definer set search_path = public as $$
  insert into public.junte_messages (junte_id, sender_id, kind, body, created_at) values (p_junte_id, null, 'system', p_body, clock_timestamp());
$$;

create or replace function public.notify_junte_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_member record;
  v_title text;
  v_body text;
begin
  if new.kind = 'system' then return new; end if;
  -- La encuesta de asistencia nace con el junte: la invitación ya avisa.
  if new.kind = 'poll' and exists (select 1 from public.junte_polls where id = new.poll_id and kind = 'attendance') then return new; end if;
  select name into v_title from public.juntes where id = new.junte_id;
  v_body := public.junte_display_name(new.sender_id) || ': ' ||
    case new.kind when 'photo' then '📷 ' || coalesce(nullif(new.body, ''), 'Foto') when 'poll' then '📊 ' || new.body else new.body end;
  for v_member in
    select user_id from public.junte_members
     where junte_id = new.junte_id and status = 'joined' and not muted and user_id <> new.sender_id
       and not public.is_blocked_between(user_id, new.sender_id)
  loop
    perform public.enqueue_junte_push(v_member.user_id, new.sender_id, new.junte_id, 'junte_message', v_title, v_body);
  end loop;
  return new;
end;
$$;
drop trigger if exists junte_messages_notify on public.junte_messages;
create trigger junte_messages_notify after insert on public.junte_messages for each row execute function public.notify_junte_message();

-- Al salir alguien (o borrar su cuenta): fuera sus votos y el grupo nunca queda sin administrador ni vacío.
create or replace function public.after_junte_member_left()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.juntes where id = old.junte_id) then return old; end if;
  delete from public.junte_poll_votes where junte_id = old.junte_id and user_id = old.user_id;
  if not exists (select 1 from public.junte_members where junte_id = old.junte_id and status = 'joined') then
    delete from public.juntes where id = old.junte_id;
  elsif not exists (select 1 from public.junte_members where junte_id = old.junte_id and role = 'admin' and status = 'joined') then
    update public.junte_members set role = 'admin'
     where junte_id = old.junte_id
       and user_id = (select user_id from public.junte_members where junte_id = old.junte_id and status = 'joined' order by joined_at, user_id limit 1);
  end if;
  return old;
end;
$$;
drop trigger if exists junte_members_left on public.junte_members;
create trigger junte_members_left after delete on public.junte_members for each row execute function public.after_junte_member_left();

-- ---------------------------------------------------------------- recordatorios
create or replace function public.sync_junte_reminders(p_junte_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  j public.juntes%rowtype;
  v_local timestamp;
  v_same_day timestamptz;
begin
  delete from public.junte_reminders where junte_id = p_junte_id;
  select * into j from public.juntes where id = p_junte_id;
  if not found or not j.reminders_enabled or j.status <> 'active' then return; end if;
  if j.starts_at - interval '24 hours' > now() then
    insert into public.junte_reminders values (j.id, 'day_before', j.starts_at - interval '24 hours', null);
  end if;
  -- El mismo día a las 9:00 del lugar; 2 h antes si empieza temprano; 1 h antes si las 9:00 ya pasaron.
  v_local := j.starts_at at time zone j.time_zone;
  v_same_day := case when extract(hour from v_local) < 11 then j.starts_at - interval '2 hours'
                     else (date_trunc('day', v_local) + interval '9 hours') at time zone j.time_zone end;
  if v_same_day <= now() then v_same_day := j.starts_at - interval '1 hour'; end if;
  if v_same_day > now() then
    insert into public.junte_reminders values (j.id, 'same_day', v_same_day, null);
  end if;
end;
$$;

create or replace function public.dispatch_junte_reminders()
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_item record;
  v_member record;
  v_when text;
  v_total integer := 0;
begin
  for v_item in
    with due as (
      select r.junte_id, r.kind from public.junte_reminders r
       where r.sent_at is null and r.due_at <= now() order by r.due_at limit 50 for update skip locked
    )
    update public.junte_reminders r set sent_at = now() from due, public.juntes j
     where r.junte_id = due.junte_id and r.kind = due.kind and j.id = r.junte_id
    returning r.kind, j.*
  loop
    continue when v_item.status <> 'active' or v_item.starts_at <= now();
    v_when := case v_item.kind when 'day_before' then 'Mañana' else 'Hoy' end
      || ' a las ' || to_char(v_item.starts_at at time zone v_item.time_zone, 'HH24:MI') || coalesce(' en ' || nullif(btrim(v_item.place), ''), '');
    perform public.junte_system_message(v_item.id, '⏰ ' || v_when);
    for v_member in
      select m.user_id from public.junte_members m
       where m.junte_id = v_item.id and m.status = 'joined'
         and not exists (
           select 1 from public.junte_poll_votes v join public.junte_poll_options o on o.id = v.option_id
            where v.junte_id = m.junte_id and v.user_id = m.user_id and o.rsvp = 'declined')
    loop
      perform public.enqueue_junte_push(v_member.user_id, v_item.created_by, v_item.id, 'junte_reminder', '⏰ ' || v_item.name, v_when);
    end loop;
    v_total := v_total + 1;
  end loop;
  return v_total;
end;
$$;

-- ---------------------------------------------------------------- acciones del cliente
create or replace function public.require_junte_admin(p_junte_id uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if public.junte_role(p_junte_id) is distinct from 'admin' then
    raise exception 'Solo quien administra el junte puede hacer esto.' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.new_junte_code()
returns text language plpgsql volatile set search_path = public, extensions as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea := decode(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'hex');
  v_code text := '';
begin
  -- Bytes 0-5 y 16-19: los de versión y variante del uuid no son aleatorios.
  for i in 0..9 loop
    v_code := v_code || substr(v_alphabet, 1 + (get_byte(v_bytes, case when i < 6 then i else i + 10 end) % 32), 1);
  end loop;
  return v_code;
end;
$$;

create or replace function public.invite_to_junte(p_junte_id uuid, p_friend_ids uuid[])
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_junte public.juntes%rowtype;
  v_friend uuid;
  v_added integer := 0;
begin
  if public.junte_role(p_junte_id) is null then raise exception 'No perteneces a este junte.' using errcode = '42501'; end if;
  select * into v_junte from public.juntes where id = p_junte_id for update;
  if v_junte.status <> 'active' then raise exception 'Este junte está cancelado.'; end if;
  for v_friend in
    select distinct f.id from unnest(coalesce(p_friend_ids, '{}')) as f(id)
     where exists (select 1 from public.friendships s where s.status = 'accepted'
       and ((s.user_id = v_me and s.friend_id = f.id) or (s.friend_id = v_me and s.user_id = f.id)))
       and not exists (select 1 from public.junte_members m where m.junte_id = p_junte_id and m.user_id = f.id)
  loop
    if (select count(*) from public.junte_members where junte_id = p_junte_id) >= 100 then raise exception 'Un junte admite hasta 100 personas.'; end if;
    insert into public.junte_members (junte_id, user_id, invited_by) values (p_junte_id, v_friend, v_me);
    perform public.enqueue_junte_push(v_friend, v_me, p_junte_id, 'junte_invite', v_junte.name,
      public.junte_display_name(v_me) || ' te invitó a un junte');
    v_added := v_added + 1;
  end loop;
  return v_added;
end;
$$;

create or replace function public.create_junte(
  p_id uuid, p_name text, p_category text, p_starts_at timestamptz, p_time_zone text, p_place text,
  p_venue_id bigint, p_external_invite boolean, p_reminders boolean, p_friend_ids uuid[]
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_me uuid := auth.uid();
  v_poll uuid;
  v_kinds text[];
begin
  if v_me is null then raise exception 'Inicia sesión.' using errcode = '42501'; end if;
  -- Reintento del mismo envío: no crea otro.
  if exists (select 1 from public.juntes where id = p_id and created_by = v_me) then return p_id; end if;
  if p_starts_at <= now() then raise exception 'Elige una fecha y hora futuras.'; end if;
  if (select count(*) from public.juntes where created_by = v_me and created_at > now() - interval '1 day') >= 20 then
    raise exception 'Creaste muchos juntes hoy. Inténtalo mañana.';
  end if;
  perform now() at time zone p_time_zone;

  insert into public.juntes (id, name, category, starts_at, time_zone, place, venue_id, reminders_enabled, created_by)
  values (p_id, btrim(p_name), p_category, p_starts_at, p_time_zone, nullif(btrim(p_place), ''), p_venue_id, p_reminders, v_me);
  insert into public.junte_members (junte_id, user_id, role, status, joined_at) values (p_id, v_me, 'admin', 'joined', now());
  if p_external_invite then insert into public.junte_invite_links (junte_id, code) values (p_id, public.new_junte_code()); end if;

  perform public.sync_junte_reminders(p_id);
  perform public.junte_system_message(p_id, public.junte_display_name(v_me) || ' creó el junte');
  select array_agg(kind) into v_kinds from public.junte_reminders where junte_id = p_id;
  if v_kinds is not null then
    perform public.junte_system_message(p_id, '⏰ Recordatorio programado: ' || case
      when cardinality(v_kinds) = 2 then '1 día antes y el mismo día' when 'day_before' = any(v_kinds) then '1 día antes' else 'el mismo día' end);
  end if;

  insert into public.junte_polls (junte_id, kind, question, created_by) values (p_id, 'attendance', '¿Vas a venir?', v_me) returning id into v_poll;
  insert into public.junte_poll_options (poll_id, position, label, rsvp)
  values (v_poll, 0, 'Voy', 'going'), (v_poll, 1, 'Tal vez', 'maybe'), (v_poll, 2, 'No voy', 'declined');
  insert into public.junte_messages (junte_id, sender_id, kind, body, poll_id, created_at) values (p_id, v_me, 'poll', '¿Vas a venir?', v_poll, clock_timestamp());

  perform public.invite_to_junte(p_id, p_friend_ids);
  return p_id;
end;
$$;

create or replace function public.update_junte(
  p_junte_id uuid, p_name text, p_category text, p_starts_at timestamptz, p_time_zone text, p_place text, p_venue_id bigint, p_reminders boolean
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_old public.juntes%rowtype;
  v_new public.juntes%rowtype;
  v_member record;
  v_text text;
begin
  perform public.require_junte_admin(p_junte_id);
  select * into v_old from public.juntes where id = p_junte_id for update;
  if v_old.status <> 'active' then raise exception 'Este junte está cancelado.'; end if;
  if p_starts_at <> v_old.starts_at and p_starts_at <= now() then raise exception 'Elige una fecha y hora futuras.'; end if;
  perform now() at time zone p_time_zone;
  update public.juntes set name = btrim(p_name), category = p_category, starts_at = p_starts_at, time_zone = p_time_zone,
    place = nullif(btrim(p_place), ''), venue_id = p_venue_id, reminders_enabled = p_reminders, updated_at = now()
   where id = p_junte_id returning * into v_new;
  if (v_new.starts_at, v_new.time_zone, v_new.reminders_enabled) is distinct from (v_old.starts_at, v_old.time_zone, v_old.reminders_enabled) then
    perform public.sync_junte_reminders(p_junte_id);
  end if;
  if (v_new.starts_at, v_new.place) is distinct from (v_old.starts_at, v_old.place) then
    v_text := '📅 Ahora es el ' || to_char(v_new.starts_at at time zone v_new.time_zone, 'DD/MM "a las" HH24:MI') || coalesce(' en ' || v_new.place, '');
    perform public.junte_system_message(p_junte_id, v_text);
    for v_member in select user_id from public.junte_members where junte_id = p_junte_id and user_id <> auth.uid() loop
      perform public.enqueue_junte_push(v_member.user_id, auth.uid(), p_junte_id, 'junte_update', v_new.name, v_text);
    end loop;
  end if;
end;
$$;

create or replace function public.cancel_junte(p_junte_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_name text;
  v_member record;
begin
  perform public.require_junte_admin(p_junte_id);
  update public.juntes set status = 'cancelled', updated_at = now() where id = p_junte_id and status = 'active' returning name into v_name;
  if v_name is null then return; end if;
  delete from public.junte_reminders where junte_id = p_junte_id;
  delete from public.junte_invite_links where junte_id = p_junte_id;
  perform public.junte_system_message(p_junte_id, '🚫 El junte se canceló');
  for v_member in select user_id from public.junte_members where junte_id = p_junte_id and user_id <> auth.uid() loop
    perform public.enqueue_junte_push(v_member.user_id, auth.uid(), p_junte_id, 'junte_update', v_name, 'El junte se canceló');
  end loop;
end;
$$;

create or replace function public.respond_junte_invite(p_junte_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_accept then
    update public.junte_members set status = 'joined', joined_at = now(), last_read_at = now()
     where junte_id = p_junte_id and user_id = auth.uid() and status = 'invited';
    if found then perform public.junte_system_message(p_junte_id, public.junte_display_name(auth.uid()) || ' se unió'); end if;
  else
    delete from public.junte_members where junte_id = p_junte_id and user_id = auth.uid() and status = 'invited';
  end if;
end;
$$;

create or replace function public.leave_junte(p_junte_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.junte_members where junte_id = p_junte_id and user_id = auth.uid() and status = 'joined';
  if found and exists (select 1 from public.juntes where id = p_junte_id) then
    perform public.junte_system_message(p_junte_id, public.junte_display_name(auth.uid()) || ' salió');
  end if;
end;
$$;

create or replace function public.remove_junte_member(p_junte_id uuid, p_user_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_status text;
begin
  perform public.require_junte_admin(p_junte_id);
  if p_user_id = auth.uid() then raise exception 'Usa «Salir del junte».'; end if;
  delete from public.junte_members where junte_id = p_junte_id and user_id = p_user_id returning status into v_status;
  if v_status = 'joined' then perform public.junte_system_message(p_junte_id, public.junte_display_name(p_user_id) || ' ya no está en el junte'); end if;
end;
$$;

-- Activar de nuevo genera otro código: así se anula un enlace que se filtró.
create or replace function public.set_junte_invite_link(p_junte_id uuid, p_enabled boolean)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_code text;
begin
  perform public.require_junte_admin(p_junte_id);
  delete from public.junte_invite_links where junte_id = p_junte_id;
  if p_enabled and exists (select 1 from public.juntes where id = p_junte_id and status = 'active') then
    insert into public.junte_invite_links (junte_id, code) values (p_junte_id, public.new_junte_code()) returning code into v_code;
  end if;
  return v_code;
end;
$$;

create or replace function public.preview_junte_invite(p_code text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('junte_id', j.id, 'name', j.name, 'category', j.category, 'starts_at', j.starts_at, 'place', j.place,
    'member_count', (select count(*) from public.junte_members m where m.junte_id = j.id and m.status = 'joined'),
    'joined', public.junte_role(j.id) is not null)
  from public.junte_invite_links l join public.juntes j on j.id = l.junte_id
  where l.code = upper(btrim(p_code)) and j.status = 'active' and auth.uid() is not null
    and not public.is_blocked_between(auth.uid(), j.created_by);
$$;

create or replace function public.join_junte_by_code(p_code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_junte uuid;
  v_joined boolean;
begin
  if auth.uid() is null then raise exception 'Inicia sesión.' using errcode = '42501'; end if;
  select j.id into v_junte from public.junte_invite_links l join public.juntes j on j.id = l.junte_id
   where l.code = upper(btrim(p_code)) and j.status = 'active' and not public.is_blocked_between(auth.uid(), j.created_by) for update of j;
  if v_junte is null then raise exception 'Esta invitación ya no es válida.'; end if;
  if public.junte_role(v_junte) is not null then return v_junte; end if;
  if (select count(*) from public.junte_members where junte_id = v_junte and user_id <> auth.uid()) >= 100 then raise exception 'Este junte está completo.'; end if;
  insert into public.junte_members (junte_id, user_id, status, joined_at) values (v_junte, auth.uid(), 'joined', now())
  on conflict (junte_id, user_id) do update set status = 'joined', joined_at = now(), last_read_at = now();
  perform public.junte_system_message(v_junte, public.junte_display_name(auth.uid()) || ' se unió con el enlace');
  return v_junte;
end;
$$;

create or replace function public.create_junte_poll(p_id uuid, p_junte_id uuid, p_question text, p_options text[])
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_options text[];
begin
  if public.junte_role(p_junte_id) is null then raise exception 'No perteneces a este junte.' using errcode = '42501'; end if;
  if exists (select 1 from public.junte_polls where id = p_id and junte_id = p_junte_id) then return p_id; end if;
  select array_agg(btrim(o) order by n) into v_options from unnest(p_options) with ordinality as t(o, n) where btrim(o) <> '';
  if coalesce(cardinality(v_options), 0) not between 2 and 10 then raise exception 'La encuesta necesita entre 2 y 10 opciones.'; end if;
  insert into public.junte_polls (id, junte_id, question, created_by) values (p_id, p_junte_id, btrim(p_question), auth.uid());
  insert into public.junte_poll_options (poll_id, position, label) select p_id, n - 1, o from unnest(v_options) with ordinality as t(o, n);
  insert into public.junte_messages (junte_id, sender_id, kind, body, poll_id) values (p_junte_id, auth.uid(), 'poll', btrim(p_question), p_id);
  return p_id;
end;
$$;

create or replace function public.vote_junte_poll(p_poll_id uuid, p_option_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_junte uuid;
begin
  select junte_id into v_junte from public.junte_polls where id = p_poll_id;
  if v_junte is null or public.junte_role(v_junte) is null then raise exception 'No perteneces a este junte.' using errcode = '42501'; end if;
  insert into public.junte_poll_votes (poll_id, user_id, option_id, junte_id) values (p_poll_id, auth.uid(), p_option_id, v_junte)
  on conflict (poll_id, user_id) do update set option_id = excluded.option_id, updated_at = now();
end;
$$;

-- Devuelve la ruta de la foto para que el cliente borre el archivo.
create or replace function public.delete_junte_message(p_message_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  m public.junte_messages%rowtype;
begin
  select * into m from public.junte_messages where id = p_message_id for update;
  if m.id is null or m.kind not in ('text', 'photo') or public.junte_role(m.junte_id) is null
     or (m.sender_id <> auth.uid() and public.junte_role(m.junte_id) <> 'admin') then
    raise exception 'No puedes eliminar este mensaje.' using errcode = '42501';
  end if;
  update public.junte_messages set body = '', media_path = null, deleted_at = now() where id = p_message_id;
  return m.media_path;
end;
$$;

create or replace function public.mark_junte_read(p_junte_id uuid)
returns void language sql security definer set search_path = public as $$
  update public.junte_members set last_read_at = now() where junte_id = p_junte_id and user_id = auth.uid() and status = 'joined';
$$;

create or replace function public.get_my_juntes()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x.last_at desc), '[]'::jsonb) from (
    select j.id, j.name, j.category, j.starts_at, j.time_zone, j.place, j.venue_id, j.status, j.reminders_enabled,
      me.role, me.status as my_status, me.muted, public.junte_display_name(me.invited_by) as invited_by_name,
      (select count(*) from public.junte_members m where m.junte_id = j.id and m.status = 'joined') as member_count,
      (select l.code from public.junte_invite_links l where l.junte_id = j.id and me.status = 'joined') as invite_code,
      last.kind as last_kind, last.body as last_body, last.deleted_at is not null as last_deleted,
      case when last.sender_id is null then null when last.sender_id = me.user_id then 'Tú' else public.junte_display_name(last.sender_id) end as last_sender_name,
      coalesce(last.created_at, me.created_at) as last_at,
      case when me.status = 'joined' then (select count(*) from public.junte_messages u where u.junte_id = j.id and u.created_at > me.last_read_at
        and u.sender_id <> me.user_id and u.deleted_at is null) else 0 end as unread
    from public.junte_members me
    join public.juntes j on j.id = me.junte_id
    left join lateral (select * from public.junte_messages lm where lm.junte_id = j.id and me.status = 'joined' order by lm.created_at desc, lm.id desc limit 1) last on true
    where me.user_id = auth.uid() and (me.status = 'joined' or j.status = 'active')
  ) x;
$$;

-- Los miembros se ven entre sí aunque su perfil sea privado; quien ya salió conserva su nombre en sus mensajes.
create or replace function public.get_junte_people(p_junte_id uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', x.user_id, 'name', public.junte_display_name(x.user_id), 'avatar_url', p.avatar_url,
      'role', m.role, 'status', coalesce(m.status, 'left')) order by m.status desc nulls last, m.joined_at nulls last), '[]'::jsonb)
  from (select user_id from public.junte_members where junte_id = p_junte_id
        union select sender_id from public.junte_messages where junte_id = p_junte_id and sender_id is not null) x
  left join public.junte_members m on m.junte_id = p_junte_id and m.user_id = x.user_id
  left join public.profiles p on p.id = x.user_id
  where public.junte_role(p_junte_id) is not null;
$$;

create or replace function public.get_juntes_badge()
returns integer language sql stable security definer set search_path = public as $$
  select (
    (select count(*) from public.junte_members m join public.juntes j on j.id = m.junte_id
      where m.user_id = auth.uid() and m.status = 'invited' and j.status = 'active')
    + (select count(*) from public.junte_members me where me.user_id = auth.uid() and me.status = 'joined' and not me.muted
        and exists (select 1 from public.junte_messages u where u.junte_id = me.junte_id and u.created_at > me.last_read_at
          and u.sender_id <> me.user_id and u.deleted_at is null))
  )::integer;
$$;

-- ---------------------------------------------------------------- permisos de ejecución
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.proname = any (array[
        'junte_role', 'is_junte_participant', 'junte_id_from_path', 'invite_to_junte', 'create_junte', 'update_junte', 'cancel_junte',
        'respond_junte_invite', 'leave_junte', 'remove_junte_member', 'set_junte_invite_link', 'preview_junte_invite', 'join_junte_by_code',
        'create_junte_poll', 'vote_junte_poll', 'delete_junte_message', 'mark_junte_read', 'get_my_juntes', 'get_junte_people', 'get_juntes_badge'
      ]) as is_client
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like '%junte%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
    if f.is_client then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end;
$$;

-- ---------------------------------------------------------------- tiempo real y cron
do $$
declare
  t text;
begin
  foreach t in array array['juntes', 'junte_members', 'junte_messages', 'junte_poll_votes'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end;
$$;

select cron.schedule('dispatch-junte-reminders', '*/5 * * * *', 'select public.dispatch_junte_reminders();');

notify pgrst, 'reload schema';
