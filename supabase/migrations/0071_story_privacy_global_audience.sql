-- 0071: privacidad global de Estados (everyone / friends / friends_except / only_share_with)
-- Añade listas de audiencia por historia y actualiza RLS + trigger de notificaciones.

alter table public.stories
  add column if not exists excluded_user_ids uuid[] not null default '{}';

alter table public.stories
  add column if not exists included_user_ids uuid[] not null default '{}';

alter table public.stories drop constraint if exists stories_privacy_check;
alter table public.stories add constraint stories_privacy_check
  check (
    privacy in (
      'everyone',
      'friends',
      'friends_except',
      'only_share_with',
      'all_friends',
      'close_friends',
      'public'
    )
  );

update public.stories
set privacy = case
  when privacy = 'public' then 'everyone'
  when privacy in ('all_friends', 'close_friends') then 'friends'
  else privacy
end
where privacy in ('public', 'all_friends', 'close_friends');

alter table public.stories alter column privacy set default 'friends';

drop policy if exists stories_select_visible on public.stories;
create policy stories_select_visible on public.stories
for select to authenticated
using (
  expires_at > now()
  and (
    user_id = auth.uid()
    or privacy in ('everyone', 'public')
    or (
      privacy in ('friends', 'all_friends')
      and exists (
        select 1 from public.friendships f
        where f.status = 'accepted'
          and (
            (f.user_id = auth.uid() and f.friend_id = stories.user_id)
            or (f.friend_id = auth.uid() and f.user_id = stories.user_id)
          )
      )
    )
    or (
      privacy = 'close_friends'
      and exists (
        select 1 from public.close_friends cf
        where cf.owner_id = stories.user_id
          and cf.friend_id = auth.uid()
      )
    )
    or (
      privacy = 'friends_except'
      and not (auth.uid() = any (coalesce(stories.excluded_user_ids, '{}')))
      and exists (
        select 1 from public.friendships f
        where f.status = 'accepted'
          and (
            (f.user_id = auth.uid() and f.friend_id = stories.user_id)
            or (f.friend_id = auth.uid() and f.user_id = stories.user_id)
          )
      )
    )
    or (
      privacy = 'only_share_with'
      and auth.uid() = any (coalesce(stories.included_user_ids, '{}'))
    )
  )
  and not public.is_blocked_between(user_id, auth.uid())
);

create or replace function public.create_activities_from_story()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_privacy text := coalesce(new.privacy, new.visibility, 'friends');
begin
  if new.expires_at <= now() then
    return new;
  end if;

  if v_privacy in ('everyone', 'public') then
    insert into public.activities (recipient_id, actor_id, type, story_id, message)
    select
      case when f.user_id = new.user_id then f.friend_id else f.user_id end,
      new.user_id,
      'story_new',
      new.id,
      'acaba de subir una historia nueva'
    from public.friendships f
    where f.status = 'accepted'
      and (f.user_id = new.user_id or f.friend_id = new.user_id)
      and case when f.user_id = new.user_id then f.friend_id else f.user_id end <> new.user_id
      and not public.is_blocked_between(
        new.user_id,
        case when f.user_id = new.user_id then f.friend_id else f.user_id end
      )
    on conflict (story_id, recipient_id) where type = 'story_new' do nothing;

  elsif v_privacy in ('friends', 'all_friends') then
    insert into public.activities (recipient_id, actor_id, type, story_id, message)
    select
      case when f.user_id = new.user_id then f.friend_id else f.user_id end,
      new.user_id,
      'story_new',
      new.id,
      'acaba de subir una historia nueva'
    from public.friendships f
    where f.status = 'accepted'
      and (f.user_id = new.user_id or f.friend_id = new.user_id)
      and case when f.user_id = new.user_id then f.friend_id else f.user_id end <> new.user_id
      and not public.is_blocked_between(
        new.user_id,
        case when f.user_id = new.user_id then f.friend_id else f.user_id end
      )
    on conflict (story_id, recipient_id) where type = 'story_new' do nothing;

  elsif v_privacy = 'close_friends' then
    insert into public.activities (recipient_id, actor_id, type, story_id, message)
    select
      cf.friend_id,
      new.user_id,
      'story_new',
      new.id,
      'acaba de subir una historia nueva'
    from public.close_friends cf
    where cf.owner_id = new.user_id
      and not public.is_blocked_between(new.user_id, cf.friend_id)
    on conflict (story_id, recipient_id) where type = 'story_new' do nothing;

  elsif v_privacy = 'friends_except' then
    insert into public.activities (recipient_id, actor_id, type, story_id, message)
    select
      case when f.user_id = new.user_id then f.friend_id else f.user_id end,
      new.user_id,
      'story_new',
      new.id,
      'acaba de subir una historia nueva'
    from public.friendships f
    where f.status = 'accepted'
      and (f.user_id = new.user_id or f.friend_id = new.user_id)
      and case when f.user_id = new.user_id then f.friend_id else f.user_id end <> new.user_id
      and not (
        case when f.user_id = new.user_id then f.friend_id else f.user_id end
        = any (coalesce(new.excluded_user_ids, '{}'))
      )
      and not public.is_blocked_between(
        new.user_id,
        case when f.user_id = new.user_id then f.friend_id else f.user_id end
      )
    on conflict (story_id, recipient_id) where type = 'story_new' do nothing;

  elsif v_privacy = 'only_share_with' then
    insert into public.activities (recipient_id, actor_id, type, story_id, message)
    select
      uid,
      new.user_id,
      'story_new',
      new.id,
      'acaba de subir una historia nueva'
    from unnest(coalesce(new.included_user_ids, '{}')) as uid
    where uid <> new.user_id
      and not public.is_blocked_between(new.user_id, uid)
    on conflict (story_id, recipient_id) where type = 'story_new' do nothing;
  end if;

  return new;
exception when others then
  raise warning 'No se pudo crear el aviso de historia %, pero la historia sí fue publicada: %', new.id, sqlerrm;
  return new;
end;
$$;

drop trigger if exists stories_activity_after_insert on public.stories;
create trigger stories_activity_after_insert
after insert on public.stories
for each row execute function public.create_activities_from_story();

notify pgrst, 'reload schema';
