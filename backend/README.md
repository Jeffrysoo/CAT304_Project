# HarvestGuard Plant Health AI Backend

FastAPI serves the trained MobileNetV2 models for plant disease and freshness. Disease detection covers 38 PlantVillage classes across 14 crops. Freshness uses the saved `wilting_mobilenetv2.keras` checkpoint from `CAT304_Wilting_Training.zip`.

## Setup & Run

In Windows PowerShell, run these commands from `CAT304_Project/backend`.

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements.txt
.venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 8000
```

On Linux or a Mac with Apple silicon, use the following commands in the same directory. [TensorFlow platform support](https://www.tensorflow.org/install/pip)

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -m uvicorn app:app --host 127.0.0.1 --port 8000
```

Run `npm run dev` from the repository root and open [HarvestGuard](http://127.0.0.1:5173). Under **Plant Health**, choose a JPEG, PNG or WebP in **Freshness monitoring** and select **Check freshness**. The **Disease detection** panel uses the same service and offers a demo fallback.

## Freshness API

`GET /freshness/health` reports whether the checkpoint loaded. `POST /freshness/predict` accepts a multipart `file` and returns a `label` and `confidence` between 0 and 1. The label order follows the CAT304 notebook export, with `Fresh`, `Not so fresh` and `Wilting`.

The backend applies EXIF orientation, converts to RGB and center-crops with bilinear resizing to 160 × 160 pixels. The checkpoint normalizes the raw pixels internally. Set `FRESHNESS_MODEL_PATH` before starting FastAPI to use a replacement checkpoint exported by the same notebook with the same class order.
