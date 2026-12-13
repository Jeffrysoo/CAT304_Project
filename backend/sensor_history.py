"""Persist periodic ESP32 sensor snapshots without blocking telemetry requests."""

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

logger = logging.getLogger(__name__)
MAX_PENDING_SAMPLES = 1440
READING_RANGES = {
    "moisture": (0, 100),
    "temperature": (-20, 80),
    "humidity": (0, 100),
    "light": (0, 200000),
    "ph": (0, 14),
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


def insert_samples(url, key, samples):
    request = Request(
        f"{url}/rest/v1/sensor_readings?on_conflict=farm_id,recorded_at",
        data=json.dumps(samples, allow_nan=False).encode(),
        headers={
            "Content-Type": "application/json",
            "Prefer": "resolution=ignore-duplicates,return=minimal",
        },
        method="POST",
    )
    request.add_unredirected_header("apikey", key)
    with urlopen(request, timeout=5):
        pass


async def save_sensor_history(read_sensors, url, key, interval, max_age_ms):
    pending = deque(maxlen=MAX_PENDING_SAMPLES)
    last_reading_at = 0
    # Use fixed UTC slots so a retry or a second writer has the same conflict key.
    next_slot = (int(time.time()) // interval + 1) * interval
    while True:
        await asyncio.sleep(max(0, next_slot - time.time()))
        now = time.time()
        slot = int(now) // interval * interval
        if slot < next_slot:
            continue
        next_slot = slot + interval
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
async def sensor_history_worker(read_sensors, heartbeat_timeout_sec):
    url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    key = os.getenv("SUPABASE_SECRET_KEY", "").strip()
    task = None
    if url or key:
        try:
            interval = int(os.getenv("SENSOR_HISTORY_INTERVAL_SEC", "60"))
            endpoint = urlsplit(url)
            if (
                interval <= 0 or endpoint.scheme != "https" or not endpoint.hostname
                or endpoint.username or endpoint.password or endpoint.path or endpoint.query
                or endpoint.fragment or not key.startswith("sb_secret_")
            ):
                raise ValueError
        except ValueError:
            logger.warning("Sensor history disabled. Check backend Supabase settings and interval.")
        else:
            task = asyncio.create_task(
                save_sensor_history(read_sensors, url, key, interval, heartbeat_timeout_sec * 1000)
            )
            logger.info("Supabase sensor history enabled (every %s seconds).", interval)

    try:
        yield
    finally:
        if task is not None:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
