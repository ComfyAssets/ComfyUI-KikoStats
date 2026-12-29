"""Read CPU and RAM load once. All psutil access is here, and guarded."""

from typing import Any, Callable

from ..logs import warn_once
from .gpu import optional_module


def psutil_available() -> bool:
    return optional_module("psutil") is not None


def read_system() -> dict:
    """CPU percent and RAM bytes; each value is None when it cannot be read."""
    psutil = optional_module("psutil")
    if psutil is None:
        return {"cpu": None, "ram_used": None, "ram_total": None}
    cpu = _attempt("CPU load", lambda: float(psutil.cpu_percent(interval=None)))
    memory = _attempt("RAM", psutil.virtual_memory)
    return {
        "cpu": cpu,
        "ram_used": None if memory is None else int(memory.total - memory.available),
        "ram_total": None if memory is None else int(memory.total),
    }


def _attempt(what: str, call: Callable[[], Any]) -> Any:
    try:
        return call()
    except Exception as error:
        warn_once(
            f"system:{what}:{type(error).__name__}",
            "KikoStats could not read %s: %s",
            what,
            error,
        )
        return None
