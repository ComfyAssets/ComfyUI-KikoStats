"""The Resource Monitor node. Kept so workflows saved with KikoStats 0.1 still load."""

import json
from typing import Any

from .. import runtime

NULL_SAMPLE = {"t": None, "cpu": None, "ram_used": None, "ram_total": None, "gpus": []}


class ResourceMonitorNode:
    """Outputs the latest hardware sample as JSON. Stats show without it; it is optional."""

    CATEGORY = "🫶 ComfyAssets/🛠️ Utils"
    RETURN_TYPES = ("STRING", "STRING")
    RETURN_NAMES = ("stats", "json_data")
    FUNCTION = "monitor_resources"

    @classmethod
    def INPUT_TYPES(cls) -> dict:
        return {"required": {}, "optional": {}}

    @classmethod
    def IS_CHANGED(cls, **kwargs: Any) -> float:
        # NaN never equals itself, so ComfyUI runs the node again on every queue.
        return float("nan")

    def monitor_resources(self, **kwargs: Any) -> tuple:
        """Returns ("", latest sample as JSON). `stats` stays empty, as it was in 0.1."""
        instance = runtime.current()
        sample = instance.sampler.latest() if instance is not None else None
        return "", json.dumps(sample if sample is not None else NULL_SAMPLE)
