"""KikoStats: always-on hardware and per-node run statistics for ComfyUI."""

from typing import Any

from . import runtime
from .nodes import NODE_CLASS_MAPPINGS, NODE_DISPLAY_NAME_MAPPINGS

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "setup"]


def setup(prompt_server: Any) -> None:
    """Start KikoStats on a ComfyUI PromptServer. Safe to call twice."""
    runtime.start(prompt_server)
