# HarvestGuard Plant Disease AI Backend

FastAPI inference service for the trained MobileNetV2 plant disease model (`38` PlantVillage classes across `14` crops).

## Setup & Run

From `CAT304_Project/backend`:

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 8000
```

Once running at `http://127.0.0.1:8000`, open HarvestGuard (`npm run dev` at `http://127.0.0.1:5173`) and go to **Plant Health → Disease detection** — it will automatically connect to the AI API (and fall back to Demo mode if this server is not running).
