"""A background thread that reads the hardware at an interval and keeps recent samples."""

import copy
import math
import threading
import time
from collections import deque
from typing import Callable, Optional

from ..logs import warn_once
from .gpu import read_gpus
from .system import read_system

MIN_INTERVAL = 0.5
MAX_INTERVAL = 5.0
STOP_TIMEOUT = 2.0
THREAD_NAME = "kikostats-sampler"
NO_SYSTEM = {"cpu": None, "ram_used": None, "ram_total": None}


class Sampler:
    """Samples GPU, CPU and RAM load, keeps the last `capacity` samples and emits each one."""

    def __init__(
        self,
        emit: Callable[[dict], None],
        interval: float = 1.0,
        capacity: int = 120,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self._emit = emit
        self._clock = clock
        self._samples: deque = deque(maxlen=capacity)
        self._lock = threading.Lock()
        self._wake = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self._stopped = threading.Event()
        self.interval = MIN_INTERVAL
        self.set_interval(interval)

    def start(self) -> None:
        """Start the sampling thread. Does nothing when it is already running."""
        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                return
            self._stopped = threading.Event()
            self._wake.clear()
            self._thread = threading.Thread(
                target=self._run, args=(self._stopped,), name=THREAD_NAME, daemon=True
            )
            self._thread.start()

    def stop(self) -> None:
        """Stop the thread and wait for it to end."""
        with self._lock:
            thread, self._thread = self._thread, None
            self._stopped.set()
        self._wake.set()
        if thread is not None:
            thread.join(STOP_TIMEOUT)

    def set_interval(self, seconds: float) -> float:
        """Set the sampling interval, kept within 0.5–5 s. Returns the interval now in use."""
        is_number = isinstance(seconds, (int, float)) and not isinstance(seconds, bool)
        if is_number and math.isfinite(seconds):
            self.interval = min(MAX_INTERVAL, max(MIN_INTERVAL, float(seconds)))
            self._wake.set()
        return self.interval

    def sample_once(self) -> dict:
        """Read the hardware, store the sample, emit it and return it. Never raises."""
        sample = {"t": self._clock(), **self._read("system", read_system, NO_SYSTEM)}
        sample["gpus"] = self._read("gpus", read_gpus, [])
        with self._lock:
            self._samples.append(sample)
        try:
            self._emit(sample)
        except Exception as error:
            warn_once(
                f"sampler:emit:{type(error).__name__}",
                "KikoStats could not send a sample: %s",
                error,
            )
        return sample

    def snapshot(self) -> list:
        """The stored samples, oldest first, as a copy."""
        with self._lock:
            return copy.deepcopy(list(self._samples))

    def latest(self) -> Optional[dict]:
        """A copy of the newest sample, or None before the first one."""
        with self._lock:
            return copy.deepcopy(self._samples[-1]) if self._samples else None

    @staticmethod
    def _read(what: str, reader: Callable[[], object], fallback: object) -> object:
        try:
            return reader()
        except Exception as error:
            warn_once(
                f"sampler:{what}:{type(error).__name__}",
                "KikoStats could not read %s: %s",
                what,
                error,
            )
            return copy.copy(fallback)

    def _run(self, stopped: threading.Event) -> None:
        # Each thread has its own stop flag, so a slow one cannot be revived by a later start().
        while not stopped.is_set():
            try:
                self.sample_once()
            except (
                Exception
            ) as error:  # sample_once guards its parts; this keeps the thread alive regardless
                warn_once(
                    f"sampler:loop:{type(error).__name__}",
                    "KikoStats sampling failed: %s",
                    error,
                )
            self._wake.wait(self.interval)
            self._wake.clear()
