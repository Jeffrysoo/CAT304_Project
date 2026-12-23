"""
Plant Disease AI Inference API (FastAPI) for HarvestGuard.

Run from backend/:
    uvicorn app:app --host 127.0.0.1 --port 8000
"""

from contextlib import asynccontextmanager
import io
import json
import logging
from math import isfinite
import os
from pathlib import Path
from threading import Lock
import time
from typing import Annotated, Literal
import urllib.error
import urllib.request
import uuid

from fastapi import FastAPI, File, HTTPException, Path as ApiPath, Query, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel, BeforeValidator, Field
from starlette.background import BackgroundTask

from sensor_history import SENSOR_TO_DEVICE, sensor_history_worker
from snapshot_storage import delete_shared_snapshot

APP_DIR = Path(__file__).resolve().parent
DEFAULT_MODEL_DIR = APP_DIR / "model"

MODEL_PATH = Path(
    os.getenv("MODEL_PATH", DEFAULT_MODEL_DIR / "harvestguard_mobilenetv2_v83.keras")
)
CLASS_NAMES_PATH = Path(
    os.getenv("CLASS_NAMES_PATH", DEFAULT_MODEL_DIR / "class_names.json")
)
MODEL_CONFIG_PATH = Path(
    os.getenv("MODEL_CONFIG_PATH", DEFAULT_MODEL_DIR / "model_config.json")
)

FRESHNESS_MODEL_PATH = Path(
    os.getenv("FRESHNESS_MODEL_PATH", DEFAULT_MODEL_DIR / "wilting_dinov2.keras")
)

DEFAULT_CONF_THRESHOLD = float(os.getenv("CONF_THRESHOLD", "0.70"))
MAX_UPLOAD_BYTES = int(float(os.getenv("MAX_UPLOAD_MB", "15")) * 1024 * 1024)
INPUT_SIZE = (224, 224)
HEARTBEAT_TIMEOUT_SEC = float(os.getenv("HEARTBEAT_TIMEOUT_SEC", "30"))
COMMAND_TTL_SEC = float(os.getenv("COMMAND_TTL_SEC", "60"))
MAX_PENDING_COMMANDS = 20
ESP32_CAM_URL = os.getenv("ESP32_CAM_URL", "").strip()
ESP32_CAM_STREAM_URL = os.getenv("ESP32_CAM_STREAM_URL", "").strip()
CAMERA_TIMEOUT_SEC = float(os.getenv("CAMERA_TIMEOUT_SEC", "5"))

DEVICE_IDS = (
    "controller",
    "camera",
    "soil",
    "climate",
    "light",
    "reservoir",
    "pump",
)

FRESHNESS_INPUT_SIZE = (160, 160)
FRESHNESS_LABELS = ("Fresh", "Wilting")

logger = logging.getLogger(__name__)
state: dict = {}
sensor_lock = Lock()
hardware: dict = {
    "last_seen": {},
    "sensors": {},
    "actuators": {},
    "commands": [],
    "camera_snapshot": None,
    "emergency": False,
    "config": None,
    "config_updated_at": None,
    "events": [],
}


def read_hardware_sensors():
    with sensor_lock:
        return hardware["sensors"].copy()


def prune_expired_commands(now_ms: int) -> None:
    cutoff_ms = now_ms - int(COMMAND_TTL_SEC * 1000)
    emergency_active = bool(hardware.get("emergency"))
    kept = [
        cmd
        for cmd in hardware["commands"]
        if cmd.get("requested_at", 0) >= cutoff_ms
        or (emergency_active and cmd.get("reason") == "emergency_stop")
    ]
    hardware["commands"] = kept[-MAX_PENDING_COMMANDS:]


def read_sensor_interval(default_interval: int) -> int:
    cfg = hardware.get("config")
    val = cfg.get("reading_interval") if isinstance(cfg, dict) else None
    if isinstance(val, (int, float)) and not isinstance(val, bool) and 5 <= int(val) <= 3600:
        return int(val)
    return default_interval


