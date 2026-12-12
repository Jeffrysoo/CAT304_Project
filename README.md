# HarvestGuard

Grow smarter, naturally.

HarvestGuard is a responsive smart farm monitoring and automation web application for a university group innovation project. It combines simulated farm sensors, weather, irrigation, and freshness monitoring with a live **FastAPI + MobileNetV2** plant disease inference backend (`38` PlantVillage classes across `14` crops), and automatically falls back to local analysis if the AI backend is offline.

## Prerequisites

- **Node.js** 22.12 or later and **npm**
- **Python 3** (for the Disease AI backend)

## Install, Run, and Stop

From this directory (`CAT304_Project`):

1. **Install frontend dependencies** (first time only):

   ```sh
   npm ci
   ```

   *(PowerShell users whose execution policy blocks `npm` can use `npm.cmd` in place of `npm`.)*

2. **Start everything** (Frontend + FastAPI backend + MobileNetV2 model):

   ```sh
   npm start
   ```

   On first run, `npm start` automatically creates `backend/.venv` and installs `backend/requirements.txt`. Once ready:
   - **Web app**: [http://127.0.0.1:5173](http://127.0.0.1:5173)
   - **Disease AI API**: [http://127.0.0.1:8000](http://127.0.0.1:8000) (docs at `/docs`, health at `/health`)

3. **Stop everything**:

   Press **`Ctrl+C`** once in the terminal running `npm start` to cleanly stop both the frontend and backend processes.

### Other Commands

- **Frontend only** (runs with offline fallback for disease analysis):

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

- **Custom AI API URL**: Set `VITE_DISEASE_API_URL` if the backend runs on a different host/port (defaults to `http://127.0.0.1:8000`).

Vite produces a static application in `dist/`. Serve that directory over HTTP. The app uses hash-based routes so static hosting can serve each route from the same entry point.

## Features & Demonstration

- **Overview** shows farm status, six sensors, latest camera snapshot, quick controls, local weather, recent alerts, activity timeline, and sustainability estimates.
- **Environment** offers per-sensor charts, range statistics, configurable target thresholds, and a **Sensor Simulator** for manual, invalid, missing, or stale readings.
- **Plant Health** includes:
  - **Camera Monitoring**: manual capture, periodic automatic capture, capture interval settings, and snapshot gallery. Every new capture (manual or automated) automatically runs the Disease AI model.
  - **Freshness Monitoring**: latest classification, confidence trend chart, and previous results (up to 5 shown).
  - **Disease Monitoring**: live MobileNetV2 predictions (with offline fallback), confidence trend chart, and previous results (up to 5 shown).
  - **Image Upload**: drag-and-drop, file picker (JPEG/PNG/WebP up to 8 MB), `Ctrl+V` clipboard paste with preview confirmation, and snapshot check.
- **Automation** includes irrigation and fertilization rules, manual confirmation, automatic timeout, cooldown, emergency stop, and disconnected-device safety checks.
- **Weather** provides hourly and seven-day forecasts plus a **Forecast Simulator** to test rain holds and missing/outdated forecast fallbacks.
- **History** provides sensor, freshness, and resource-use charts, paginated records, date and measurement filters, and CSV export.
- **Alerts, Devices, and Settings** cover warning acknowledgement, unread notifications, **Device Connection Simulator**, farm preferences, intervals, **Demo Mode** controls, and confirmed resets.

The easiest way to demonstrate a warning is to choose **Dry soil** under **Demo controls** on Overview. After restoring normal conditions, apply **Rain expected** then **Dry soil** to see an automation hold. **Low water reservoir** and **ESP32 disconnected** exercise other safety rules. Apply **Possible plant disease** to generate a diagnostic alert.

Settings and recent history persist in `localStorage` for the browser origin. Keep one tab active because each open tab runs its own simulation loop. Pausing **Demo Mode** stops simulated equipment. The timezone is `Asia/Kuala_Lumpur`, with Penang, Celsius, and metric display as defaults.

## Current Implementation vs Future Integration

| Capability | Current implementation | Future integration |
| --- | --- | --- |
| Soil, climate, light, pH, reservoir | Seeded history, timed updates, manual readings, per-device connectivity | Read and calibrate real sensors on the ESP32 |
| Camera | Bundled botanical images, manual & periodic capture, snapshot gallery | ESP32-CAM live snapshots, optional stream, image storage |
| Disease detection | Trained MobileNetV2 (`38` PlantVillage classes) served by local FastAPI backend, with offline fallback | Cloud/edge deployment and crop-specific fine-tuned models |
| Freshness monitoring | Deterministic labels and scores for sample conditions | Trained freshness model served by an inference API |
| Weather | Live Open-Meteo forecasts for Malaysian cities, with offline fallback and Forecast Simulator | Additional hyper-local weather stations |
| Irrigation and fertilizer | Browser simulation with shared safety validation and estimated water and dosage | ESP32 firmware, verified actuator feedback, calibrated flow and dosage |
| Notifications and records | Shared in-memory state persisted in `localStorage` | Backend persistence, multi-user rules, and notification delivery |

See [hardware and AI integration](docs/INTEGRATION.md) for architecture details and interfaces.
