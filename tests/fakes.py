"""Stand-ins for pynvml and torch."""

from types import SimpleNamespace


class FakeNvmlError(Exception):
    pass


def make_pynvml(devices, **overrides):
    """A stand-in for the pynvml module. `devices` is a list of dicts with
    name, util, used, total, temp and power_mw."""

    def handle(index):
        return devices[index]

    module = SimpleNamespace(
        NVML_TEMPERATURE_GPU=0,
        NVMLError=FakeNvmlError,
        init_calls=0,
        nvmlDeviceGetCount=lambda: len(devices),
        nvmlDeviceGetHandleByIndex=handle,
        nvmlDeviceGetName=lambda h: h["name"],
        nvmlDeviceGetUtilizationRates=lambda h: SimpleNamespace(gpu=h["util"]),
        nvmlDeviceGetMemoryInfo=lambda h: SimpleNamespace(
            used=h["used"], total=h["total"]
        ),
        nvmlDeviceGetTemperature=lambda h, sensor: h["temp"],
        nvmlDeviceGetPowerUsage=lambda h: h["power_mw"],
    )

    def init():
        module.init_calls += 1

    module.nvmlInit = init
    for name, value in overrides.items():
        setattr(module, name, value)
    return module


def make_torch(available=True, initialized=True, devices=((1_000, 8_000),), peak=0):
    """A stand-in for torch. `devices` is a sequence of (free, total) bytes."""
    cuda = SimpleNamespace(
        is_available=lambda: available,
        is_initialized=lambda: initialized,
        device_count=lambda: len(devices),
        mem_get_info=lambda index=0: devices[index],
        get_device_name=lambda index=0: f"Fake CUDA {index}",
        reset_calls=0,
        max_memory_allocated=lambda index=0: peak,
    )

    def reset_peak_memory_stats(index=0):
        cuda.reset_calls += 1

    cuda.reset_peak_memory_stats = reset_peak_memory_stats
    return SimpleNamespace(cuda=cuda)


class FakeDynPrompt:
    """The part of ComfyUI's DynamicPrompt the hook reads."""

    def __init__(self, nodes, display=None):
        self.nodes = nodes
        self.display = display or {}

    def get_node(self, node_id):
        return self.nodes[node_id]

    def get_display_node_id(self, node_id):
        return self.display.get(node_id, node_id)


class FakeRegistry:
    """The part of ComfyUI's ProgressRegistry the hook uses."""

    def __init__(self, prompt_id, dynprompt, client_id=None):
        self.prompt_id = prompt_id
        self.dynprompt = dynprompt
        self.client_id = client_id
        self.handlers = {}

    def register_handler(self, handler):
        self.handlers[handler.name] = handler


def make_comfy_modules():
    """Fake `execution` and `comfy_execution.progress`, shaped like ComfyUI 42fcf290."""
    progress = SimpleNamespace(progress_registries={})

    def reset_progress_state(prompt_id, dynprompt, client_id=None):
        progress.progress_registries[prompt_id] = FakeRegistry(
            prompt_id, dynprompt, client_id
        )

    progress.reset_progress_state = reset_progress_state
    execution = SimpleNamespace(reset_progress_state=reset_progress_state)
    package = SimpleNamespace(progress=progress)
    return {
        "execution": execution,
        "comfy_execution": package,
        "comfy_execution.progress": progress,
    }


class FakePromptServer:
    """The part of ComfyUI's PromptServer that KikoStats uses."""

    def __init__(self):
        from aiohttp import web

        self.routes = web.RouteTableDef()
        self.sent = []

    def send_sync(self, event, data, sid=None):
        self.sent.append((event, data, sid))
