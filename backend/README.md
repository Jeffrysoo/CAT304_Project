# HarvestGuard Plant Disease AI Backend

FastAPI inference service for the MobileNetV2 plant disease model (`harvestguard_mobilenetv2_v83.keras`, v8.3 trained across `38` classes and `14` crops) and the DINOv2 freshness model (`wilting_dinov2.keras`, `Fresh` or `Wilting`).

> **Tip:** From the project root (`CAT304_Project`), you can run `npm start` to automatically set up `backend/.venv`, start both the frontend and backend together, and stop everything with `Ctrl+C`.

## Manual Setup & Run

From `CAT304_Project/backend`:

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 8000
```

Once running at `http://127.0.0.1:8000`, open HarvestGuard (`npm run dev` at `http://127.0.0.1:5173`) and go to **Plant Health → Disease Monitoring** — it will automatically connect to the AI API (and fall back to offline mode if this server is not running).

## ESP32 Hardware Gateway

The FastAPI server also exposes hardware telemetry and command endpoints for Live Mode (when **Demo Mode** is turned off in **Settings**):

- `POST /telemetry` — Receives ESP32 sensor readings, actuator states, and heartbeats.
- `GET /telemetry` — Returns live readings and computes `online` / `offline` status (30s heartbeat timeout).
- `POST /commands` / `GET /commands` — Queues and delivers water pump commands.
- `POST /camera/heartbeat` — Marks `ESP32-CAM` as online.

To test Live Mode without a physical ESP32, run `npm start` in one terminal and in another run:

```powershell
node scripts/mock-esp32.mjs
```

### DHT11 and soil moisture payload

The controller can send soil moisture (%), temperature (°C), and relative humidity (%) in the same five-second request:

```json
{"device_id":"controller","sensors":{"moisture":50,"temperature":28.0,"humidity":76.0}}
```

When the DHT11 read fails, send the usual `moisture` value and omit `temperature` and `humidity`, or send `null` for the unavailable fields. FastAPI clears previous DHT11 readings for a controller packet containing moisture and marks those fields as unavailable in the next live sample. A heartbeat without any sensor values leaves readings subject to the normal timeout. The dashboard expires each live reading using the backend heartbeat timeout (30 seconds by default).

To verify with your ESP32, open **Live Mode → Environment** and check the **Soil Moisture**, **Temperature**, and **Air Humidity** cards against the Arduino serial output. Check both climate graphs in **History**. Simulate a DHT11 failure by sending a moisture-only packet from the controller and confirm that soil continues updating and the unavailable DHT11 values leave gaps in the charts. Restore the full payload and confirm both readings return. The backend regression tests can also exercise these cases locally:

```powershell
.\backend\.venv\Scripts\python.exe -B -m unittest discover -s backend -v
```

### Live camera stream

Set `ESP32_CAM_STREAM_URL` in `backend/.env.local` to the camera's MJPEG URL (typically `http://<camera-ip>:81/stream`). Restart FastAPI, then select **Start Live Stream** in **Plant Health**.

To delete a shared capture, use **Delete Image** in Plant Health on the gateway PC. The backend uses the existing `SUPABASE_URL` and `SUPABASE_SECRET_KEY` settings to remove the image file and gallery entry. Other dashboards using the same Supabase project receive the change through Realtime when the `images` table is in the `supabase_realtime` publication. Reloading a dashboard also checks its cached images for deletions.

## Save sensor history to Supabase

The ESP32 can keep posting readings every five seconds. FastAPI serves those readings immediately and saves a snapshot of fresh readings to the existing `sensor_readings` table every 60 seconds by default. The History and Environment charts load saved history from Supabase when the web app opens, and Live Mode continues to plot readings from FastAPI as they arrive.

The existing nullable `temperature` and `humidity` columns store DHT11 readings. Missing, invalid, or expired climate readings are stored as `NULL` when the snapshot contains another fresh sensor value. The DHT11 requires no additional schema migration once the sensor history index is installed.

