import asyncio
import json
import time
import unittest
from unittest.mock import MagicMock, patch

from sensor_history import build_sample, insert_samples, sensor_history_worker


class SensorHistoryTest(unittest.IsolatedAsyncioTestCase):
    def test_snapshot_keeps_zero_and_filters_old_invalid_or_repeated_readings(self):
        readings = {
            "moisture": {"value": 0, "at": 59_000},
            "temperature": {"value": 25, "at": 20_000},
            "humidity": {"value": float("nan"), "at": 59_000},
            "ph": {"value": 15, "at": 59_000},
        }
        sample, last_reading_at = build_sample(readings, 60, 60_000, 30_000, 0)
        self.assertEqual(sample, {
            "farm_id": "default", "recorded_at": "1970-01-01T00:01:00+00:00",
            "moisture": 0, "temperature": None, "humidity": None,
            "light": None, "ph": None, "reservoir": None,
        })
        self.assertEqual(build_sample(readings, 61, 61_000, 30_000, last_reading_at), (None, last_reading_at))

    @patch("sensor_history.urlopen")
    def test_insert_uses_existing_columns_and_ignores_conflicts(self, open_url):
        sample = {"farm_id": "default", "recorded_at": "2026-12-13T00:00:00+00:00", "moisture": 38}
        insert_samples("https://example.supabase.co", "sb_secret_test", [sample])

        request = open_url.call_args.args[0]
        self.assertTrue(request.full_url.endswith("/sensor_readings?on_conflict=farm_id,recorded_at"))
        self.assertEqual(request.get_method(), "POST")
        self.assertEqual(json.loads(request.data), [sample])
        self.assertEqual(request.get_header("Prefer"), "resolution=ignore-duplicates,return=minimal")
        self.assertEqual(request.get_header("Apikey"), "sb_secret_test")
        self.assertEqual(open_url.call_args.kwargs["timeout"], 5)

    async def test_worker_retries_the_same_slot_without_a_browser(self):
        loop = asyncio.get_running_loop()
        saved = asyncio.Event()
        reading = {"moisture": {"value": 38, "at": int(time.time() * 1000)}}
        attempts = []

        def write(_url, _key, samples):
            attempts.append(samples)
            if len(attempts) == 1:
                raise TimeoutError
            loop.call_soon_threadsafe(saved.set)

        with (
            patch.dict("os.environ", {
                "SUPABASE_URL": "https://example.supabase.co",
                "SUPABASE_SECRET_KEY": "sb_secret_test",
                "SENSOR_HISTORY_INTERVAL_SEC": "1",
            }),
            patch("sensor_history.insert_samples", write),
            self.assertLogs("sensor_history", "WARNING"),
        ):
            async with sensor_history_worker(lambda: reading, 30):
                await asyncio.wait_for(saved.wait(), timeout=5)

        self.assertEqual(len(attempts), 2)
        self.assertEqual(attempts[0], attempts[1])
        self.assertEqual(attempts[1][0]["moisture"], 38)

    async def test_worker_rejects_a_publishable_key(self):
        with (
            patch.dict("os.environ", {
                "SUPABASE_URL": "https://example.supabase.co",
                "SUPABASE_SECRET_KEY": "sb_publishable_test",
            }),
            patch("sensor_history.save_sensor_history", new_callable=MagicMock) as save,
            self.assertLogs("sensor_history", "WARNING"),
        ):
            async with sensor_history_worker(lambda: {}, 30):
                save.assert_not_called()
