"""A child starts gated on stdin, then belongs to an OS-owned process family."""

import os
import signal
import subprocess
import sys
import threading


class OwnedWorker:
    def __init__(self, command, **kwargs):
        self.job = None
        self.lock = threading.Lock()
        self.closed = False
        self.process = subprocess.Popen(
            command, stdin=subprocess.PIPE, start_new_session=os.name != "nt", **kwargs
        )
        try:
            if os.name == "nt":
                self.job = self._windows_job(self.process)
            self.process.stdin.write(b"START\n")
            self.process.stdin.flush()
        except BaseException:
            self.close()
            raise

    @staticmethod
    def _windows_job(process):
        import ctypes
        from ctypes import wintypes

        class BASIC(ctypes.Structure):
            _fields_ = [
                ("per_process_time", ctypes.c_int64),
                ("per_job_time", ctypes.c_int64),
                ("flags", wintypes.DWORD),
                ("min_working", ctypes.c_size_t),
                ("max_working", ctypes.c_size_t),
                ("active_limit", wintypes.DWORD),
                ("affinity", ctypes.c_size_t),
                ("priority", wintypes.DWORD),
                ("scheduling", wintypes.DWORD),
            ]

        class IO(ctypes.Structure):
            _fields_ = [
                (name, ctypes.c_uint64)
                for name in (
                    "read_count",
                    "write_count",
                    "other_count",
                    "read_bytes",
                    "write_bytes",
                    "other_bytes",
                )
            ]

        class EXTENDED(ctypes.Structure):
            _fields_ = [
                ("basic", BASIC),
                ("io", IO),
                ("process_memory", ctypes.c_size_t),
                ("job_memory", ctypes.c_size_t),
                ("peak_process", ctypes.c_size_t),
                ("peak_job", ctypes.c_size_t),
            ]

        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
        kernel.CreateJobObjectW.restype = wintypes.HANDLE
        kernel.SetInformationJobObject.argtypes = [
            wintypes.HANDLE,
            ctypes.c_int,
            ctypes.c_void_p,
            wintypes.DWORD,
        ]
        kernel.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        handle = kernel.CreateJobObjectW(None, None)
        if not handle:
            raise ctypes.WinError(ctypes.get_last_error())
        limits = EXTENDED()
        limits.basic.flags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not kernel.SetInformationJobObject(
            handle, 9, ctypes.byref(limits), ctypes.sizeof(limits)
        ) or not kernel.AssignProcessToJobObject(handle, wintypes.HANDLE(process._handle)):
            error = ctypes.WinError(ctypes.get_last_error())
            kernel.CloseHandle(handle)
            raise error
        return kernel, handle

    def close(self):
        with self.lock:
            if self.closed:
                return
            self.closed = True
            self._close()

    def _close(self):
        if self.process.stdin and not self.process.stdin.closed:
            self.process.stdin.close()
        if self.job:
            kernel, handle = self.job
            kernel.CloseHandle(handle)
            self.job = None
        elif os.name != "nt":
            try:
                os.killpg(self.process.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
        elif self.process.poll() is None:
            self.process.kill()
        try:
            self.process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            if os.name != "nt":
                try:
                    os.killpg(self.process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
            else:
                self.process.kill()
            self.process.wait(timeout=5)
        finally:
            if os.name != "nt":
                # A leader exiting on TERM says nothing about its descendants.
                # Always finish the owned group, including TERM-ignoring tools.
                try:
                    os.killpg(self.process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass


def worker_command(directory):
    return [sys.executable, "-B", "-m", "cabinet.worker", str(directory)]
