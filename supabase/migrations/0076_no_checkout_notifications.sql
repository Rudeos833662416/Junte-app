-- 0076: terminar un Brindis ya no genera actividad ni notificación para las amistades.
-- Solo se produce 'check_in'. Las filas 'check_out' anteriores se conservan.
create or replace function public.create_checkin_activity()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare venue_label text;
begin
  if not (tg_op = 'INSERT' and new.status = 'active') then
    return new;
  end if;
  select coalesce(v.name, 'cerca de tu zona') into venue_label from public.venues v where v.id = new.venue_id;
  venue_label := coalesce(venue_label, 'cerca de tu zona');
  insert into public.activities (recipient_id, actor_id, type, checkin_id, venue_id, message)
  select case when f.user_id = new.user_id then f.friend_id else f.user_id end, new.user_id, 'check_in', new.id, new.venue_id,
    'está tomando algo en ' || venue_label
  from public.friendships f
  where f.status = 'accepted' and (f.user_id = new.user_id or f.friend_id = new.user_id)
    and case when f.user_id = new.user_id then f.friend_id else f.user_id end <> new.user_id
    and not public.is_blocked_between(new.user_id, case when f.user_id = new.user_id then f.friend_id else f.user_id end)
  on conflict (recipient_id, checkin_id, type) do nothing;
  return new;
end;
$function$;
