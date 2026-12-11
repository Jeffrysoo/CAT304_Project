# HarvestGuard

Grow smarter, naturally.

HarvestGuard is a responsive smart farm monitoring and automation prototype for a university group innovation project. The browser opens with simulated conditions and sample images. The FastAPI backend adds trained freshness and disease analysis for uploaded plant photos.

## Run locally

Use Node.js 22.12 or later and npm. From this directory:

```sh
npm ci
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). PowerShell users whose execution policy blocks the npm script can use `npm.cmd` in place of `npm`.

For photo analysis, start the [FastAPI backend](backend/README.md) in a second terminal. Open **Plant Health → Freshness monitoring**, choose a plant photo and select **Check freshness**. MobileNetV2 returns **Fresh**, **Not so fresh** or **Wilting** with model confidence. Farm History records the result.

```sh
npm run typecheck
npm run lint
npm test
npm run build
npm run preview
```

Vite produces a static application in `dist/`. Serve that directory over HTTP. The app uses hash-based routes so static hosting can serve each route from the same entry point. The app has a separable shell and locally bundled assets suitable for later PWA work.

## Demonstration

- **Overview** shows the current crop, six sensors, camera snapshot, quick controls, weather, alerts, activity, and sustainability estimates.
- **Environment** offers per-sensor charts, range statistics, configurable targets, and a simulator for manual, invalid, missing, or stale readings.
- **Plant Health** has a demo camera, snapshot gallery and capture interval, plus trained freshness and disease analysis for uploaded photos.
- **Automation** includes irrigation, fertilizer schedules, manual confirmation, automatic timeout, cooldown, emergency stop, and disconnected-device feedback.
- **Weather** provides hourly and seven-day sample forecasts. Use the forecast simulator to test missing and outdated forecast fallback.
- **History** provides sensor, freshness, and use charts, paginated records, date and measurement filters, and CSV export. Raw sensor values in the records table and CSV use their base units.
- **Alerts, Devices, and Settings** cover warning acknowledgement, unread notifications, device connection simulation, farm preferences, intervals, and confirmed resets.

The easiest way to demonstrate a warning is to choose **Dry soil** under **Demo controls** on Overview. After restoring normal conditions, apply **Rain expected** then **Dry soil** to see an automation hold. **Low water reservoir** and **ESP32 disconnected** exercise other safety rules. Apply **Possible plant disease** to generate a diagnostic alert.

Settings and recent demo history persist in local storage for the browser origin. Keep one demo tab active because each open tab runs its own simulator. Pausing Demo Mode stops simulated equipment. Periodic sampling, capture, and schedules run while the application is open. The timezone is Asia/Kuala_Lumpur, with Penang, Celsius, and metric display as defaults. Default crop metadata and thresholds are configurable demonstration values.

## What the demo simulates

| Capability | Demo implementation | Future integration |
| --- | --- | --- |
| Soil, climate, light, pH, reservoir | Seeded history, timed updates, manual readings, per-device connectivity | Read and calibrate real sensors on the ESP32 |
| Camera | Bundled botanical images, snapshot timestamps and gallery | ESP32-CAM snapshots, optional stream, image storage |
| Freshness and disease | Demo scores for simulated conditions and trained model predictions for uploads when FastAPI is running | Run the models on captured ESP32-CAM images |
| Weather | Location-aware sample forecasts and configurable staleness | Weather API with real observations and forecasts |
| Irrigation and fertilizer | Browser simulation with shared safety validation and estimated water and dosage | ESP32 firmware, verified actuator feedback, calibrated flow and dosage |
| Notifications and records | Shared in-memory state persisted in local storage | Backend persistence, multi-user rules and notification delivery |

Plant photo results feed the history and diagnostic alerts. The bundled hero and camera images were generated for the demo. Resource totals illustrate SDG 2 and SDG 12 and represent estimates from the simulation. See [hardware and AI integration](docs/INTEGRATION.md) for the architecture and interfaces.

