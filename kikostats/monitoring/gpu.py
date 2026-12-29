"""Read GPU load once. All pynvml and torch access for monitoring is here, and guarded."""

import importlib
import threading
from typing import Any, Callable, Optional

from ..logs import warn_once

_lock = threading.Lock()
_state: dict = {"ready": False, "count": 0, "names": {}}


def reset() -> None:
    """Forget the NVML session and the cached device names. For tests."""
    with _lock:
        _state.update(ready=False, count=0, names={})


def optional_module(name: str) -> Optional[Any]:
    """Import a module that may be missing or broken; None when it cannot be imported."""
    try:
        return importlib.import_module(name)
    except Exception:
        return None


def read_gpus() -> list:
    """The `gpus` list of a Sample: one dict per GPU, [] when nothing can be read."""
    with _lock:
        pynvml = optional_module("pynvml")
        gpus = _read_nvml(pynvml) if pynvml is not None else []
        return gpus or _read_torch()


def nvml_available() -> bool:
    """True when pynvml is importable and NVML starts."""
    with _lock:
        pynvml = optional_module("pynvml")
        return pynvml is not None and _ensure_nvml(pynvml)


def cuda_available() -> bool:
    torch = optional_module("torch")
    return (
        bool(_attempt("cuda", lambda: torch.cuda.is_available()))
        if torch is not None
        else False
    )


def _attempt(what: str, call: Callable[[], Any]) -> Any:
    """Run one driver call; None, and one warning per kind of failure, when it raises."""
    try:
        return call()
    except Exception as error:
        warn_once(
            f"gpu:{what}:{type(error).__name__}",
            "KikoStats could not read %s: %s",
            what,
            error,
        )
        return None


def _ensure_nvml(pynvml: Any) -> bool:
    if not _state["ready"]:
        try:
            pynvml.nvmlInit()
        except Exception as error:
            warn_once(
                f"gpu:init:{type(error).__name__}",
                "KikoStats could not start NVML: %s",
                error,
            )
            return False
        _state["ready"] = True
    return True


def _read_nvml(pynvml: Any) -> list:
    if not _ensure_nvml(pynvml):
        # GPUs seen earlier stay on screen as unavailable until NVML comes back.
        return [_blank(index) for index in range(_state["count"])]
    count = _attempt("GPU count", pynvml.nvmlDeviceGetCount)
    if count is None:
        # The driver went away. Keep the blocks we knew about, and start NVML again next time.
        _state["ready"] = False
        return [_blank(index) for index in range(_state["count"])]
    _state["count"] = count
    return [_read_nvml_device(pynvml, index) for index in range(count)]


def _read_nvml_device(pynvml: Any, index: int) -> dict:
    handle = _attempt(f"GPU {index}", lambda: pynvml.nvmlDeviceGetHandleByIndex(index))
    if handle is None:
        return _blank(index)
    if index not in _state["names"]:
        name = _attempt("GPU name", lambda: pynvml.nvmlDeviceGetName(handle))
        if name is not None:
            _state["names"][index] = (
                name.decode(errors="replace") if isinstance(name, bytes) else str(name)
            )
    util = _attempt(
        "GPU utilisation", lambda: pynvml.nvmlDeviceGetUtilizationRates(handle).gpu
    )
    memory = _attempt("GPU memory", lambda: pynvml.nvmlDeviceGetMemoryInfo(handle))
    temp = _attempt(
        "GPU temperature",
        lambda: pynvml.nvmlDeviceGetTemperature(handle, pynvml.NVML_TEMPERATURE_GPU),
    )
    milliwatts = _attempt("GPU power", lambda: pynvml.nvmlDeviceGetPowerUsage(handle))
    return {
        **_blank(index),
        "util": None if util is None else float(util),
        "vram_used": None if memory is None else int(memory.used),
        "vram_total": None if memory is None else int(memory.total),
        "temp": None if temp is None else float(temp),
        "power": None if milliwatts is None else milliwatts / 1000.0,
    }


def _read_torch() -> list:
    """VRAM only, from torch, for machines without NVML."""
    torch = optional_module("torch")
    if torch is None:
        return []
    return _attempt("CUDA memory", lambda: _read_torch_devices(torch.cuda)) or []


def _read_torch_devices(cuda: Any) -> list:
    # Asking an untouched CUDA device for its memory would create a context on it,
    # so wait until ComfyUI has initialised CUDA itself.
    if not cuda.is_available() or not getattr(cuda, "is_initialized", lambda: True)():
        return []
    gpus = []
    for index in range(cuda.device_count()):
        free, total = cuda.mem_get_info(index)
        if index not in _state["names"]:
            _state["names"][index] = str(cuda.get_device_name(index))
        gpus.append(
            {**_blank(index), "vram_used": int(total - free), "vram_total": int(total)}
        )
    return gpus


def _blank(index: int) -> dict:
    return {
        "index": index,
        "name": _state["names"].get(index, f"GPU {index}"),
        "util": None,
        "vram_used": None,
        "vram_total": None,
        "temp": None,
        "power": None,
    }
