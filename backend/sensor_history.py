"""Publish live ESP32 readings and persist history without blocking telemetry."""

import asyncio
from collections import deque
from contextlib import asynccontextmanager, suppress
from datetime import datetime, timezone
import json
import logging
from math import isfinite
import os
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

logger = logging.getLogger("uvicorn.error").getChild(__name__)
MAX_PENDING_SAMPLES = 1440
LATEST_INTERVAL_SEC = 5
SENSOR_TO_DEVICE = {
    "moisture": "soil",
    "temperature": "climate",
    "humidity": "climate",
    "light": "light",
    "reservoir": "reservoir",
}
READING_RANGES = {
    "moisture": (0, 100),
    "temperature": (-20, 80),
    "humidity": (0, 100),
    "light": (0, 200000),
    "reservoir": (0, 100),
}


def build_sample(readings, recorded_at, now_ms, max_age_ms, last_reading_at):
    values = {}
    newest_at = last_reading_at
    for sensor, (minimum, maximum) in READING_RANGES.items():
        reading = readings.get(sensor)
        if reading is None:
            continue
        value, at = reading["value"], reading["at"]
        if value is None or not isfinite(value) or not minimum <= value <= maximum:
            continue
        if not 0 <= now_ms - at <= max_age_ms:
            continue
        values[sensor] = value
        newest_at = max(newest_at, at)

    if newest_at == last_reading_at:
        return None, last_reading_at

    return {
        "farm_id": "default",
        "recorded_at": datetime.fromtimestamp(recorded_at, timezone.utc).isoformat(),
        **{sensor: values.get(sensor) for sensor in READING_RANGES},
    }, newest_at


def write_rows(url, key, table, conflict_key, resolution, rows):
    request = Request(
        f"{url}/rest/v1/{table}?on_conflict={conflict_key}",
        data=json.dumps(rows, allow_nan=False).encode(),
        headers={
            "Content-Type": "application/json",
            "Prefer": f"resolution={resolution},return=minimal",
        },
        method="POST",
    )
    request.add_unredirected_header("apikey", key)
    with urlopen(request, timeout=5):
        pass


def insert_samples(url, key, samples):
    rows = [{**sample, "history_slot": sample["recorded_at"]} for sample in samples]
    write_rows(url, key, "sensor_readings", "farm_id,history_slot", "ignore-duplicates", rows)


def build_latest_rows(readings):
    devices = {}
    for sensor, reading in readings.items():
        device = SENSOR_TO_DEVICE.get(sensor)
        if device is not None:
            devices.setdefault(device, {})[sensor] = reading

    return {
        device: {
            "farm_id": "default", "device_id": device,
            "recorded_at": datetime.fromtimestamp(
                max(item["at"] for item in values.values()) / 1000, timezone.utc
            ).isoformat(timespec="milliseconds"),
            "readings": values,
        }
        for device, values in devices.items()
    }


async def sampling_slots(interval_or_getter):
    get_interval = interval_or_getter if callable(interval_or_getter) else (lambda: interval_or_getter)
    # Fixed UTC slots give history retries and concurrent writers the same key.
    interval = max(1, int(get_interval()))
    next_slot = (int(time.time()) // interval + 1) * interval
    while True:
        interval = max(1, int(get_interval()))
        now = time.time()
        next_slot = min(next_slot, (int(now) // interval + 1) * interval)
        await asyncio.sleep(min(1.0, max(0, next_slot - now)))
        now = time.time()
        interval = max(1, int(get_interval()))
        slot = int(now) // interval * interval
        if slot >= next_slot:
            next_slot = slot + interval
            yield slot, now


async def publish_latest_sensors(read_sensors, url, key):
    published = {}
    async for _ in sampling_slots(LATEST_INTERVAL_SEC):
        rows = build_latest_rows(read_sensors())
        changed = {device: row for device, row in rows.items() if row != published.get(device)}
        if not changed:
            continue
        try:
            await asyncio.to_thread(
                write_rows, url, key, "sensor_latest", "farm_id,device_id", "merge-duplicates", list(changed.values())
            )
        except (HTTPError, OSError) as error:
            logger.warning("Supabase latest readings request failed (%s). Will retry.", getattr(error, "code", type(error).__name__))
        else:
            published.update(changed)


async def save_sensor_history(read_sensors, url, key, interval, max_age_ms):
    pending = deque(maxlen=MAX_PENDING_SAMPLES)
    last_reading_at = 0
    async for slot, now in sampling_slots(interval):
        sample, last_reading_at = build_sample(
            read_sensors(), slot, int(now * 1000), max_age_ms, last_reading_at
        )
        if sample is not None:
            if len(pending) == pending.maxlen:
                logger.warning("Sensor history queue full. Dropping the oldest unsaved sample.")
            pending.append(sample)
        if not pending:
            continue

        try:
            await asyncio.to_thread(insert_samples, url, key, list(pending))
        except HTTPError as error:
            logger.warning("Supabase sensor history returned HTTP %s. Will retry.", error.code)
        except OSError as error:
            logger.warning("Supabase sensor history request failed (%s). Will retry.", type(error).__name__)
        else:
            pending.clear()


@asynccontextmanager
async def sensor_history_worker(read_sensors, heartbeat_timeout_sec, get_interval=None):
    url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    key = os.getenv("SUPABASE_SECRET_KEY", "").strip()
    tasks = []
    if url or key:
        try:
            default_interval = int(os.getenv("SENSOR_HISTORY_INTERVAL_SEC", "60"))
            endpoint = urlsplit(url)
            if (
                default_interval <= 0 or endpoint.scheme != "https" or not endpoint.hostname
                or endpoint.username or endpoint.password or endpoint.path or endpoint.query
                or endpoint.fragment or not key.startswith("sb_secret_")
            ):
                raise ValueError
        except ValueError:
            logger.warning("Supabase sensor publishing disabled. Check backend Supabase settings and interval.")
        else:
            interval_source = (lambda: get_interval(default_interval)) if get_interval else default_interval
            tasks = [asyncio.create_task(
                save_sensor_history(read_sensors, url, key, interval_source, heartbeat_timeout_sec * 1000)
            ), asyncio.create_task(publish_latest_sensors(read_sensors, url, key))]
            logger.info("Supabase sensor history enabled (default every %s seconds, synced with reading_interval).", default_interval)
            logger.info("Supabase latest sensor readings enabled (every %s seconds).", LATEST_INTERVAL_SEC)

    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
        with suppress(asyncio.CancelledError):
            await asyncio.gather(*tasks)
