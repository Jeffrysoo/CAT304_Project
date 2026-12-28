# HarvestGuard

Grow smarter, naturally.

HarvestGuard is a responsive smart farm monitoring and automation web application. It has an optional IoT hardware and a **Supabase** cloud sync to support both **Live Mode** (real ESP32 sensors, actuators, and ESP32-CAM hardware) and **Demo Mode** (full farm simulation).

HarvestGuard uses **MobileNetV2** for plant disease detection (`38` PlantVillage classes across `14` crops) and **DINOv2** for plant freshness classification (`Fresh`, `Wilting`). When FastAPI is unconfigured or unreachable, supported browsers can run the models locally with ONNX Runtime.

The backend contains two trained **MobileNetV2** AI models, **Plant Disease Detection** (`38` PlantVillage classes across `14` crops) and **Plant Freshness Classification** (`Fresh`, `Not so fresh`, `Wilting`). Image uploads require the V8.3 backend.

## Live Mode and Demo Mode uploads

On Plant Health, both **Analyze Image** and **Analyze as Live Data** use the same routing in both modes. V8.3 runs once on the configured HarvestGuard server. At 80% confidence or above, the normal crop and freshness workflow runs. Below 80%, a local browser classifier compares the photo with two ornamental groups. A logistic margin at or below −2 selects Pothos and at or above +2 selects Philodendron. Disease Monitoring shows the two-plant result and its plant-match percentage. The percentage is the winning logistic regression output among two possible groups. It is uncalibrated and does not measure plant health. The **Healthy (simulated)** label is a fixed presentation condition. A weak comparison shows the original suggestion as uncertain without its score. These previews are excluded from history, trends, alerts and live saves.

The thresholds are experimental. Other plants can match and V8.3 can confidently choose an incorrect crop. If the backend fails, the app asks you to check it. Only accepted crop results can be saved as live data, using **Analyze as Live Data**. Both upload buttons keep ornamental and uncertain results out of saved records. Camera workflows bypass this classifier.

## Prerequisites

- **Node.js** 22.12 or later and **npm**
- **Python 3**
- **Optional**: A **Supabase** (for cloud persistence, image storage, and multi-instance real-time sync)
- **Optional**: **ESP32** main controller, **ESP32-CAM**, and other sensor hardwares

## Install, Run, and Stop

From this directory (`CAT304_Project`):

1. **Install frontend dependencies** (first time only):

   ```sh
   npm ci
   ```

   *(PowerShell users whose execution policy blocks `npm` can use `npm.cmd` in place of `npm`.)*

