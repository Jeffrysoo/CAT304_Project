# HarvestGuard Plant Disease AI Backend

FastAPI inference service for the trained field MobileNetV2 plant disease model (`harvestguard_mobilenetv2_field.keras`, trained on PlantVillage + PlantDoc across `38` classes and `14` crops) and wilting/freshness detection (`wilting_mobilenetv2.keras`).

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
- `POST /commands` / `GET /commands` — Queues and delivers pump/dispenser commands.
- `POST /camera/heartbeat` — Marks `ESP32-CAM` as online.

To test Live Mode without a physical ESP32, run `npm start` in one terminal and in another run:

```powershell
node scripts/mock-esp32.mjs
```