def normalize_sensor_value(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        return None
    try:
        reading = float(value)
    except (ValueError, OverflowError):
        return None
    return reading if isfinite(reading) else None


SensorValue = Annotated[float | None, BeforeValidator(normalize_sensor_value)]


class TelemetrySensors(BaseModel):
    moisture: SensorValue = None
    temperature: SensorValue = None
    humidity: SensorValue = None
    light: SensorValue = None
    reservoir: SensorValue = None


# Other event types are skipped, so older ESP32 firmware cannot get its sensor readings rejected.
EVENT_TYPES = ("rain-skip", "watering", "water")


class HardwareEvent(BaseModel):
    id: str
    type: str
    value: str | float | None = None
    status: str = "Completed"
    title: str | None = None
    description: str
    at: int | None = None


class TelemetryPayload(BaseModel):
    device_id: str = "controller"
    devices_online: list[str] = Field(default_factory=list)
    sensors: TelemetrySensors = Field(default_factory=TelemetrySensors)
    actuators: dict[str, str] = Field(default_factory=dict)
    events: list[HardwareEvent] = Field(default_factory=list)


class ConfigPayload(BaseModel):
    irrigation: dict
    thresholds: dict = Field(default_factory=dict)
    weather: dict | None = None
    camera_interval: int | None = None
    reading_interval: int | None = None


class CommandRequest(BaseModel):
    actuator: Literal["pump"]
    action: Literal["start", "stop"]
    duration_sec: int | None = None


class EmergencyRequest(BaseModel):
    active: bool


def pretty_label(raw: str) -> dict:
    """Parse 'Tomato___Early_blight' into structured crop/condition metadata."""
    crop, _, condition = raw.partition("___")
    clean = lambda s: " ".join(s.replace("_", " ").split())
    condition_clean = clean(condition)
    return {
        "raw": raw,
        "crop": clean(crop).rstrip(","),
        "condition": condition_clean,
        "healthy": condition_clean.lower() == "healthy",
    }


@asynccontextmanager
async def lifespan(app: FastAPI):
    import keras
    import tensorflow as tf

    if not MODEL_PATH.exists():
        raise RuntimeError(f"Model file not found: {MODEL_PATH}")
    if not CLASS_NAMES_PATH.exists():
        raise RuntimeError(f"Class names file not found: {CLASS_NAMES_PATH}")

    with open(CLASS_NAMES_PATH, encoding="utf-8") as f:
        class_names = json.load(f)

    model_config = {}
    if MODEL_CONFIG_PATH.exists():
        with open(MODEL_CONFIG_PATH, encoding="utf-8") as f:
            model_config = json.load(f)

    input_size = tuple(model_config.get("input_size", list(INPUT_SIZE)))
    if len(input_size) != 2:
        input_size = INPUT_SIZE

    model = keras.saving.load_model(MODEL_PATH, compile=False)
    n_out = model.output_shape[-1]
    if n_out != len(class_names):
        raise RuntimeError(
            f"Model outputs {n_out} classes but class_names.json has {len(class_names)}."
        )

    state["model"] = model
    state["tf"] = tf
    state["labels"] = [pretty_label(n) for n in class_names]
    state["config"] = model_config
    state["input_size"] = input_size

    # Warm-up inference so the first user upload is responsive.
    model.predict(np.zeros((1, *input_size, 3), dtype="float32"), verbose=0)
    if FRESHNESS_MODEL_PATH.is_file():
        try:
            freshness_model = keras.saving.load_model(FRESHNESS_MODEL_PATH, compile=False)
            if freshness_model.name == "harvestguard_wilt_binary_compat":
                # Use the trained softmax before the legacy adapter inserts an unused middle score.
                freshness_model = keras.Model(
                    freshness_model.input, freshness_model.get_layer("wilt_probabilities").output,
                    name="DINOv2",
                )
            if (
                freshness_model.input_shape[1:] != (*FRESHNESS_INPUT_SIZE, 3)
                or freshness_model.output_shape[1:] != (len(FRESHNESS_LABELS),)
            ):
                raise ValueError("Expected a 160 × 160 RGB freshness model with two outputs.")
            freshness_model(np.zeros((1, *FRESHNESS_INPUT_SIZE, 3), dtype=np.float32), training=False)
            state["freshness_model"] = freshness_model
        except Exception:
            logger.exception("Could not load the freshness model at %s", FRESHNESS_MODEL_PATH)

    try:
        async with sensor_history_worker(
            read_hardware_sensors, HEARTBEAT_TIMEOUT_SEC, get_interval=read_sensor_interval
        ):
            yield
    finally:
        state.clear()


app = FastAPI(title="HarvestGuard - Plant Disease Inference API", lifespan=lifespan)

LOCAL_APP_ORIGINS = [
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "http://127.0.0.1:4173",
    "http://localhost:4173",
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=LOCAL_APP_ORIGINS,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["X-Capture-Timestamp", "X-Capture-Filename"],
)


def read_upload(file: UploadFile) -> bytes:
    data = file.file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail=f"Image too large (max {MAX_UPLOAD_BYTES / 1024**2:g} MB).")
    if not data:
        raise HTTPException(status_code=400, detail="Empty file.")
    return data


