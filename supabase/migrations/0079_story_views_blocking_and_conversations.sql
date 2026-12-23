-- 0079: vistas de Estados, bloqueo con autor y borrado de conversaciones.
--
-- 1) can_view_story solo conocía 'public', 'all_friends' y 'close_friends', pero la app publica
--    con 'friends', 'everyone', 'friends_except' y 'only_share_with'. La política INSERT de
--    story_views la usa, así que RLS rechazaba TODAS las vistas y el autor veía siempre 0.
-- 2) friendships no guardaba quién bloqueó: el bloqueado podía borrar la fila y desbloquearse,
--    y no se podía bloquear a un amigo ya aceptado.
-- 3) Eliminar una conversación completa solo para quien la elimina.

-- ───────── 1. Vistas de Estados ─────────
create or replace function public.can_view_story(p_story_id bigint, p_viewer uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $function$
  select exists (
    select 1
      from public.stories s
     where s.id = p_story_id
       and s.expires_at > now()
       and (
         s.user_id = p_viewer
         or (
           not public.is_blocked_between(s.user_id, p_viewer)
           and (
             s.privacy in ('everyone', 'public')
             or (s.privacy = 'only_share_with' and p_viewer = any (coalesce(s.included_user_ids, '{}'::uuid[])))
             or (s.privacy = 'close_friends' and exists (
               select 1 from public.close_friends cf
                where cf.owner_id = s.user_id and cf.friend_id = p_viewer))
             or (
               (s.privacy in ('friends', 'all_friends')
                 or (s.privacy = 'friends_except' and not (p_viewer = any (coalesce(s.excluded_user_ids, '{}'::uuid[])))))
               and exists (
                 select 1 from public.friendships f
                  where f.status = 'accepted'
                    and ((f.user_id = s.user_id and f.friend_id = p_viewer)
                      or (f.friend_id = s.user_id and f.user_id = p_viewer)))
             )
           )
         )
       )
  );
$function$;

-- Lista completa para el autor. get_visible_profiles oculta perfiles no públicos que no son amigos,
-- y esas personas aparecían como "Usuario" aunque hubieran podido ver el Estado.
create or replace function public.get_story_viewers(p_story_id bigint)
returns table (viewer_id uuid, name text, avatar_url text, viewed_at timestamptz, emoji text)
language sql
stable security definer
set search_path to ''
as $function$
  select v.viewer_id, nullif(trim(p.name), ''), p.avatar_url, v.viewed_at, r.emoji
    from public.story_views v
    join public.stories s on s.id = v.story_id and s.user_id = auth.uid()
    left join public.profiles p on p.id = v.viewer_id
    left join public.story_reactions r on r.story_id = v.story_id and r.user_id = v.viewer_id
   where v.story_id = p_story_id
   order by v.viewed_at desc;
$function$;

revoke all on function public.get_story_viewers(bigint) from public, anon;
grant execute on function public.get_story_viewers(bigint) to authenticated, service_role;

-- ───────── 2. Bloqueo con autor ─────────
-- Sin FK: la fila ya se elimina en cascada con cualquiera de los dos usuarios.
alter table public.friendships add column if not exists blocked_by uuid;

create or replace function public.set_friendship_blocked_by()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  -- El cliente nunca decide este valor.
  if new.status <> 'blocked' then
    new.blocked_by := null;
  elsif tg_op = 'UPDATE' and old.status = 'blocked' then
    new.blocked_by := old.blocked_by;
  else
    new.blocked_by := auth.uid();
  end if;
  return new;
end;
$function$;

drop trigger if exists friendships_set_blocked_by on public.friendships;
create trigger friendships_set_blocked_by
  before insert or update on public.friendships
  for each row execute function public.set_friendship_blocked_by();

-- Los bloqueos anteriores (blocked_by nulo) conservan el comportamiento que tenían.
drop policy if exists friendships_delete_block_owner on public.friendships;
create policy friendships_delete_block_owner on public.friendships
  as restrictive for delete to authenticated
  using (status <> 'blocked' or blocked_by is null or blocked_by = (select auth.uid()));

/** Devuelve quién mantiene el bloqueo después del cambio: 'me', 'them' o 'none'. */
create or replace function public.set_user_blocked(p_other uuid, p_blocked boolean)
returns text
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_id bigint;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_other is null or p_other = v_uid or p_blocked is null then
    raise exception 'invalid_block_target' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(least(v_uid, p_other)::text || greatest(v_uid, p_other)::text, 0));

  if p_blocked then
    if not exists (
      select 1 from public.friendships f
       where f.status = 'blocked' and (f.blocked_by is null or f.blocked_by = v_uid)
         and ((f.user_id = v_uid and f.friend_id = p_other) or (f.user_id = p_other and f.friend_id = v_uid))
    ) then
      update public.friendships f set status = 'blocked'
       where f.id = (
         select x.id from public.friendships x
          where x.status <> 'blocked'
            and ((x.user_id = v_uid and x.friend_id = p_other) or (x.user_id = p_other and x.friend_id = v_uid))
          order by x.id limit 1)
      returning f.id into v_id;
      if v_id is null then
        -- Sin relación previa, o la otra persona ya bloqueó: se usa la dirección que esté libre.
        insert into public.friendships (user_id, friend_id, status) values (v_uid, p_other, 'blocked')
        on conflict (user_id, friend_id) do nothing returning id into v_id;
        if v_id is null then
          insert into public.friendships (user_id, friend_id, status) values (p_other, v_uid, 'blocked')
          on conflict (user_id, friend_id) do nothing;
        end if;
      end if;
    end if;
    return 'me';
  end if;

  delete from public.friendships f
   where f.status = 'blocked' and (f.blocked_by is null or f.blocked_by = v_uid)
     and ((f.user_id = v_uid and f.friend_id = p_other) or (f.user_id = p_other and f.friend_id = v_uid));
  return case when public.is_blocked_between(v_uid, p_other) then 'them' else 'none' end;
