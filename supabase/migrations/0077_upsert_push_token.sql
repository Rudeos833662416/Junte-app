begin;

-- 1) RPC única de registro. Los dos últimos parámetros son opcionales.
create or replace function public.upsert_push_token(
  p_installation_id text,
  p_expo_push_token text,
  p_fcm_token text default null,
  p_platform text default 'android'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_installation text := nullif(btrim(p_installation_id), '');
  v_token text := nullif(btrim(p_expo_push_token), '');
  v_fcm text := nullif(btrim(p_fcm_token), '');
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if v_installation is null or v_token is null then
    raise exception 'invalid_push_token_payload' using errcode = '22023';
  end if;
  if p_platform is null or p_platform not in ('android', 'ios') then
    raise exception 'invalid_platform' using errcode = '22023';
  end if;

  -- Evita carreras entre registros simultáneos.
  perform pg_advisory_xact_lock(hashtextextended('push_tokens_registration', 0));

  -- Mismo token en otra instalación (p. ej. app reinstalada).
  delete from public.push_tokens t
  where t.installation_id <> v_installation
    and (t.expo_push_token = v_token or t.fcm_token = v_fcm);

  insert into public.push_tokens as t
    (user_id, installation_id, expo_push_token, fcm_token, platform, updated_at)
  values
    (v_uid, v_installation, v_token, v_fcm, p_platform, now())
  on conflict (installation_id) do update
  set user_id = excluded.user_id,
      expo_push_token = excluded.expo_push_token,
      fcm_token = excluded.fcm_token,
      platform = excluded.platform,
      updated_at = now();
end;
$$;

revoke all on function public.upsert_push_token(text, text, text, text) from public, anon;
grant execute on function public.upsert_push_token(text, text, text, text) to authenticated;

-- 2) Protege a las versiones ya instaladas, que siguen usando .upsert():
--    libera el dispositivo si la fila pertenece a otra cuenta.
create or replace function public.release_push_device_from_other_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.push_tokens t
  where t.user_id <> new.user_id
    and (t.installation_id = new.installation_id
      or t.expo_push_token = new.expo_push_token
      or t.fcm_token = new.fcm_token);
  return new;
end;
$$;

revoke all on function public.release_push_device_from_other_user() from public, anon, authenticated;

drop trigger if exists push_tokens_release_device on public.push_tokens;
create trigger push_tokens_release_device
before insert on public.push_tokens
for each row execute function public.release_push_device_from_other_user();

commit;
