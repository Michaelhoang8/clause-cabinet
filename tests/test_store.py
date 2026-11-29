import http.client
import json
import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from cabinet.server import Handler, Server
from cabinet.store import Conflict, Store
from cabinet.toolchain import ROOT
from cabinet.toolchain import sha as actual_sha
from tests.test_contract import CONFIG


class StoreTests(unittest.TestCase):
    def test_workspace_exclusive_and_restart_marks_unfinished(self):
        with tempfile.TemporaryDirectory() as directory:
            owner = Store(directory)
            with self.assertRaises(Conflict):
                Store(directory)
            owner.db.execute(
                "INSERT INTO runs(id,request_key,config,created,state) VALUES(?,?,?,?,?)",
                ("a" * 32, "restart", json.dumps(CONFIG), "2026-01-01", "running"),
            )
            # Simulate catalog state left by process loss without invoking the
            # normal close path; the actual process-kill drill is separate.
            owner.db.close()
            if __import__("os").name == "nt":
                import msvcrt

                owner.lock_file.seek(0)
                msvcrt.locking(owner.lock_file.fileno(), msvcrt.LK_UNLCK, 1)
            owner.lock_file.close()
            recovered = Store(directory)
            try:
                self.assertEqual(recovered.get("a" * 32)["state"], "interrupted")
            finally:
                recovered.close()

    def test_concurrent_idempotency_collision_and_admission(self):
        with (
            tempfile.TemporaryDirectory() as directory,
            patch.object(Store, "_work", return_value=None),
        ):
            store = Store(directory)
            try:
                with ThreadPoolExecutor(max_workers=8) as executor:
                    results = list(
                        executor.map(lambda _: store.submit(CONFIG, "same-key"), range(16))
                    )
                self.assertEqual(len({item["id"] for item in results}), 1)
                self.assertEqual(len(store.list()), 1)
                with self.assertRaises(Conflict):
                    store.submit({**CONFIG, "seed": 2}, "same-key")
                with self.assertRaises(Conflict):
                    store.submit(CONFIG, "second-key")
                store.cancel(results[0]["id"])
                self.assertEqual(store.get(results[0]["id"])["state"], "cancelled")
                self.assertNotEqual(store.submit(CONFIG, "second-key")["id"], results[0]["id"])
            finally:
                store.close()

    def test_real_http_strict_body_host_origin_and_closed_routes(self):
        with (
            tempfile.TemporaryDirectory() as directory,
            patch.object(Store, "_work", return_value=None),
        ):
            store = Store(directory)
            server = Server(("127.0.0.1", 0), Handler)
            server.store = store
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()

            def request(method, path, body=None, extra=None):
                connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=3)
                headers = {"Content-Type": "application/json", **(extra or {})}
                connection.request(method, path, body=body, headers=headers)
                response = connection.getresponse()
                result = response.status, response.read()
                connection.close()
                return result

            try:
                self.assertEqual(request("GET", "/api/runs")[0], 200)
                self.assertEqual(
                    request("GET", "/api/runs", extra={"Host": "attacker.invalid"})[0],
                    400,
                )
                self.assertEqual(
                    request("GET", "/api/runs", extra={"Origin": "https://example.com"})[0],
                    400,
                )
                self.assertEqual(request("GET", "/source/../cabinet/store.py")[0], 404)
                self.assertEqual(request("GET", "/api/runs?x=1")[0], 400)
                for body in (
                    b'{"config":{},"config":{}}',
                    b"[]",
                    b'{"request_key":[],"config":null}',
                    b'{"a":NaN}',
                ):
                    self.assertEqual(request("POST", "/api/runs", body)[0], 400)
                valid = json.dumps({"request_key": "actual-http", "config": CONFIG}).encode()
                status, data = request("POST", "/api/runs", valid)
                self.assertEqual(status, 202)
                item = json.loads(data)
                self.assertEqual(request("POST", "/api/runs", valid)[0], 202)
                self.assertEqual(request("POST", f"/api/runs/{item['id']}/cancel", b"{}")[0], 200)
                self.assertEqual(
                    request("GET", f"/api/runs/{item['id']}/artifacts/report.json")[0],
                    409,
                )
                self.assertEqual(len(store.list()), 1)
            finally:
                server.shutdown()
                server.server_close()
                thread.join()
                store.close()

    @unittest.skipUnless((ROOT / ".runtime/oss-cad-suite").exists(), "Portable tools required")
    def test_actual_simulation_publication_and_artifact_corruption(self):
        with tempfile.TemporaryDirectory() as directory:
            store = Store(directory)
            try:
                item = store.submit(CONFIG, "actual-tools")
                deadline = time.monotonic() + 30
                while (
                    store.get(item["id"])["state"] in ("queued", "running")
                    and time.monotonic() < deadline
                ):
                    time.sleep(0.05)
                result = store.get(item["id"])
                self.assertEqual(result["state"], "completed", result)
                self.assertEqual(result["outcome"], "passed")
                self.assertTrue(store.artifact(item["id"], "simulation.vcd").startswith(b"$date"))
                path = Path(directory) / "runs" / item["id"] / "simulation.vcd"
                path.write_bytes(path.read_bytes() + b"tampered")
                with self.assertRaisesRegex(ValueError, "integrity"):
                    store.artifact(item["id"], "simulation.vcd")
            finally:
                store.close()

    @unittest.skipUnless((ROOT / ".runtime/oss-cad-suite").exists(), "Portable tools required")
    def test_cancel_wins_after_report_exists_before_catalog_commit(self):
        reached = threading.Event()
        release = threading.Event()

        def gated_hash(path):
            reached.set()
            if not release.wait(10):
                raise TimeoutError("Test failed to release publication gate")
            return actual_sha(path)

        with (
            tempfile.TemporaryDirectory() as directory,
            patch("cabinet.store.sha", gated_hash),
        ):
            store = Store(directory)
            try:
                item = store.submit(CONFIG, "cancel-at-commit")
                self.assertTrue(reached.wait(15))
                self.assertTrue((Path(directory) / "runs" / item["id"] / "report.json").exists())
                self.assertEqual(store.cancel(item["id"])["state"], "cancelled")
                release.set()
                store.thread.join(10)
                final = store.get(item["id"])
                self.assertEqual(final["state"], "cancelled")
                self.assertNotIn("report", final)
                with self.assertRaises(Conflict):
                    store.artifact(item["id"], "report.json")
            finally:
                release.set()
                store.close()


if __name__ == "__main__":
    unittest.main()
