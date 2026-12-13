begin;

-- Let any HarvestGuard dashboard read sensor data with the publishable key, no sign-in.
-- Writes stay limited to service_role (the FastAPI backend secret key).
grant select on public.sensor_latest, public.sensor_readings to anon, authenticated;

drop policy if exists harvestguard_sensor_farm on public.sensor_latest;
drop policy if exists harvestguard_sensor_select on public.sensor_latest;
create policy harvestguard_sensor_select on public.sensor_latest
    for select to anon, authenticated using (true);

drop policy if exists harvestguard_sensor_farm on public.sensor_readings;
drop policy if exists harvestguard_sensor_select on public.sensor_readings;
create policy harvestguard_sensor_select on public.sensor_readings
    for select to anon, authenticated using (true);

commit;
