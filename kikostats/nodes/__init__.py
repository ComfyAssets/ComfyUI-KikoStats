"""ComfyUI node registration."""

from .resource_monitor import ResourceMonitorNode

NODE_CLASS_MAPPINGS = {"ResourceMonitor": ResourceMonitorNode}
NODE_DISPLAY_NAME_MAPPINGS = {"ResourceMonitor": "Resource Monitor"}
