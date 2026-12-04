"""Collect ActiveSG gym capacity with curl_cffi and publish a snapshot to Cloudflare KV."""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from urllib.parse import quote

from curl_cffi import requests
from dotenv import load_dotenv

load_dotenv()

ACTIVE_SG_URL = (
    "https://activesg.gov.sg/api/trpc/pass.getFacilityCapacities"
    "?input=%7B%22json%22%3Anull%2C%22meta%22%3A%7B%22values%22%3A%5B%22undefined%22%5D%7D%7D"
)
KV_KEY = "gyms:latest"


def iso_timestamp(milliseconds: int) -> str:
    return datetime.fromtimestamp(milliseconds / 1000, tz=timezone.utc).isoformat().replace("+00:00", "Z")


def collect_snapshot() -> dict:
    print("Fetching ActiveSG capacity JSON with curl_cffi Chrome impersonation...")
    response = requests.get(ACTIVE_SG_URL, impersonate="chrome", timeout=20)
    print(f"ActiveSG response: HTTP {response.status_code}")
    if not response.ok:
        detail = response.text[:300].replace("\n", " ")
        raise RuntimeError(f"ActiveSG capacity endpoint returned HTTP {response.status_code}: {detail}")

    payload = response.json()
    source = payload.get("result", {}).get("data", {}).get("json")
    if not isinstance(source, dict):
        raise ValueError("ActiveSG response did not contain the expected capacity data")

    timestamp = source.get("timestamp")
    if isinstance(timestamp, bool) or not isinstance(timestamp, (int, float)) or timestamp <= 0:
        raise ValueError("ActiveSG returned an invalid source timestamp")

    facilities = source.get("gymFacilities")
    if not isinstance(facilities, list):
        raise ValueError("ActiveSG response did not contain a gymFacilities array")

    gyms = []
    for facility in facilities:
        if not isinstance(facility, dict):
            raise ValueError("ActiveSG returned an invalid gym record")
        percentage = facility.get("capacityPercentage")
        if isinstance(percentage, bool) or not isinstance(percentage, (int, float)) or not 0 <= percentage <= 100:
            raise ValueError(f"ActiveSG returned an invalid capacity for {facility.get('name', 'unknown gym')}")
        if not isinstance(facility.get("id"), str) or not isinstance(facility.get("name"), str):
            raise ValueError("ActiveSG returned a gym without an ID or name")
        is_closed = facility.get("isClosed", False)
        if not isinstance(is_closed, bool):
            raise ValueError(f"ActiveSG returned an invalid closure status for {facility['name']}")
        gyms.append({
            "id": facility["id"],
            "name": facility["name"],
            "capacityPercentage": percentage,
            "isClosed": is_closed,
        })

    if not gyms:
        raise ValueError("ActiveSG returned no gym capacity records")

    return {
        "updatedAt": iso_timestamp(timestamp),
        "fetchedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "stale": False,
        "gyms": sorted(gyms, key=lambda gym: gym["name"].casefold()),
    }


def publish_snapshot(snapshot: dict) -> None:
    account_id = os.environ["CF_ACCOUNT_ID"]
    namespace_id = os.environ["CF_KV_NAMESPACE_ID"]
    api_token = os.environ["CF_API_TOKEN"]
    url = (
        "https://api.cloudflare.com/client/v4/accounts/"
        f"{account_id}/storage/kv/namespaces/{namespace_id}/values/{quote(KV_KEY, safe='')}"
    )
    response = requests.put(
        url,
        data=json.dumps(snapshot, separators=(",", ":")),
        headers={"Authorization": f"Bearer {api_token}", "Content-Type": "application/json"},
        timeout=20,
    )
    response.raise_for_status()
    result = response.json()
    if not result.get("success"):
        raise RuntimeError(f"Cloudflare did not accept the gym snapshot: {result.get('errors', [])}")


if __name__ == "__main__":
    snapshot = collect_snapshot()
    publish_snapshot(snapshot)
    print(f"Published {len(snapshot['gyms'])} ActiveSG gym readings; source timestamp: {snapshot['updatedAt']}")