def load_image(
    data: bytes, input_size: tuple[int, int], resize_method: str = "resize"
) -> tuple[np.ndarray, tuple[int, int]]:
    """Decode uploaded image bytes into raw 0-255 float32 tensor [1, H, W, 3]."""
    try:
        img = Image.open(io.BytesIO(data))
        img = ImageOps.exif_transpose(img).convert("RGB")
    except (UnidentifiedImageError, OSError):
        raise HTTPException(status_code=400, detail="File is not a valid image.")

    orig_size = img.size  # (width, height)
    if resize_method in ("tf.image.resize_with_pad", "resize_with_pad"):
        # Match tf.image.resize_with_pad(bilinear) used in field training.
        tf_mod = state.get("tf")
        if tf_mod is not None:
            resized_arr = tf_mod.image.resize_with_pad(
                np.asarray(img, dtype="float32"),
                input_size[0],
                input_size[1],
                method="bilinear",
            ).numpy()
            return resized_arr[None, ...], orig_size
        resized = ImageOps.pad(img, input_size, method=Image.BILINEAR, color=(0, 0, 0))
    elif resize_method == "center_crop":
        resized = ImageOps.fit(img, input_size, method=Image.Resampling.BILINEAR)
    else:
        resized = img.resize(input_size, Image.BILINEAR)
    # Model rescales [0, 255] -> [-1, 1] internally; keep raw 0-255 float32 pixels.
    arr = np.asarray(resized, dtype="float32")[None, ...]
    return arr, orig_size


@app.get("/")
def root():
    return {
        "service": "HarvestGuard Plant Disease Inference API",
        "docs": "/docs",
        "health": "/health",
    }


@app.get("/health")
def health():
    loaded = "model" in state
    cfg = state.get("config", {})
    model_name = cfg.get("model") or cfg.get("model_name") or "MobileNetV2"
    return {
        "status": "ok" if loaded else "loading",
        "model_name": model_name,
        "input_size": list(state.get("input_size", INPUT_SIZE)),
        "classes": len(state.get("labels", [])),
        "confidence_threshold": DEFAULT_CONF_THRESHOLD,
        "model_path": MODEL_PATH.name,
    }


@app.get("/freshness/health")
def freshness_health():
    model = state.get("freshness_model")
    return {
        "status": "ok" if model is not None else "unavailable",
        "model_name": model.name if model is not None else None,
        "input_size": list(FRESHNESS_INPUT_SIZE),
        "classes": len(FRESHNESS_LABELS),
    }


@app.post("/freshness/predict")
def predict_freshness(file: UploadFile = File(...)):
    model = state.get("freshness_model")
    if model is None:
        raise HTTPException(status_code=503, detail="The freshness model is unavailable on the AI backend.")

    # The checkpoint rescales raw 0–255 pixels itself, just as in the notebook.
    tensor, _ = load_image(read_upload(file), FRESHNESS_INPUT_SIZE, resize_method="center_crop")
    scores = np.asarray(model(tensor, training=False))[0]
    if not np.isfinite(scores).all():
        raise HTTPException(status_code=500, detail="The freshness model returned invalid scores.")
    best = int(np.argmax(scores))
    return {"label": FRESHNESS_LABELS[best], "confidence": float(scores[best])}


@app.get("/classes")
def classes():
    """Return supported crops grouped with their conditions plus raw class names."""
    labels = state.get("labels", [])
    grouped: dict[str, list[dict]] = {}
    for item in labels:
        grouped.setdefault(item["crop"], []).append(
            {
                "condition": item["condition"],
                "healthy": item["healthy"],
                "raw": item["raw"],
            }
        )
    crops = [
        {"crop": crop, "conditions": grouped[crop]} for crop in sorted(grouped.keys())
    ]
    return {
        "total_classes": len(labels),
        "total_crops": len(crops),
        "crops": crops,
        "classes": [l["raw"] for l in labels],
    }


