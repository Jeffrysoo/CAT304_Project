import json
import unittest
from io import BytesIO
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from fastapi import HTTPException, Request

from app import delete_camera_snapshot
from snapshot_storage import delete_shared_snapshot


SNAPSHOT_ID = "image-123-01234567-89ab-4def-8012-3456789abcde"
STORAGE_PATH = f"default/{SNAPSHOT_ID}-capture.jpg"


class SnapshotStorageTest(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict("os.environ", SUPABASE_URL="https://example.supabase.co", SUPABASE_SECRET_KEY="sb_secret_test"))

    def test_delete_storage_before_farm_metadata(self):
        metadata = json.dumps([{"storage_path": STORAGE_PATH}]).encode()
        with patch("snapshot_storage.urlopen", side_effect=[BytesIO(metadata), BytesIO(b"[]"), BytesIO()]) as send:
            delete_shared_snapshot(SNAPSHOT_ID, "original.jpg")

        lookup, storage, metadata_delete = [call.args[0] for call in send.call_args_list]
        self.assertEqual([request.get_method() for request in (lookup, storage, metadata_delete)], ["GET", "DELETE", "DELETE"])
        self.assertEqual(urlsplit(storage.full_url).path, "/storage/v1/object/plant-snapshots")
        self.assertEqual(json.loads(storage.data), {"prefixes": [STORAGE_PATH]})
        self.assertEqual(parse_qs(urlsplit(metadata_delete.full_url).query), {"farm_id": ["eq.default"], "id": [f"eq.{SNAPSHOT_ID}"]})

    def test_storage_failure_keeps_metadata_for_retry(self):
        metadata = json.dumps([{"storage_path": STORAGE_PATH}]).encode()
        with patch("snapshot_storage.urlopen", side_effect=[BytesIO(metadata), OSError()]) as send:
            with self.assertRaises(OSError):
                delete_shared_snapshot(SNAPSHOT_ID, "capture.jpg")
        self.assertEqual(send.call_count, 2)

    def test_only_gateway_browser_can_delete(self):
        for client, origin, allowed in [
            ("127.0.0.1", "http://127.0.0.1:5173", True),
            ("192.168.1.10", "http://127.0.0.1:5173", False),
            ("127.0.0.1", "https://example.com", False),
        ]:
            with self.subTest(client=client, origin=origin), patch("app.delete_shared_snapshot") as delete:
                request = Request({
                    "type": "http", "scheme": "http", "server": ("127.0.0.1", 8000),
                    "client": (client, 12345), "path": "/",
                    "headers": [(b"origin", origin.encode()), (b"x-harvestguard-action", b"delete-snapshot")],
                })
                if allowed:
                    self.assertEqual(delete_camera_snapshot(request, SNAPSHOT_ID).status_code, 204)
                    delete.assert_called_once_with(SNAPSHOT_ID, "esp32-capture.jpg")
                else:
                    with self.assertRaises(HTTPException) as denied:
                        delete_camera_snapshot(request, SNAPSHOT_ID)
                    self.assertEqual(denied.exception.status_code, 403)
                    delete.assert_not_called()
