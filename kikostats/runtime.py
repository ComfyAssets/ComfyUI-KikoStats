"""The one running KikoStats instance: sampler, run tracker and their wiring to ComfyUI."""

import threading
from dataclasses import dataclass
from typing import Any, Optional

from .execution.hook import install
from .execution.tracker import RunTracker
from .monitoring.sampler import Sampler
from .routes import register_routes


@dataclass(frozen=True)
class Runtime:
    sampler: Sampler
    tracker: RunTracker
    per_node: bool


_lock = threading.Lock()
_current: Optional[Runtime] = None


def current() -> Optional[Runtime]:
    """The running instance, or None before `start`."""
    return _current


def start(prompt_server: Any) -> Runtime:
    """Start sampling and per-node tracking on this ComfyUI server. Safe to call twice."""
    global _current
    with _lock:
        if _current is not None:
            return _current
        # Take what we need from the server first: if it is missing, fail before
        # ComfyUI's execution module has been patched.
        routes = prompt_server.routes
        send_sync = prompt_server.send_sync
        sampler = Sampler(lambda sample: send_sync("kikostats.sample", sample))
        tracker = RunTracker()
        per_node = install(tracker, lambda event, payload: send_sync(event, payload))
        register_routes(routes, sampler, tracker, per_node)
        sampler.start()
        _current = Runtime(sampler, tracker, per_node)
        return _current


def teardown() -> None:
    """Stop the sampler and forget the instance. For tests."""
    global _current
    with _lock:
        instance, _current = _current, None
    if instance is not None:
        instance.sampler.stop()