@app.post("/predict")
def predict(
    file: UploadFile = File(...),
    threshold: float = Query(default=DEFAULT_CONF_THRESHOLD, ge=0.0, le=1.0),
    top_k: int = Query(default=5, ge=1, le=38),
):
    if "model" not in state:
        raise HTTPException(status_code=503, detail="Model is still loading.")

    input_size = state["input_size"]
    resize_method = state.get("config", {}).get("resize_method", "tf.image.resize_with_pad")
    tensor, (orig_w, orig_h) = load_image(read_upload(file), input_size, resize_method=resize_method)

    t0 = time.perf_counter()
    # 2x Test-Time Augmentation (original + horizontal flip) to stabilize field predictions.
    batch = np.concatenate([tensor, tensor[:, :, ::-1, :]], axis=0)
    raw_probs = state["model"].predict(batch, verbose=0)
    temperature = float(state.get("config", {}).get("temperature", 1.0) or 1.0)
    if temperature > 0.0 and temperature != 1.0:
        scaled = np.power(np.clip(raw_probs, 1e-12, 1.0), 1.0 / temperature)
        raw_probs = scaled / scaled.sum(axis=1, keepdims=True)
    probs = raw_probs.mean(axis=0)
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 1)

    labels = state["labels"]
    k = min(top_k, len(labels))
    top_idx = np.argsort(probs)[::-1][:k]
    top_predictions = [
        {**labels[i], "confidence": round(float(probs[i]), 4)} for i in top_idx
    ]

    best = top_predictions[0]
    second_conf = top_predictions[1]["confidence"] if len(top_predictions) > 1 else 0.0
    margin = round(best["confidence"] - second_conf, 4)
    accepted = best["confidence"] >= threshold

    return {
        "filename": file.filename,
        "status": "ok" if accepted else "uncertain",
        "prediction": best if accepted else None,
        "top_candidate": best,
        "top_k": top_predictions,
        "confidence_threshold": threshold,
        "confidence_margin": margin,
        "inference_ms": elapsed_ms,
        "image_info": {
            "width": orig_w,
            "height": orig_h,
            "model_input": list(input_size),
        },
        "message": None
        if accepted
        else (
            f"Top confidence ({best['confidence']*100:.1f}%) is below threshold "
            f"({threshold*100:.0f}%). Try a clearer, well-lit photo of a single leaf, "
            "or lower the threshold to inspect."
        ),
    }


@app.post("/telemetry")
def post_telemetry(payload: TelemetryPayload):
    now_ms = int(time.time() * 1000)
    last_seen = hardware["last_seen"]

    if payload.device_id in DEVICE_IDS:
        last_seen[payload.device_id] = now_ms
    for dev_id in payload.devices_online:
        if dev_id in DEVICE_IDS:
            last_seen[dev_id] = now_ms

    readings = payload.sensors.model_dump(exclude_unset=True)
    with sensor_lock:
        for sensor_id, value in readings.items():
            hardware["sensors"][sensor_id] = {"value": value, "at": now_ms}
            last_seen[SENSOR_TO_DEVICE[sensor_id]] = now_ms

        if payload.device_id == "controller" and "moisture" in readings:
            # The controller omits DHT11 fields on read failures. Clear previous
            # values without extending the climate device's last-seen timestamp.
            for sensor_id in ("temperature", "humidity"):
                previous = hardware["sensors"].get(sensor_id)
                if sensor_id not in readings and previous is not None and previous["value"] is not None:
                    hardware["sensors"][sensor_id] = {"value": None, "at": now_ms}

    for actuator_id, status in payload.actuators.items():
        if actuator_id == "pump":
            hardware["actuators"][actuator_id] = {"status": status, "at": now_ms}
            last_seen[actuator_id] = now_ms

    seen_event_ids = {evt["id"] for evt in hardware["events"]}
    for event in payload.events:
        if event.type not in EVENT_TYPES or event.id in seen_event_ids:
            continue
        seen_event_ids.add(event.id)
        item = event.model_dump()
        item["at"] = item["at"] or now_ms
        hardware["events"].append(item)
    if len(hardware["events"]) > 100:
        hardware["events"] = hardware["events"][-100:]

    prune_expired_commands(now_ms)
    return {
        "status": "ok",
        "timestamp": now_ms,
        "pending_commands": len(hardware["commands"]),
        "config_updated_at": hardware["config_updated_at"],
    }


