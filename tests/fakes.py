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
        nvmlDeviceGetMemoryInfo=lambda h: SimpleNamespace(used=h["used"], total=h["total"]),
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
        max_memory_allocated=lambda: peak,
    )

    def reset_peak_memory_stats():
        cuda.reset_calls += 1

    cuda.reset_peak_memory_stats = reset_peak_memory_stats
    return SimpleNamespace(cuda=cuda)
