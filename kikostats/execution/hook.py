"""Feeds the run tracker from ComfyUI's per-node progress handlers.

ComfyUI makes a new progress registry for every prompt, so there is nothing to register
with once. `install` wraps the function that makes the registry and adds a handler to each
new one. Nothing here may raise into prompt execution.
"""

import functools
import importlib
from typing import Any, Callable, Optional

from ..logs import warn_once
from ..monitoring.gpu import optional_module

try:
    from comfy_execution.progress import ProgressHandler
except Exception:  # outside ComfyUI (unit tests): the registry only needs this shape

    class ProgressHandler:  # type: ignore[no-redef]
        def __init__(self, name: str) -> None:
            self.name = name
            self.enabled = True


HANDLER_NAME = "kikostats"
WRAPPED_MARK = "_kikostats_wrapped"
Emit = Callable[[str, dict], None]


def _guarded(method: Callable) -> Callable:
    """Turn any error in a callback into one warning per distinct error."""

    @functools.wraps(method)
    def wrapper(*args: Any, **kwargs: Any) -> None:
        try:
            method(*args, **kwargs)
        except Exception as error:
            warn_once(
                f"hook:{type(error).__name__}:{error}",
                "KikoStats per-node tracking error: %r",
                error,
            )

    return wrapper


class CudaPeak:
    """Peak torch CUDA memory since the last reset; None where CUDA is not in use."""

    def reset(self) -> None:
        cuda = self._cuda()
        if cuda is None:
            return
        try:
            for index in range(cuda.device_count()):
                cuda.reset_peak_memory_stats(index)
        except Exception as error:
            warn_once(
                f"vram:reset:{type(error).__name__}",
                "KikoStats could not reset peak VRAM: %s",
                error,
            )

    def peak(self) -> Optional[int]:
        cuda = self._cuda()
        if cuda is None:
            return None
        try:
            peaks = [
                int(cuda.max_memory_allocated(index))
                for index in range(cuda.device_count())
            ]
        except Exception as error:
            warn_once(
                f"vram:peak:{type(error).__name__}",
                "KikoStats could not read peak VRAM: %s",
                error,
            )
            return None
        return max(peaks) if peaks else None

    @staticmethod
    def _cuda() -> Optional[Any]:
        torch = optional_module("torch")
        if torch is None:
            return None
        try:
            # Never be the one to initialise CUDA: that would take VRAM on a --cpu run.
            in_use = torch.cuda.is_available() and torch.cuda.is_initialized()
        except Exception:
            return None
        return torch.cuda if in_use else None


class KikoStatsProgressHandler(ProgressHandler):
    """One per prompt. Translates ComfyUI's callbacks into tracker calls and events."""

    def __init__(self, tracker: Any, emit: Emit, vram: Any) -> None:
        super().__init__(HANDLER_NAME)
        self.registry: Optional[Any] = None
        self._tracker = tracker
        self._emit = emit
        self._vram = vram

    def set_registry(self, registry: Any) -> None:
        self.registry = registry

    @_guarded
    def start_handler(self, node_id: str, state: Any, prompt_id: str) -> None:
        if self._is_expansion_child(node_id):
            return
        node = self.registry.dynprompt.get_node(node_id)
        class_type = node.get("class_type") or "unknown"
        title = (node.get("_meta") or {}).get("title") or class_type
        self._vram.reset()
        self._tracker.node_start(
            prompt_id,
            node_id,
            display_node_id=node_id,
            class_type=class_type,
            title=title,
        )

    @_guarded
    def pending_handler(self, node_id: str, state: Any, prompt_id: str) -> None:
        if not self._is_expansion_child(node_id):
            self._tracker.node_pending(prompt_id, node_id)

    @_guarded
    def finish_handler(self, node_id: str, state: Any, prompt_id: str) -> None:
        if self._is_expansion_child(node_id):
            return
        record = self._tracker.node_finish(prompt_id, node_id, self._vram.peak())
        if record is not None:
            self._emit("kikostats.node", record)

    def update_handler(
        self,
        node_id: str,
        value: float,
        max_value: float,
        state: Any,
        prompt_id: str,
        image: Any = None,
    ) -> None:
        """Step progress within a node is not recorded."""

    @_guarded
    def reset(self) -> None:
        """ComfyUI calls this once when the prompt ends, however it ends."""
        if self.registry is None:
            return
        record = self._tracker.run_end(self.registry.prompt_id)
        if record is not None:
            self._emit("kikostats.run", record)

    def _is_expansion_child(self, node_id: str) -> bool:
        # Nodes a node creates at run time report their parent as the node to display.
        # The parent's own record already covers their time and memory.
        return self.registry.dynprompt.get_display_node_id(node_id) != node_id


def install(tracker: Any, emit: Emit) -> bool:
    """Attach a handler to every future prompt. False when this ComfyUI has no such seam."""
    try:
        execution = importlib.import_module("execution")
        progress = importlib.import_module("comfy_execution.progress")
        original = execution.reset_progress_state
        progress.progress_registries
    except Exception as error:
        warn_once(
            "hook:seam",
            "KikoStats: per-node stats are unavailable on this ComfyUI version (%r). "
            "Live hardware stats still work.",
            error,
        )
        return False
    if getattr(original, WRAPPED_MARK, False):
        return True

    @functools.wraps(original)
    def reset_progress_state(*args: Any, **kwargs: Any) -> Any:
        result = original(*args, **kwargs)
        prompt_id = args[0] if args else kwargs.get("prompt_id")
        _attach(progress, tracker, emit, prompt_id)
        return result

    setattr(reset_progress_state, WRAPPED_MARK, True)
    execution.reset_progress_state = reset_progress_state
    return True


@_guarded
def _attach(progress: Any, tracker: Any, emit: Emit, prompt_id: str) -> None:
    registry = progress.progress_registries[prompt_id]
    handler = KikoStatsProgressHandler(tracker, emit, CudaPeak())
    handler.set_registry(registry)
    started = tracker.run_start(prompt_id)
    registry.register_handler(handler)
    emit("kikostats.run_start", {"prompt_id": prompt_id, "started": started})
