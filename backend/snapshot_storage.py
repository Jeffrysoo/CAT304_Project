import json
import os
import re
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen


def delete_shared_snapshot(snapshot_id: str, filename: str) -> None:
    base_url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    key = os.getenv("SUPABASE_SECRET_KEY", "").strip()
    url = urlsplit(base_url)
    if (
        url.scheme != "https" or not url.hostname or url.username or url.password
        or url.path or url.query or url.fragment or not key.startswith("sb_secret_")
    ):
        raise ValueError("Configure the backend Supabase URL and secret key to delete shared images.")

    def request(path, method="GET", body=None):
        payload = None if body is None else json.dumps(body).encode()
        req = Request(base_url + path, data=payload, method=method)
        req.add_unredirected_header("apikey", key)
        if payload is not None:
            req.add_header("Content-Type", "application/json")
        with urlopen(req, timeout=8) as response:
            return response.read()

    filters = urlencode({"farm_id": "eq.default", "id": f"eq.{snapshot_id}"})
    metadata = f"/rest/v1/images?{filters}"
    rows = json.loads(request(f"{metadata}&select=storage_path"))
    prefix = f"default/{snapshot_id}-"
    safe_filename = re.sub(r"[^a-zA-Z0-9._-]", "_", filename)
    storage_path = rows[0]["storage_path"] if rows else prefix + safe_filename
    if not re.fullmatch(re.escape(prefix) + r"[a-zA-Z0-9._-]+", storage_path or ""):
        raise ValueError("The shared snapshot has an invalid storage path.")

    # Keep metadata available for retry if the storage operation fails.
    request("/storage/v1/object/plant-snapshots", "DELETE", {"prefixes": [storage_path]})
    if rows:
        request(metadata, "DELETE")