end;
$function$;

revoke all on function public.set_user_blocked(uuid, boolean) from public, anon;
grant execute on function public.set_user_blocked(uuid, boolean) to authenticated, service_role;

-- ───────── 3. Conversaciones ─────────
/** Oculta para quien llama todos los mensajes con p_other. Un mensaje nuevo vuelve a crear el chat. */
create or replace function public.hide_conversation(p_other uuid)
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_count integer;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_other is null or p_other = v_uid then
    raise exception 'invalid_conversation' using errcode = '22023';
  end if;
  insert into public.direct_message_hidden (user_id, message_id)
  select v_uid, m.id
    from public.direct_messages m
   where (m.sender_id = v_uid and m.recipient_id = p_other)
      or (m.sender_id = p_other and m.recipient_id = v_uid)
  on conflict do nothing;
  get diagnostics v_count = row_count;
  -- Los avisos de esos mensajes tampoco deben quedar pendientes.
  update public.activities a set read_at = now()
   where a.recipient_id = v_uid and a.actor_id = p_other and a.type = 'direct_message' and a.read_at is null;
  return v_count;
end;
$function$;

revoke all on function public.hide_conversation(uuid) from public, anon;
grant execute on function public.hide_conversation(uuid) to authenticated, service_role;

-- Igual que en 0078, salvo que una conversación que YO bloqueé sigue en mi bandeja para poder desbloquearla.
create or replace function public.get_inbox(p_limit integer default 200)
returns table(other_id uuid, other_name text, other_avatar_url text, last_message_id uuid, last_body text, last_kind text, last_sender_id uuid, last_created_at timestamp with time zone, last_deleted_at timestamp with time zone, last_read_at timestamp with time zone, last_delivered_at timestamp with time zone, unread_count integer)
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
    coalesce(nullif(trim(vp.name), ''), nullif(trim(bp.name), '')) as other_name,
    coalesce(vp.avatar_url, bp.avatar_url) as other_avatar_url,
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
  left join public.profiles bp on bp.id = p.other_id and exists (
    select 1 from public.friendships f
     where f.status = 'blocked' and f.blocked_by = auth.uid()
       and ((f.user_id = auth.uid() and f.friend_id = p.other_id) or (f.user_id = p.other_id and f.friend_id = auth.uid())))
  where auth.uid() is not null
    and not exists (
      select 1 from public.friendships f
       where f.status = 'blocked' and f.blocked_by is distinct from auth.uid()
         and ((f.user_id = auth.uid() and f.friend_id = p.other_id) or (f.user_id = p.other_id and f.friend_id = auth.uid())))
  order by lm.created_at desc
  limit least(greatest(coalesce(p_limit, 200), 1), 500);
$function$;

notify pgrst, 'reload schema';
