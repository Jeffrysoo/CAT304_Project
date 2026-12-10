# Integrating real hardware and inference

HarvestGuard runs a browser-local simulation. The current domain model and UI live in `src/types/farm.ts`, `src/context/`, `src/components/`, and `src/pages/`. Simulator services live in `src/services/`. The application builds a consistent farm snapshot from state and timestamps. To integrate actual devices, keep the display and command contracts and replace the demo data sources and orchestration at the provider boundary.

## ESP32 and backend

1. Set up an authenticated device gateway using FastAPI with HTTPS, or a backend MQTT client with TLS and per-device permissions. Keep MQTT credentials, broker access and API secrets on the server. Represent device identity separately from the user-editable display label.
2. Ingest telemetry containing device ID, sensor ID, timestamp, measurement unit, value and quality. Normalize units at ingestion. In `src/services/sensors.ts`, a sensor with an invalid, missing or stale reading has no usable value. Map real heartbeat and quality states to those same UI states.
3. Add a persistent repository for readings, snapshots, user settings, records, and alert lifecycle. Store timestamps in UTC. The interface formats timestamps for Malaysia time. Apply server-side retention and account ownership before supporting multiple farms or users. Maintain deduplication keys until conditions resolve.
4. Add an authenticated actuator gateway using the domain command contract in `src/types/farm.ts` and the adapter entry point in `src/services/provider.ts`. Make production commands asynchronous and idempotent, with a command ID and expiry. Distinguish request acceptance, device acknowledgement, and independently reported actuator status. Show unknown or unavailable status when telemetry or acknowledgement is lost.
5. Put the primary fail-safes in ESP32 firmware, independently of the app and network. Implement startup outputs off, actuator timeout and duration limits, reservoir cutoff, sensor health and stale-data checks, cooldown, locally enforced emergency stop, and fail-closed communication behavior. Test the firmware safety rules against power, sensor, and network interruptions. Production resource-use reporting should use verified flow and calibrated dosage.

## Camera and inference

- Replace the snapshot and refresh implementation in `src/services/camera.ts` with authenticated ESP32-CAM capture and retrieval through the gateway. Store snapshots with capture timestamps and show a saved timestamp if the camera is offline. Add an authenticated stream only when needed.
- Design the inference API around uploaded or stored image IDs. Validate type, size, decode quality, and access server-side. Return model/version metadata, label, confidence when available, analysis timestamp and reason for an unavailable result.
- For the proposed disease model, train and validate a MobileNetV2 transfer-learning pipeline with permitted PlantVillage data and independent samples from the target crops and camera conditions. Load crop-specific labels only with a corresponding validated model. Freshness labels and score meanings should follow the trained model and its validation.
- Keep inference outputs in the diagnostic and alert pipeline. Actuator decisions belong to the safety and automation services and use validated telemetry, rules and schedules.

## Forecast and scheduling

Replace `WeatherProvider` with cached, timestamped data from the chosen forecast API. Retain the missing/stale guard before weather-aware watering and apply the configured fallback. Run real automation schedules on the backend or controller, with persistent execution records and a clear owner for each schedule. The existing demo schedules run in the browser using fixed sample values.