@app.post("/config")
def post_config(payload: ConfigPayload):
    now_ms = int(time.time() * 1000)
    hardware["config"] = payload.model_dump()
    hardware["config_updated_at"] = now_ms
    return {"status": "ok", "updated_at": now_ms}


@app.get("/config")
def get_config():
    now_ms = int(time.time() * 1000)
    return {
        "server_time_ms": now_ms,
        "updated_at": hardware["config_updated_at"],
        "emergency": hardware["emergency"],
        "config": hardware["config"],
    }


@app.get("/telemetry")
def get_telemetry():
    now_ms = int(time.time() * 1000)
    timeout_ms = HEARTBEAT_TIMEOUT_SEC * 1000
    last_seen = hardware["last_seen"]

    controller_seen = last_seen.get("controller")
    controller_online = controller_seen is not None and (now_ms - controller_seen) <= timeout_ms

    devices = {}
    for dev_id in DEVICE_IDS:
        seen = last_seen.get(dev_id)
        alive = seen is not None and (now_ms - seen) <= timeout_ms
        if dev_id not in ("controller", "camera"):
            alive = alive and controller_online
        devices[dev_id] = {
            "connection": "online" if alive else "offline",
            "last_seen": seen,
        }

    return {
        "timestamp": now_ms,
        "heartbeat_timeout_sec": HEARTBEAT_TIMEOUT_SEC,
        "emergency": hardware["emergency"],
        "config_updated_at": hardware["config_updated_at"],
        "devices": devices,
        "sensors": read_hardware_sensors(),
        "actuators": hardware["actuators"],
        "events": hardware["events"],
    }


@app.post("/commands")
def post_command(req: CommandRequest):
    if hardware["emergency"] and req.action == "start":
        raise HTTPException(
            status_code=409,
            detail="Emergency stop is active. Clear emergency stop before starting actuators.",
        )
    now_ms = int(time.time() * 1000)
    prune_expired_commands(now_ms)
    cmd = {
        "id": str(uuid.uuid4()),
        "actuator": req.actuator,
        "action": req.action,
        "duration_sec": req.duration_sec,
        "requested_at": now_ms,
    }
    hardware["commands"].append(cmd)
    hardware["commands"] = hardware["commands"][-MAX_PENDING_COMMANDS:]
    return {"status": "queued", "command": cmd}


@app.post("/emergency")
def post_emergency(req: EmergencyRequest):
    now_ms = int(time.time() * 1000)
    hardware["emergency"] = req.active
    if req.active:
        hardware["commands"] = [cmd for cmd in hardware["commands"] if cmd.get("action") != "start"]
        hardware["commands"].append(
            {
                "id": str(uuid.uuid4()),
                "actuator": "pump",
                "action": "stop",
                "duration_sec": None,
                "requested_at": now_ms,
                "reason": "emergency_stop",
            }
        )
        if "pump" in hardware["actuators"]:
            hardware["actuators"]["pump"]["status"] = "stopped"
    return {
        "status": "ok",
        "emergency": hardware["emergency"],
        "pending_commands": len(hardware["commands"]),
    }


@app.get("/commands")
def get_commands(peek: bool = Query(default=False)):
    prune_expired_commands(int(time.time() * 1000))
    cmds = list(hardware["commands"])
    if not peek:
        hardware["commands"].clear()
    return {"commands": cmds}


@app.post("/camera/snapshot")
def upload_camera_snapshot(file: UploadFile = File(...)):
    data = read_upload(file)
    try:
        img = Image.open(io.BytesIO(data))
        img.verify()
    except (UnidentifiedImageError, OSError):
        raise HTTPException(status_code=400, detail="Uploaded camera snapshot is not a valid image.")
    now_ms = int(time.time() * 1000)
    filename = file.filename or "esp32-capture.jpg"
    content_type = file.content_type or "image/jpeg"
    hardware["camera_snapshot"] = {
        "bytes": data,
        "content_type": content_type,
        "filename": filename,
        "at": now_ms,
    }
    hardware["last_seen"]["camera"] = now_ms
    return {"status": "ok", "timestamp": now_ms, "filename": filename, "bytes": len(data)}


