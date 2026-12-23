-- 0078: eliminar/editar/reaccionar a mensajes propios y "eliminar para mí".
--
-- protect_direct_message_fields rechazaba todo UPDATE que no hiciera el destinatario:
-- el remitente no podía eliminar, editar ni reaccionar a sus mensajes, y la Edge
-- Function notification-action (service_role) no podía marcarlos como leídos.

-- 1) Reglas de edición por rol.
create or replace function public.protect_direct_message_fields()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if new.id is distinct from old.id
     or new.sender_id is distinct from old.sender_id
     or new.recipient_id is distinct from old.recipient_id
     or new.created_at is distinct from old.created_at then
    raise exception 'direct_message_immutable_fields' using errcode = '42501';
  end if;

  -- service_role y procesos internos no tienen auth.uid().
  if v_uid is null then
    return new;
  end if;

  if v_uid = old.sender_id then
    -- Los recibos solo los escribe quien recibe.
    new.read_at := old.read_at;
    new.delivered_at := old.delivered_at;
    if old.deleted_at is not null then
      new.deleted_at := old.deleted_at;
      new.edited_at := old.edited_at;
      new.body := old.body;
    elsif new.deleted_at is not null then
      new.body := '';
      new.overlay_text := null;
      new.location_payload := null;
      new.reactions := '{}'::jsonb;
    end if;
  elsif v_uid = old.recipient_id then
    new.body := old.body;
    new.edited_at := old.edited_at;
    new.deleted_at := old.deleted_at;
  else
    raise exception 'direct_message_forbidden' using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function public.protect_direct_message_fields() from public, anon, authenticated;

-- Desde la API solo se tocan estas columnas; las reacciones van por toggle_message_reaction.
revoke update on public.direct_messages from anon, authenticated;
grant update (body, edited_at, deleted_at, read_at, delivered_at)
  on public.direct_messages to authenticated;

-- 2) Al eliminar para todos, el texto tampoco debe quedar en la actividad.
create or replace function public.scrub_deleted_direct_message_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.activities
     set message = 'Mensaje eliminado'
   where direct_message_id = new.id;
  return null;
end;
$$;

revoke all on function public.scrub_deleted_direct_message_activity() from public, anon, authenticated;

drop trigger if exists direct_messages_scrub_deleted_activity on public.direct_messages;
create trigger direct_messages_scrub_deleted_activity
after update of deleted_at on public.direct_messages
for each row
when (old.deleted_at is null and new.deleted_at is not null)
execute function public.scrub_deleted_direct_message_activity();

-- 3) "Eliminar para mí": privado de cada usuario, la otra persona no lo sabe.
create table if not exists public.direct_message_hidden (
  user_id uuid not null references auth.users (id) on delete cascade,
  message_id uuid not null references public.direct_messages (id) on delete cascade,
  hidden_at timestamptz not null default now(),
  primary key (user_id, message_id)
);

create index if not exists direct_message_hidden_message_idx
  on public.direct_message_hidden (message_id);

alter table public.direct_message_hidden enable row level security;

drop policy if exists direct_message_hidden_select_own on public.direct_message_hidden;
create policy direct_message_hidden_select_own
  on public.direct_message_hidden
  for select to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.direct_message_hidden from anon, authenticated;
grant select on public.direct_message_hidden to authenticated;

create or replace function public.hide_direct_messages(p_message_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_count integer;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_message_ids is null or cardinality(p_message_ids) = 0 or cardinality(p_message_ids) > 200 then
    raise exception 'invalid_message_ids' using errcode = '22023';
  end if;

  insert into public.direct_message_hidden (user_id, message_id)
  select v_uid, m.id
    from public.direct_messages m
   where m.id = any (p_message_ids)
     and v_uid in (m.sender_id, m.recipient_id)
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.hide_direct_messages(uuid[]) from public, anon;
grant execute on function public.hide_direct_messages(uuid[]) to authenticated;

-- Restrictiva: se suma (AND) a las políticas de lectura existentes, también en Realtime.
drop policy if exists direct_messages_select_not_hidden on public.direct_messages;
create policy direct_messages_select_not_hidden
  on public.direct_messages
  as restrictive
  for select to authenticated
  using (
    not exists (
      select 1 from public.direct_message_hidden h
       where h.message_id = direct_messages.id
         and h.user_id = (select auth.uid())
    )
  );

-- 4) Las RPC de bandeja son SECURITY DEFINER: deben excluir los ocultos a mano.
create or replace function public.get_inbox(p_limit integer default 200)
returns table(other_id uuid, other_name text, other_avatar_url text, last_message_id uuid, last_body text, last_kind text, last_sender_id uuid, last_created_at timestamptz, last_deleted_at timestamptz, last_read_at timestamptz, last_delivered_at timestamptz, unread_count integer)
language sql
stable security definer
set search_path to 'public'
as $function$
  with partners as (
    select dm.recipient_id as other_id from public.direct_messages dm where dm.sender_id = auth.uid()
    union
    select dm.sender_id as other_id from public.direct_messages dm where dm.recipient_id = auth.uid()
  )
  select
    p.other_id,
    nullif(trim(vp.name), '') as other_name,
    vp.avatar_url as other_avatar_url,
    lm.id, lm.body, lm.kind, lm.sender_id, lm.created_at, lm.deleted_at, lm.read_at, lm.delivered_at,
    coalesce(u.c, 0) as unread_count
  from partners p
  cross join lateral (
    select x.*
    from (
      (select m.id, m.body, m.kind, m.sender_id, m.created_at, m.deleted_at, m.read_at, m.delivered_at
         from public.direct_messages m
        where m.sender_id = auth.uid() and m.recipient_id = p.other_id
          and not exists (select 1 from public.direct_message_hidden h where h.message_id = m.id and h.user_id = auth.uid())
        order by m.created_at desc, m.id desc
        limit 1)
      union all
      (select m.id, m.body, m.kind, m.sender_id, m.created_at, m.deleted_at, m.read_at, m.delivered_at
         from public.direct_messages m
        where m.sender_id = p.other_id and m.recipient_id = auth.uid()
          and not exists (select 1 from public.direct_message_hidden h where h.message_id = m.id and h.user_id = auth.uid())
        order by m.created_at desc, m.id desc
        limit 1)
    ) x
    order by x.created_at desc, x.id desc
    limit 1
  ) lm
  left join lateral (
    select count(*)::integer as c
      from public.direct_messages m
     where m.sender_id = p.other_id
       and m.recipient_id = auth.uid()
       and m.read_at is null
       and m.deleted_at is null
       and not exists (select 1 from public.direct_message_hidden h where h.message_id = m.id and h.user_id = auth.uid())
  ) u on true
  left join lateral public.get_visible_profiles(array[p.other_id]) vp on true
  where auth.uid() is not null
    and not public.is_blocked_between(auth.uid(), p.other_id)
  order by lm.created_at desc
  limit least(greatest(coalesce(p_limit, 200), 1), 500);
$function$;

create or replace function public.get_unread_summary()
returns table(unread_conversations integer, unread_messages integer)
language sql
stable security definer
set search_path to 'public'
as $function$
  select count(distinct dm.sender_id)::integer, count(*)::integer
  from public.direct_messages dm
  where dm.recipient_id = auth.uid()
    and dm.read_at is null
    and dm.deleted_at is null
    and not public.is_blocked_between(dm.sender_id, dm.recipient_id)
    and not exists (select 1 from public.direct_message_hidden h where h.message_id = dm.id and h.user_id = auth.uid());
$function$;

notify pgrst, 'reload schema';
