-- 0075: get_inbox expone delivered/read del último mensaje para ticks en bandeja.
-- Ya aplicada en producción (cymhbwgxmezrwofkbdqz).

drop function if exists public.get_inbox(integer);

create function public.get_inbox(p_limit integer default 200)
returns table (
  other_id uuid,
  other_name text,
  other_avatar_url text,
  last_message_id uuid,
  last_body text,
  last_kind text,
  last_sender_id uuid,
  last_created_at timestamptz,
  last_deleted_at timestamptz,
  last_read_at timestamptz,
  last_delivered_at timestamptz,
  unread_count integer
)
language sql
stable
security definer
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
    lm.id as last_message_id,
    lm.body as last_body,
    lm.kind as last_kind,
    lm.sender_id as last_sender_id,
    lm.created_at as last_created_at,
    lm.deleted_at as last_deleted_at,
    lm.read_at as last_read_at,
    lm.delivered_at as last_delivered_at,
    coalesce(u.c, 0) as unread_count
  from partners p
  cross join lateral (
    select x.id, x.body, x.kind, x.sender_id, x.created_at, x.deleted_at, x.read_at, x.delivered_at
    from (
      (select m.id, m.body, m.kind, m.sender_id, m.created_at, m.deleted_at, m.read_at, m.delivered_at
         from public.direct_messages m
        where m.sender_id = auth.uid() and m.recipient_id = p.other_id
        order by m.created_at desc, m.id desc limit 1)
      union all
      (select m.id, m.body, m.kind, m.sender_id, m.created_at, m.deleted_at, m.read_at, m.delivered_at
         from public.direct_messages m
        where m.sender_id = p.other_id and m.recipient_id = auth.uid()
        order by m.created_at desc, m.id desc limit 1)
    ) x
    order by x.created_at desc, x.id desc limit 1
  ) lm
  left join lateral (
    select count(*)::integer as c from public.direct_messages m
     where m.sender_id = p.other_id and m.recipient_id = auth.uid()
       and m.read_at is null and m.deleted_at is null
  ) u on true
  left join lateral public.get_visible_profiles(array[p.other_id]) vp on true
  where auth.uid() is not null
    and not public.is_blocked_between(auth.uid(), p.other_id)
  order by lm.created_at desc
  limit least(greatest(coalesce(p_limit, 200), 1), 500);
$function$;

grant execute on function public.get_inbox(integer) to authenticated;

create index if not exists direct_messages_pair_created_idx
  on public.direct_messages (sender_id, recipient_id, created_at desc, id desc);

create index if not exists direct_messages_unread_idx
  on public.direct_messages (recipient_id, sender_id)
  where read_at is null and deleted_at is null;
