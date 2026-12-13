import asyncio
import json
import time
import unittest
from unittest.mock import MagicMock, patch

from sensor_history import build_latest_rows, build_sample, insert_samples, logger, publish_latest_sensors, sampling_slots, sensor_history_worker


class SensorHistoryTest(unittest.IsolatedAsyncioTestCase):
    def test_snapshot_keeps_zero_and_filters_old_invalid_or_repeated_readings(self):
        readings = {
            "moisture": {"value": 0, "at": 59_000},
            "temperature": {"value": 25, "at": 20_000},
            "humidity": {"value": float("nan"), "at": 59_000},
            "light": {"value": -1, "at": 59_000},
        }
        sample, last_reading_at = build_sample(readings, 60, 60_000, 30_000, 0)
        self.assertEqual(sample, {
            "farm_id": "default", "recorded_at": "1970-01-01T00:01:00+00:00",
            "moisture": 0, "temperature": None, "humidity": None,
            "light": None, "reservoir": None,
        })
        self.assertEqual(build_sample(readings, 61, 61_000, 30_000, last_reading_at), (None, last_reading_at))

    @patch("sensor_history.urlopen")
    def test_insert_uses_a_separate_history_slot_to_ignore_conflicts(self, open_url):
        sample = {"farm_id": "default", "recorded_at": "2026-12-13T00:00:00+00:00", "moisture": 38}
        insert_samples("https://example.supabase.co", "sb_secret_test", [sample])

        request = open_url.call_args.args[0]
        self.assertTrue(request.full_url.endswith("/sensor_readings?on_conflict=farm_id,history_slot"))
        self.assertEqual(request.get_method(), "POST")
        self.assertEqual(json.loads(request.data), [{**sample, "history_slot": sample["recorded_at"]}])
        self.assertEqual(request.get_header("Prefer"), "resolution=ignore-duplicates,return=minimal")
        self.assertEqual(request.get_header("Apikey"), "sb_secret_test")
        self.assertEqual(open_url.call_args.kwargs["timeout"], 5)

    def test_latest_rows_group_climate_fields_without_refreshing_old_timestamps(self):
        readings = {
            "temperature": {"value": 28, "at": 59_123},
            "humidity": {"value": None, "at": 60_999},
            "moisture": {"value": 0, "at": 60_000},
        }
        rows = build_latest_rows(readings)
        self.assertEqual(set(rows), {"climate", "soil"})
        self.assertEqual(rows["soil"]["readings"], {"moisture": readings["moisture"]})
        climate = rows["climate"]
        self.assertEqual(climate["recorded_at"], "1970-01-01T00:01:00.999+00:00")
        self.assertEqual(climate["readings"], {"temperature": readings["temperature"], "humidity": readings["humidity"]})

    async def test_latest_writer_retries_then_skips_unchanged_devices(self):
        reading = {"moisture": {"value": 38, "at": 59_000}}

        async def slots(_interval):
            for slot in (60, 65, 70, 75):
                if slot == 75:
                    reading["moisture"] = {"value": 39, "at": 74_000}
                yield slot, slot

        with (
            patch("sensor_history.sampling_slots", slots),
            patch("sensor_history.write_rows", side_effect=[TimeoutError, None, None]) as write,
            self.assertLogs(logger, "WARNING"),
        ):
            await publish_latest_sensors(lambda: reading, "https://example.supabase.co", "sb_secret_test")

        self.assertEqual(write.call_count, 3)
        failed, retry, updated = (call.args for call in write.call_args_list)
        self.assertEqual(retry[2:5], ("sensor_latest", "farm_id,device_id", "merge-duplicates"))
        self.assertEqual(failed, retry)
        self.assertEqual(updated[5][0]["readings"]["moisture"]["value"], 39)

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
            patch("sensor_history.publish_latest_sensors"),
            self.assertLogs(logger, "WARNING"),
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
            self.assertLogs(logger, "WARNING"),
        ):
            async with sensor_history_worker(lambda: {}, 30):
                save.assert_not_called()

    async def test_sampling_slots_follows_dynamic_reading_interval(self):
        current_interval = [60]
        clock = [100.0]

        async def fake_sleep(delay):
            clock[0] += delay

        with (
            patch("sensor_history.time.time", side_effect=lambda: clock[0]),
            patch("sensor_history.asyncio.sleep", side_effect=fake_sleep),
        ):
            slots = sampling_slots(lambda: current_interval[0])
            first_slot, _ = await slots.__anext__()
            self.assertEqual(first_slot, 120)
            current_interval[0] = 5
            second_slot, _ = await slots.__anext__()
            self.assertEqual(second_slot, 125)
            await slots.aclose()
