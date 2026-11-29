"""Populate an empty local workbench through its real HTTP API and actual tools."""

import argparse
import json
import time
import urllib.request


def request(base, path, body=None):
    data = None if body is None else json.dumps(body).encode()
    req = urllib.request.Request(
        base + path, data=data, headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(req, timeout=10) as response:
        return json.load(response)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8908")
    args = parser.parse_args()
    if request(args.url, "/api/runs")["runs"]:
        raise SystemExit("Demo seeding requires an empty catalog")
    cases = [
        ("correct", "simulation"),
        ("correct", "bounded"),
        ("correct", "cover"),
        ("biased-arbiter", "bounded"),
        ("ignored-flush", "simulation"),
        ("no-admission", "bounded"),
        ("stalled-head", "simulation"),
    ]
    for variant, mode in cases:
        config = {
            "variant": variant,
            "mode": mode,
            "seed": 2606,
            "cycles": 512 if variant == "correct" else 64,
            "depth": 12,
        }
        item = request(
            args.url,
            "/api/runs",
            {"request_key": f"demo-{variant}-{mode}", "config": config},
        )
        deadline = time.monotonic() + 150
        while time.monotonic() < deadline:
            item = request(args.url, "/api/runs/" + item["id"])
            if item["state"] not in ("queued", "running"):
                break
            time.sleep(0.1)
        if item["state"] != "completed":
            raise AssertionError(item)
        print(variant, mode, item["outcome"], flush=True)


if __name__ == "__main__":
    main()
