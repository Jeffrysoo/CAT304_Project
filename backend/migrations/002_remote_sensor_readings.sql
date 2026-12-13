begin;

create table if not exists public.sensor_latest (
    farm_id text not null,
    device_id text not null,
    recorded_at timestamptz not null,
    readings jsonb not null check (jsonb_typeof(readings) = 'object'),
    primary key (farm_id, device_id)
);

-- A delayed retry must not replace a newer device snapshot.
create or replace function public.keep_newest_sensor_latest()
returns trigger language plpgsql set search_path = '' as $$
begin
    if new.recorded_at < old.recorded_at then
        return null;
    end if;
    return new;
end;
$$;
revoke all on function public.keep_newest_sensor_latest() from public, anon, authenticated;
drop trigger if exists keep_newest_sensor_latest on public.sensor_latest;
create trigger keep_newest_sensor_latest before update on public.sensor_latest
    for each row execute function public.keep_newest_sensor_latest();

-- Older dashboards may still mirror a full gateway snapshot to device_status.
-- Keep its device metadata but route raw sensor values through the protected tables.
create or replace function public.remove_device_status_readings()
returns trigger language plpgsql set search_path = '' as $$
begin
    new.snapshot := new.snapshot::jsonb - 'sensors';
    return new;
end;
$$;
revoke all on function public.remove_device_status_readings() from public, anon, authenticated;
do $$
begin
    if exists (
        select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'device_status'
          and column_name = 'snapshot' and udt_name in ('json', 'jsonb')
    ) then
        drop trigger if exists remove_device_status_readings on public.device_status;
        create trigger remove_device_status_readings before insert or update on public.device_status
            for each row execute function public.remove_device_status_readings();
        update public.device_status set snapshot = snapshot::jsonb - 'sensors'
            where snapshot::jsonb ? 'sensors';
    end if;
end;
$$;

alter table public.sensor_latest enable row level security;
alter table public.sensor_readings enable row level security;
revoke all on public.sensor_latest, public.sensor_readings from public, anon, authenticated;
grant select on public.sensor_latest, public.sensor_readings to authenticated;
grant select, insert, update on public.sensor_latest to service_role;
grant select, insert on public.sensor_readings to service_role;
do $$
declare
    reading_sequence text := pg_get_serial_sequence('public.sensor_readings', 'id');
begin
    if reading_sequence is not null then
        execute format('grant usage on sequence %s to service_role', reading_sequence);
    end if;
end;
$$;

-- The restrictive policies also limit any permissive SELECT policy already installed.
drop policy if exists harvestguard_sensor_select on public.sensor_latest;
create policy harvestguard_sensor_select on public.sensor_latest
    for select to authenticated using (true);
drop policy if exists harvestguard_sensor_farm on public.sensor_latest;
create policy harvestguard_sensor_farm on public.sensor_latest
    as restrictive for select to authenticated
    using (farm_id = (select auth.jwt() -> 'app_metadata' ->> 'harvestguard_farm_id'));

drop policy if exists harvestguard_sensor_select on public.sensor_readings;
create policy harvestguard_sensor_select on public.sensor_readings
    for select to authenticated using (true);
drop policy if exists harvestguard_sensor_farm on public.sensor_readings;
create policy harvestguard_sensor_farm on public.sensor_readings
    as restrictive for select to authenticated
    using (farm_id = (select auth.jwt() -> 'app_metadata' ->> 'harvestguard_farm_id'));

do $$
declare
    sensor_table text;
begin
    foreach sensor_table in array array['sensor_latest', 'sensor_readings'] loop
        if not exists (
            select 1 from pg_catalog.pg_publication_tables
            where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = sensor_table
        ) then
            execute format('alter publication supabase_realtime add table public.%I', sensor_table);
        end if;
    end loop;
end;
$$;

commit;