1. In the Supabase SQL Editor, run [the sensor history index migration](migrations/001_sensor_reading_slots.sql). It adds a nullable `history_slot` column and a unique index on `(farm_id, history_slot)`. Existing rows keep their original timestamps and a null slot. New FastAPI snapshots include a stable slot so retries do not duplicate them. If you previously ran the migration that indexed `recorded_at`, rerun this revised script before restarting FastAPI with the updated code.
2. Copy `backend/.env.example` to `backend/.env.local`. Set `SUPABASE_URL` and `SUPABASE_SECRET_KEY` from your Supabase project. Keep the secret in this Git-ignored backend file or in the server's environment. The repository-root `.env.local` uses the separate publishable key for frontend reads.
3. Set `SENSOR_HISTORY_INTERVAL_SEC` to a positive whole number of seconds to change the save interval. From the project root, run a single FastAPI process for the ESP32 and dashboard to share:

   ```powershell
   .\backend\.venv\Scripts\python.exe -m uvicorn app:app --app-dir backend --host 0.0.0.0 --port 8000 --env-file backend/.env.local
   ```

   `npm start` also loads `backend/.env.local`. It binds FastAPI to loopback for local development. For a physical ESP32, run `npm run start:lan` instead: it starts the frontend and binds FastAPI to `0.0.0.0` so the ESP32 can reach it. If you use the manual command above, start the frontend separately with `npm.cmd run dev`.

If Supabase is unavailable, FastAPI continues serving live telemetry and retries queued snapshots on the next save interval. The queue keeps up to 1,440 snapshots in memory and is cleared on process restart. A save slot without any new, fresh sensor values is skipped.

### Verify saving with the dashboard closed

1. Start FastAPI with the backend settings and verify the log says `Supabase sensor history enabled`. Leave the ESP32 posting to `/telemetry`.
2. Close every HarvestGuard tab. Keep FastAPI and the ESP32 running for a little over two save intervals.
3. In Supabase Table Editor, open `sensor_readings`, filter `farm_id` to `default`, and sort `recorded_at` newest first. Confirm that timestamps advanced while the dashboard was closed, with one row per save interval while the sensor was reporting. Check that the new rows contain `moisture`, `temperature`, and `humidity` for successful DHT11 reads.
4. Reopen HarvestGuard and check History.

## Remote Live Mode

FastAPI publishes changed readings to `sensor_latest` every five seconds and keeps the existing `sensor_readings` history schedule. The latest table has one row per farm and sensor device. The climate row holds both DHT11 fields with their own measurement timestamps. HarvestGuard loads the current rows, subscribes to changes, and reloads them after a Realtime reconnect. Cards show the last measurement time and mark those cloud readings outdated after 30 seconds. For sensors without a latest row, the dashboard can display the newest permitted history sample for up to 90 seconds. Both background writers run while the browser is closed and retry independently after Supabase failures.

1. Apply [001_sensor_reading_slots.sql](migrations/001_sensor_reading_slots.sql), then [002_remote_sensor_readings.sql](migrations/002_remote_sensor_readings.sql), then [003_public_sensor_reads.sql](migrations/003_public_sensor_reads.sql) in Supabase SQL Editor. Together they create `sensor_latest`, enable Realtime on both sensor tables, and let any dashboard read sensor data with the publishable key, without signing in. Only the backend secret key can write sensor data. Legacy `device_status` continues to carry connection status, with raw sensor fields removed.
2. No accounts are needed. Anyone with the project URL and publishable key can read the sensor readings, so do not use this setup for data that must stay private.
3. On the PC receiving ESP32 messages, set the backend Supabase secret and restart FastAPI with `--env-file backend/.env.local` as shown above. Keep the backend and ESP32 running.
4. Each teammate needs the project URL and publishable key in their frontend `.env.local`. They can run `npm.cmd run dev` on their own network, switch to **Live Mode**, and open **Environment**.
5. Test with two browsers on separate networks. Change the probe reading and check that both cards update within roughly one publish cycle after FastAPI receives it. Disconnect the ESP32 and check that the values from `sensor_latest` expire after 30 seconds and the last-reading timestamp remains visible. Reconnect it, close both dashboards, then confirm that `sensor_latest.recorded_at` and `sensor_readings.recorded_at` advance in Supabase.
