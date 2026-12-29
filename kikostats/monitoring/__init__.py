"""Hardware readers: what this machine can report, and the current readings."""

from .gpu import cuda_available, nvml_available, read_gpus
from .system import psutil_available, read_system

__all__ = ["capabilities", "read_gpus", "read_system"]


def capabilities() -> dict:
    """Which sources of readings exist on this machine."""
    return {
        "nvml": nvml_available(),
        "psutil": psutil_available(),
        "cuda": cuda_available(),
    }