@app.post("/camera/capture")
def capture_camera_snapshot():
    now_ms = int(time.time() * 1000)
    if ESP32_CAM_URL:
        try:
            with urllib.request.urlopen(ESP32_CAM_URL, timeout=CAMERA_TIMEOUT_SEC) as resp:
                data = resp.read(MAX_UPLOAD_BYTES + 1)
                content_type = resp.headers.get_content_type() or "image/jpeg"
        except urllib.error.URLError as exc:
            raise HTTPException(status_code=502, detail=f"Could not reach ESP32-CAM: {exc.reason}")
        except TimeoutError:
            raise HTTPException(status_code=504, detail="Timed out waiting for ESP32-CAM snapshot.")

        if len(data) > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="ESP32-CAM snapshot exceeds upload limit.")
        if not data:
            raise HTTPException(status_code=502, detail="ESP32-CAM returned an empty snapshot.")
        try:
            img = Image.open(io.BytesIO(data))
            img.verify()
        except (UnidentifiedImageError, OSError):
            raise HTTPException(status_code=502, detail="ESP32-CAM returned an invalid image.")

        filename = "esp32-capture.jpg"
        hardware["camera_snapshot"] = {
            "bytes": data,
            "content_type": content_type,
            "filename": filename,
            "at": now_ms,
        }
        hardware["last_seen"]["camera"] = now_ms
        return Response(
            content=data,
            media_type=content_type,
            headers={"X-Capture-Timestamp": str(now_ms), "X-Capture-Filename": filename},
        )

    snap = hardware.get("camera_snapshot")
    if snap is not None:
        return Response(
            content=snap["bytes"],
            media_type=snap["content_type"],
            headers={"X-Capture-Timestamp": str(snap["at"]), "X-Capture-Filename": snap["filename"]},
        )

    raise HTTPException(
        status_code=503,
        detail="No live ESP32-CAM snapshot is available. Configure ESP32_CAM_URL or upload a frame to /camera/snapshot.",
    )


@app.delete("/camera/snapshots/{snapshot_id}", status_code=204)
def delete_camera_snapshot(
    request: Request,
    snapshot_id: Annotated[str, ApiPath(pattern=r"^image-[0-9]+-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$")],
    filename: Annotated[str, Query(min_length=1, max_length=200)] = "esp32-capture.jpg",
):
    if (
        not request.client or request.client.host not in {"127.0.0.1", "::1"}
        or request.url.hostname not in {"localhost", "127.0.0.1", "::1"}
        or request.headers.get("origin") not in LOCAL_APP_ORIGINS
        or request.headers.get("x-harvestguard-action") != "delete-snapshot"
    ):
        raise HTTPException(status_code=403, detail="Delete shared images from HarvestGuard on the gateway PC.")

    try:
        delete_shared_snapshot(snapshot_id, filename)
    except ValueError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except OSError as exc:
        raise HTTPException(status_code=502, detail="Supabase could not delete the shared image. Try again.") from exc
    return Response(status_code=204)


@app.get("/camera/stream")
def stream_camera():
    if not ESP32_CAM_STREAM_URL:
        raise HTTPException(status_code=503, detail="ESP32_CAM_STREAM_URL is not configured.")

    try:
        upstream = urllib.request.urlopen(ESP32_CAM_STREAM_URL, timeout=CAMERA_TIMEOUT_SEC)
    except (urllib.error.URLError, TimeoutError) as exc:
        raise HTTPException(status_code=502, detail="Could not open the ESP32-CAM stream.") from exc

    if upstream.headers.get_content_type() != "multipart/x-mixed-replace" or not upstream.headers.get_param("boundary"):
        upstream.close()
        raise HTTPException(status_code=502, detail="ESP32-CAM did not return an MJPEG stream.")

    def stream_frames():
        with upstream:
            while True:
                try:
                    chunk = upstream.read1(16 * 1024)
                except OSError:
                    break
                if not chunk:
                    break
                hardware["last_seen"]["camera"] = int(time.time() * 1000)
                yield chunk

    return StreamingResponse(
        stream_frames(),
        media_type=upstream.headers["Content-Type"],
        headers={"Cache-Control": "no-store"},
        background=BackgroundTask(upstream.close),
    )


@app.post("/camera/heartbeat")
def camera_heartbeat():
    now_ms = int(time.time() * 1000)
    hardware["last_seen"]["camera"] = now_ms
    return {"status": "ok", "timestamp": now_ms}
