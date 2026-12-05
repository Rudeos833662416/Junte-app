-- 0074: outbox confiable + auth en dispatch + retención
create or replace function public.notify_activity_auth_headers()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  secret text;
begin
  begin
    select ds.decrypted_secret into secret
      from vault.decrypted_secrets ds
     where ds.name in ('service_role_key', 'NOTIFY_ACTIVITY_SECRET', 'supabase_service_role_key')
     order by case ds.name
       when 'NOTIFY_ACTIVITY_SECRET' then 0
       when 'service_role_key' then 1
       else 2
     end
     limit 1;
  exception when others then
    secret := null;
  end;

  if secret is null or length(secret) < 20 then
    return jsonb_build_object('Content-Type', 'application/json');
  end if;

  return jsonb_build_object(
    'Content-Type', 'application/json',
    'Authorization', 'Bearer ' || secret
  );
end;
$$;

revoke all on function public.notify_activity_auth_headers() from public;
grant execute on function public.notify_activity_auth_headers() to service_role, postgres;

create or replace function public.enqueue_activity_push()
returns trigger
language plpgsql
security definer
set search_path = public, net
as $$
declare
  outbox_id uuid;
begin
  insert into public.notification_outbox (activity_id, payload)
  values (new.id, to_jsonb(new))
  on conflict (activity_id) do nothing
  returning id into outbox_id;

  if outbox_id is not null then
    begin
      perform net.http_post(
        url := 'https://cymhbwgxmezrwofkbdqz.supabase.co/functions/v1/notify-activity',
        headers := public.notify_activity_auth_headers(),
        body := jsonb_build_object('record', to_jsonb(new), 'outbox_id', outbox_id),
        timeout_milliseconds := 5000
      );
    exception when others then
      raise warning 'Immediate notification dispatch unavailable for activity %: %', new.id, sqlerrm;
    end;
  end if;

  return new;
end;
$$;

revoke all on function public.enqueue_activity_push() from public;
grant execute on function public.enqueue_activity_push() to service_role, postgres;

create or replace function public.dispatch_notification_outbox()
returns integer
language plpgsql
security definer
set search_path = public, net
as $$
declare
  v_worker_id text := 'outbox-' || gen_random_uuid()::text;
  v_dispatched integer := 0;
  item record;
begin
  for item in
    with candidates as (
      select id
      from public.notification_outbox
      where attempts < 8
        and (
          (status = 'queued' and next_attempt_at <= now())
          or (status = 'processing' and locked_at < now() - interval '2 minutes')
        )
      order by created_at
      limit 25
      for update skip locked
    )
    update public.notification_outbox o
       set status = 'processing',
           attempts = o.attempts + 1,
           locked_at = now(),
           locked_by = v_worker_id,
           last_error = null
      from candidates
     where o.id = candidates.id
    returning o.*
  loop
    begin
      perform net.http_post(
        url := 'https://cymhbwgxmezrwofkbdqz.supabase.co/functions/v1/notify-activity',
        headers := public.notify_activity_auth_headers(),
        body := jsonb_build_object(
          'record', item.payload,
          'outbox_id', item.id
        ),
        timeout_milliseconds := 10000
      );
      v_dispatched := v_dispatched + 1;
    exception when others then
      update public.notification_outbox
         set status = case when item.attempts >= 8 then 'failed' else 'queued' end,
             next_attempt_at = now() + make_interval(secs => least(900, 5 * power(2, greatest(item.attempts - 1, 0)))::integer),
             locked_at = null,
             locked_by = null,
             last_error = left(sqlerrm, 1000)
       where id = item.id
         and locked_by = v_worker_id;
    end;
  end loop;

  return v_dispatched;
end;
$$;

revoke all on function public.dispatch_notification_outbox() from public;
grant execute on function public.dispatch_notification_outbox() to service_role, postgres;

create or replace function public.purge_notification_tables(p_days integer default 14)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  outbox_deleted integer := 0;
  deliveries_deleted integer := 0;
begin
  delete from public.notification_outbox
   where status in ('dispatched', 'failed')
     and created_at < now() - make_interval(days => greatest(p_days, 1));
  get diagnostics outbox_deleted = row_count;

  delete from public.activity_push_deliveries
   where created_at < now() - make_interval(days => greatest(p_days, 1));
  get diagnostics deliveries_deleted = row_count;

  return jsonb_build_object(
    'outbox_deleted', outbox_deleted,
    'deliveries_deleted', deliveries_deleted
  );
end;
$$;

revoke all on function public.purge_notification_tables(integer) from public;
grant execute on function public.purge_notification_tables(integer) to service_role, postgres;

do $$
declare
  existing_job_id bigint;
begin
  select jobid into existing_job_id
    from cron.job
   where jobname = 'purge-notification-tables'
   limit 1;
  if existing_job_id is not null then
    perform cron.unschedule(existing_job_id);
  end if;
  perform cron.schedule(
    'purge-notification-tables',
    '17 4 * * *',
    'select public.purge_notification_tables(14);'
  );
exception when others then
  raise warning 'Could not schedule purge-notification-tables: %', sqlerrm;
end;
$$;

notify pgrst, 'reload schema';
