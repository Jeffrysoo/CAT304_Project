-- Keeps the existing columns and rows, and gives retries a stable conflict key.
create unique index if not exists sensor_readings_farm_recorded_at_key
    on public.sensor_readings (farm_id, recorded_at);
