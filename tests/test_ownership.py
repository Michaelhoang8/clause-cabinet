import json
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

from cabinet.owned import OwnedWorker
from cabinet.toolchain import ROOT


class OwnershipTests(unittest.TestCase):
    def test_abrupt_owner_loss_kills_term_ignoring_descendant(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            child = root / "child.py"
            child.write_text(
                """import json,os,signal,socket,sys,time
from pathlib import Path
signal.signal(signal.SIGTERM,signal.SIG_IGN)
s=socket.socket();s.bind(('127.0.0.1',0));s.listen()
Path(sys.argv[1]).write_text(json.dumps({'pid':os.getpid(),'port':s.getsockname()[1]}))
while True:time.sleep(.1)
""",
                encoding="utf-8",
            )
            leader = root / "leader.py"
            leader.write_text(
                """import os,subprocess,sys,threading,time
sys.path.insert(0,sys.argv[3])
from cabinet.worker import watch_owner
gate=b''
while len(gate)<6:
 c=os.read(0,1)
 if not c:sys.exit(2)
 gate+=c
if gate!=b'START\\n':sys.exit(2)
subprocess.Popen([sys.executable,sys.argv[1],sys.argv[2]],stdin=subprocess.DEVNULL)
threading.Thread(target=watch_owner,args=(threading.Event(),),daemon=True).start()
while True:time.sleep(.1)
""",
                encoding="utf-8",
            )
            owner = root / "owner.py"
            owner.write_text(
                """import subprocess,sys,time
sys.path.insert(0,sys.argv[4])
from cabinet.owned import OwnedWorker
w=OwnedWorker([sys.executable,sys.argv[1],sys.argv[2],sys.argv[3],sys.argv[4]],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
while True:time.sleep(.1)
""",
                encoding="utf-8",
            )
            info = root / "info.json"
            process = subprocess.Popen(
                [sys.executable, str(owner), str(leader), str(child), str(info), str(ROOT)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            try:
                deadline = time.monotonic() + 10
                while not info.exists() and time.monotonic() < deadline:
                    time.sleep(0.02)
                data = json.loads(info.read_text())
                with socket.create_connection(("127.0.0.1", data["port"]), timeout=1):
                    pass
                process.kill()
                process.wait(5)
                deadline = time.monotonic() + 5
                while time.monotonic() < deadline:
                    try:
                        with socket.create_connection(("127.0.0.1", data["port"]), timeout=0.1):
                            pass
                    except OSError:
                        break
                    time.sleep(0.02)
                else:
                    self.fail("Parent EOF did not close the stubborn descendant listener")
            finally:
                if process.poll() is None:
                    process.kill()
                process.wait(5)

    def test_stubborn_grandchild_dies_even_when_group_leader_exits(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            child = root / "grandchild.py"
            child.write_text(
                """import json,os,signal,socket,sys,time
from pathlib import Path
signal.signal(signal.SIGTERM,signal.SIG_IGN)
s=socket.socket();s.bind(('127.0.0.1',0));s.listen()
Path(sys.argv[1]).write_text(json.dumps({'pid':os.getpid(),'port':s.getsockname()[1]}))
while True:time.sleep(.1)
""",
                encoding="utf-8",
            )
            leader = root / "leader.py"
            leader.write_text(
                """import os,subprocess,sys,time
gate=b''
while len(gate)<6:
 c=os.read(0,1)
 if not c:sys.exit(2)
 gate+=c
if gate!=b'START\\n':sys.exit(2)
subprocess.Popen([sys.executable,sys.argv[1],sys.argv[2]],stdin=subprocess.DEVNULL)
while True:time.sleep(.1)
""",
                encoding="utf-8",
            )
            info = root / "info.json"
            worker = OwnedWorker(
                [sys.executable, str(leader), str(child), str(info)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            try:
                deadline = time.monotonic() + 10
                while not info.exists() and time.monotonic() < deadline:
                    time.sleep(0.02)
                data = json.loads(info.read_text())
                with socket.create_connection(("127.0.0.1", data["port"]), timeout=1):
                    pass
                worker.close()
                worker.close()  # Idempotent cleanup cannot close a reused OS handle.
                deadline = time.monotonic() + 5
                closed = False
                while time.monotonic() < deadline:
                    try:
                        with socket.create_connection(("127.0.0.1", data["port"]), timeout=0.1):
                            pass
                    except OSError:
                        closed = True
                        break
                    time.sleep(0.02)
                self.assertTrue(closed, f"Owned descendant {data['pid']} retained its listener")
            finally:
                worker.close()


if __name__ == "__main__":
    unittest.main()
