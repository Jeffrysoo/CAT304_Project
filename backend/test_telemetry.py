import unittest
from unittest.mock import patch

from app import TelemetryPayload, get_telemetry, hardware, post_telemetry
from sensor_history import build_sample


class ClimateTelemetryTest(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(hardware, last_seen={}, sensors={}, events=[]))

    def post_readings(self, at, sensors):
        with patch("app.time.time", return_value=at):
            return post_telemetry(TelemetryPayload.model_validate({"device_id": "controller", "sensors": sensors}))

    def test_moisture_only_is_supported_before_dht11_is_connected(self):
        self.assertEqual(self.post_readings(55, {"moisture": 50})["status"], "ok")
        with patch("app.time.time", return_value=55):
            telemetry = get_telemetry()
        self.assertEqual(telemetry["sensors"], {"moisture": {"value": 50, "at": 55_000}})
        self.assertEqual(telemetry["devices"]["climate"]["connection"], "offline")

    def test_dht11_readings_reach_live_telemetry_and_history_then_clear_on_failure(self):
        readings = {"moisture": 50, "temperature": 28, "humidity": 76}
        self.post_readings(55, readings)
        with patch("app.time.time", return_value=60):
            telemetry = get_telemetry()
        self.assertEqual(telemetry["devices"]["climate"]["connection"], "online")
        self.assertEqual({key: reading["value"] for key, reading in telemetry["sensors"].items()}, readings)
        sample, last_reading_at = build_sample(telemetry["sensors"], 60, 60_000, 30_000, 0)
        self.assertEqual({key: sample[key] for key in readings}, readings)

        self.post_readings(65, {"moisture": 51})
        with patch("app.time.time", return_value=65):
            telemetry = get_telemetry()
        self.assertEqual(telemetry["devices"]["climate"]["last_seen"], 55_000)
        self.assertIsNone(telemetry["sensors"]["temperature"]["value"])
        self.assertIsNone(telemetry["sensors"]["humidity"]["value"])
        sample, _ = build_sample(telemetry["sensors"], 65, 65_000, 30_000, last_reading_at)
        self.assertEqual([sample[key] for key in readings], [51, None, None])

    def test_malformed_climate_values_do_not_drop_the_soil_reading(self):
        self.post_readings(55, {"moisture": 50, "temperature": "NaN", "humidity": 110})
        with patch("app.time.time", return_value=55):
            telemetry = get_telemetry()
        self.assertEqual(telemetry["sensors"]["moisture"]["value"], 50)
        self.assertIsNone(telemetry["sensors"]["temperature"]["value"])
        sample, _ = build_sample(telemetry["sensors"], 55, 55_000, 30_000, 0)
        self.assertIsNone(sample["temperature"])
        self.assertIsNone(sample["humidity"])