2. **Start everything** (Frontend + backend + AI models):

   ```sh
   npm start
   ```

   On first run, `npm start` automatically creates `backend/.venv` and installs `backend/requirements.txt`. Once ready:
   - **Web app**: [http://127.0.0.1:5173](http://127.0.0.1:5173)
   - **FastAPI Backend**: [http://127.0.0.1:8000](http://127.0.0.1:8000) (API docs at `/docs`, disease health at `/health`, freshness health at `/freshness/health`)

3. **Stop everything**:

   Press **`Ctrl+C`** once in the terminal running `npm start` to cleanly stop both the frontend and backend processes.

### Other Commands

- **Frontend only** (runs with offline fallback for AI analysis):

  ```sh
  npm run dev
  ```

- **Checks & production build**:

  ```sh
  npm run typecheck
  npm run lint
  npm test
  npm run build
  npm run preview
  ```

- **Backend tests**:

  ```sh
  python -m unittest discover -s backend -p "test_*.py"
  ```

Vite produces a static application in `dist/`. Serve that directory over HTTP. The app uses hash-based routes so static hosting can serve each route from the same entry point.

## Configuration & Environment Variables

Both `.env.local` and `backend/.env.local` are gitignored so secret keys stay out of version control.

### Frontend (`.env.local`, see [`.env.example`](.env.example))

- `VITE_DISEASE_API_URL` *(optional)* — Full FastAPI backend URL. Local development uses Vite's API proxy. Production uses browser inference when no API is configured.
- `VITE_FRESHNESS_API_URL` *(optional)* — Production URL for a separate Keras freshness service. Takes priority over the full API for freshness predictions only.
- `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` *(optional)* — Enables Supabase cloud persistence, image storage, and real-time sync across multiple web instances.

### Backend (`backend/.env.local`, see [`backend/.env.example`](backend/.env.example))

- `SUPABASE_URL` and `SUPABASE_SECRET_KEY` *(optional)* — Enables server-side logging of live ESP32 sensor readings to Supabase (`sensor_readings` and `sensor_latest`) at the configured Reading Interval.
- `SENSOR_HISTORY_INTERVAL_SEC` *(optional, default `60`)* — Fallback server-side sensor logging interval in seconds (overridden by the farm's synced Reading Interval).
- Additional optional overrides: `ESP32_CAM_URL`, `HEARTBEAT_TIMEOUT_SEC` (default `30`), `CONF_THRESHOLD` (default `0.70`), and `MAX_UPLOAD_MB` (default `15`).

### Using backend freshness predictions on Vercel

The static build includes the ONNX model. It uses the same 160 × 160 center crop and bilinear filtering as the Python backend. Decoder and model runtime differences can still affect confidence. The Plant Health result identifies which engine ran.

To use the Python model directly for a hosted site, deploy the standalone service on a Python host with HTTPS. It serves only freshness predictions and health checks. Keep the ESP32 control API private.

1. From `backend/`, install `requirements.txt` and include `model/wilting_dinov2.keras`. Set `FRESHNESS_WEB_ORIGIN` to the exact frontend origin, for example `https://your-site.vercel.app`.
2. Run `python -m uvicorn freshness_api:app --host 0.0.0.0 --port 8000` using the port assigned by the host. Check that `/freshness/health` reports `ok`. Configure upload limits and rate limits at the host. CORS alone does not restrict direct API access.
3. Set `VITE_FRESHNESS_API_URL` in the Vercel production environment to the HTTPS service base URL without `/freshness/predict`. Redeploy the frontend. Photos go to this service for freshness inference. A network failure can trigger browser inference on supported devices.
4. Upload a photo and check for **Backend (Keras)** or **Browser (ONNX)** in the result.

## Features & Pages

- **Overview**: Displays system status (`System online` / `System offline`), **5 sensors** (Soil Moisture, Temperature, Air Humidity, Light Intensity, Water Reservoir), selectable Environmental Trends chart, latest camera snapshot, Quick Actions (`Capture and Analyze`, `Analyze Latest Image` when a snapshot is available, actuator controls, and Emergency Stop), local weather, recent alerts, activity timeline, sustainability estimates, and categorized **Demo Controls** (in Demo Mode: *System & Safety*, *Environment & Sensors*, *Plant Health*, *Weather*, and *Devices & Faults*).
- **Environment**: Per-sensor charts, range statistics, configurable target thresholds, and a **Sensor Simulator** (Demo Mode) for manual, automatic, invalid, missing, or stale readings.
- **Plant Health**:
  - **Camera Monitoring**: `Capture and Analyze` (uses real ESP32-CAM in Live Mode, falls back to demo camera in Demo Mode), periodic automatic capture, snapshot gallery, and `Analyze Selected Image`. Every captured and uploaded image runs **both** Freshness AI and Disease AI.
  - **Freshness Monitoring & Disease Monitoring**: DINOv2 freshness and MobileNetV2 disease predictions, confidence trend charts, previous results, and Live Mode filtering (only real/live results are shown in Live Mode).
  - **Image Upload**: Drag-and-drop, file picker (JPEG/PNG/WebP), and `Ctrl+V` clipboard paste with preview confirmation. Uploaded images default to simulated/demo data, with a button to add them as real/live data.
- **Automation**: Automatic irrigation rules, weather-aware rain postponement (syncing up to 7-day forecast configuration to the ESP32 for edge decision-making), manual controls with confirmation, automatic timeout, cooldown, real-hardware Emergency Stop, and automatic button disabling when actuators or the controller are offline.
- **Weather**: Live Open-Meteo hourly and 7-day forecasts (with location search and Malaysian city presets) plus a **Forecast Simulator** (`Normal Forecast`, `Sunny`, `Rain Expected`, `Forecast Unavailable`, `Outdated Forecast`).
- **History**: Sensor, freshness, and resource-use charts, paginated records, date and measurement filters, and CSV export.
- **Alerts**: Read/unread tracking, acknowledgement, an **Unacknowledged only** filter (hiding alerts that do not require acknowledgement), and live device-offline and sensor-fault alerts generated on status transitions by the gateway-connected instance.
- **Devices**: Live or simulated connection status for **7 devices** (*ESP32 main controller*, *ESP32-CAM*, *Soil moisture sensor*, *Temperature and humidity*, *Light intensity sensor*, *Water reservoir sensor*, *Water pump*) and a **Device Connection Simulator** in Demo Mode.
- **Settings**: Farm preferences (`Asia/Kuala_Lumpur`, Penang, Celsius/metric defaults), Reading Interval and capture intervals, notification toggles, **Live Mode / Demo Mode** switch, and confirmed full demo data resets.

### Demonstration Tips (Demo Mode)

Under **Demo Controls** on **Overview**, choose **Dry Soil** to trigger a low-moisture warning and automatic irrigation. After restoring **Normal Growing Conditions**, apply **Rain Expected** then **Dry Soil** to observe rain-hold postponement. **Low Water Reservoir**, **ESP32 Offline**, **Plant Wilting**, and **Possible Plant Disease** exercise safety cutoffs, offline alerts, and diagnostic workflows.

## Cloud Sync & Multi-Instance Support

When Supabase is configured, settings (`settings`), live and historical sensor readings (`sensor_latest`, `sensor_readings`), device connectivity (`device_status`), alerts (`alerts`), plant analyses (`plant_analyses`), snapshots (`images` + Supabase Storage), activity logs (`activity_records`), and remote actuator/emergency commands (`actuator_commands`) sync across multiple web instances in real time.

- **Live Mode** displays only real/live data and live hardware state (locally via the FastAPI gateway or remotely via Supabase).
- **Demo Mode** displays both live and simulated data.
- Without Supabase, settings and recent state persist locally in `localStorage`.

## Current Implementation vs Future Integration

| Capability | Current implementation | Future integration |
| --- | --- | --- |
| Soil, climate, light, reservoir sensors | Real ESP32 telemetry via FastAPI + Supabase logging at Reading Interval, plus Demo Mode simulator (5 sensors) | Additional soil nutrients (NPK/pH) and multi-zone probes |
| Camera | Real ESP32-CAM live capture & heartbeat via FastAPI + Supabase Storage, plus Demo Mode bundled snapshots | Live video streaming and multi-angle cameras |
| Disease detection | Trained MobileNetV2 (`38` PlantVillage classes) served by FastAPI (`/predict`), with Demo Mode offline fallback | Cloud/edge deployment and crop-specific fine-tuned models |
| Freshness monitoring | DINOv2 (`Fresh`, `Wilting`) served by FastAPI (`/freshness/predict`) with a matching browser fallback (`public/models/freshness.onnx`), runs on captures and accepted V8.3 crop uploads | Multi-crop freshness grading and ripeness stages |
| Weather | Live Open-Meteo hourly & 7-day forecasts with location search, 7-day rain-hold config synced to ESP32, offline fallback & simulator | Hyper-local on-farm weather station integration |
| Irrigation | Real ESP32 actuator commands, Emergency Stop, remote command queue via Supabase, weather-aware edge config, plus Demo Mode simulation | Calibrated flow-meter feedback sensor |
| Persistence & multi-instance sync | Supabase PostgreSQL, Storage, and Realtime multi-instance sync, with `localStorage` fallback | Multi-user authentication, role-based access, and external push/email/SMS alerts |

## Further Documentation

- [Hardware and AI Integration Guide](docs/INTEGRATION.md)
- [Backend API & Telemetry Setup](backend/README.md)
