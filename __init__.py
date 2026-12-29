"""ComfyUI-KikoStats custom node entry point."""

import logging

WEB_DIRECTORY = "./web"
NODE_CLASS_MAPPINGS: dict = {}
NODE_DISPLAY_NAME_MAPPINGS: dict = {}

# ComfyUI imports this file as a package. pytest also imports it, as a stray module,
# because it sits in the test root; there is nothing to register in that case.
if __package__:
    from .kikostats import NODE_CLASS_MAPPINGS, NODE_DISPLAY_NAME_MAPPINGS, setup

    try:
        from server import PromptServer

        setup(PromptServer.instance)
    except Exception:
        # The node still registers; ComfyUI must never fail to start because of KikoStats.
        logging.getLogger("kikostats").exception(
            "KikoStats could not start; stats are unavailable"
        )

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
