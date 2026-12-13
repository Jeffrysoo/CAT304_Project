begin;

-- Existing rows keep a null slot, including rows with the same recorded_at.
alter table public.sensor_readings
    add column if not exists history_slot timestamptz;

create unique index if not exists sensor_readings_farm_history_slot_key
    on public.sensor_readings (farm_id, history_slot);

-- Replace the earlier recorded_at index if it was installed successfully.
drop index if exists public.sensor_readings_farm_recorded_at_key;

notify pgrst, 'reload schema';

commit;
