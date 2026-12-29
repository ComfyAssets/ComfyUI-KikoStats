"""Timing records for prompt runs. Pure logic: no ComfyUI or torch imports."""

import copy
import threading
import time
from collections import deque
from typing import Callable, Optional

MS_PER_SECOND = 1000
# Keeps 2.0 s from becoming 1999 ms when the elapsed time was summed from floats.
ROUNDING_SLACK = 1e-6


def _to_ms(seconds: float) -> int:
    return int(seconds * MS_PER_SECOND + ROUNDING_SLACK)


class RunTracker:
    """Collects per-node times for each prompt in flight and keeps the last finished runs."""

    def __init__(
        self,
        history: int = 10,
        clock: Callable[[], float] = time.perf_counter,
        wall: Callable[[], float] = time.time,
    ) -> None:
        self._clock = clock
        self._wall = wall
        self._lock = threading.Lock()
        self._active: dict = {}
        self._history: deque = deque(maxlen=history)

    def run_start(self, prompt_id: str) -> float:
        """Begin tracking a prompt. Returns its wall-clock start time."""
        started = self._wall()
        with self._lock:
            self._active[prompt_id] = {
                "started": started,
                "began": self._clock(),
                "nodes": {},
                "finished": [],
            }
        return started

    def node_start(
        self,
        prompt_id: str,
        node_id: str,
        *,
        display_node_id: str,
        class_type: str,
        title: str
    ) -> None:
        """A node started, or resumed after waiting for lazy inputs."""
        with self._lock:
            run = self._active.get(prompt_id)
            if run is None:
                return
            node = run["nodes"].setdefault(
                node_id, {"seconds": 0.0, "since": None, "vram_peak": None}
            )
            node.update(
                display_node_id=display_node_id, class_type=class_type, title=title
            )
            if node["since"] is None:
                node["since"] = self._clock()

    def node_pending(self, prompt_id: str, node_id: str) -> None:
        """A started node went back to waiting: pause its clock."""
        with self._lock:
            node = self._active.get(prompt_id, {"nodes": {}})["nodes"].get(node_id)
            if node is not None:
                self._pause(node)

    def node_finish(
        self, prompt_id: str, node_id: str, vram_peak: Optional[int]
    ) -> Optional[dict]:
        """A node finished. Returns its NodeRecord, or None for a node that never started."""
        with self._lock:
            run = self._active.get(prompt_id)
            node = run["nodes"].get(node_id) if run is not None else None
            if node is None:
                return None
            self._pause(node)
            if vram_peak is not None:
                node["vram_peak"] = max(vram_peak, node["vram_peak"] or 0)
            if node_id not in run["finished"]:
                run["finished"].append(node_id)
            return self._node_record(prompt_id, node_id, node)

    def run_end(self, prompt_id: str) -> Optional[dict]:
        """Close a prompt. Returns its RunRecord; None if it is unknown or already closed."""
        with self._lock:
            run = self._active.pop(prompt_id, None)
            if run is None:
                return None
            nodes = [
                self._node_record(prompt_id, node_id, run["nodes"][node_id])
                for node_id in run["finished"]
            ]
            peaks = [
                node["vram_peak"] for node in nodes if node["vram_peak"] is not None
            ]
            record = {
                "prompt_id": prompt_id,
                "started": run["started"],
                "ms": _to_ms(self._clock() - run["began"]),
                "vram_peak": max(peaks) if peaks else None,
                "nodes": nodes,
            }
            self._history.appendleft(record)
            return copy.deepcopy(record)

    def runs(self) -> list:
        """Finished runs, newest first, as copies."""
        with self._lock:
            return copy.deepcopy(list(self._history))

    def active(self) -> list:
        """Runs in flight, oldest first, each with the nodes finished so far. Copies."""
        with self._lock:
            return [
                {
                    "prompt_id": prompt_id,
                    "started": run["started"],
                    "nodes": [
                        self._node_record(prompt_id, node_id, run["nodes"][node_id])
                        for node_id in run["finished"]
                    ],
                }
                for prompt_id, run in self._active.items()
            ]

    def _pause(self, node: dict) -> None:
        if node["since"] is not None:
            node["seconds"] += self._clock() - node["since"]
            node["since"] = None

    @staticmethod
    def _node_record(prompt_id: str, node_id: str, node: dict) -> dict:
        return {
            "prompt_id": prompt_id,
            "node_id": node_id,
            "display_node_id": node["display_node_id"],
            "class_type": node["class_type"],
            "title": node["title"],
            "ms": _to_ms(node["seconds"]),
            "vram_peak": node["vram_peak"],
        }
