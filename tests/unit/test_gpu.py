import logging

from fakes import make_pynvml, make_torch

from kikostats.monitoring import capabilities
from kikostats.monitoring.gpu import read_gpus

GIB = 1024**3
TWO_DEVICES = [
    {
        "name": "RTX 4090",
        "util": 75,
        "used": 18 * GIB,
        "total": 24 * GIB,
        "temp": 71,
        "power_mw": 310000,
    },
    {
        "name": b"RTX 3060",
        "util": 5,
        "used": 1 * GIB,
        "total": 12 * GIB,
        "temp": 40,
        "power_mw": 20000,
    },
]


def boom(*args, **kwargs):
    raise RuntimeError("driver said no")


def test_read_gpus_reports_each_nvidia_device(modules):
    modules(pynvml=make_pynvml(TWO_DEVICES), torch=None)

    gpus = read_gpus()

    assert gpus == [
        {
            "index": 0,
            "name": "RTX 4090",
            "util": 75.0,
            "vram_used": 18 * GIB,
            "vram_total": 24 * GIB,
            "temp": 71.0,
            "power": 310.0,
        },
        {
            "index": 1,
            "name": "RTX 3060",
            "util": 5.0,
            "vram_used": 1 * GIB,
            "vram_total": 12 * GIB,
            "temp": 40.0,
            "power": 20.0,
        },
    ]


def test_read_gpus_field_error_becomes_none(modules):
    modules(
        pynvml=make_pynvml(TWO_DEVICES[:1], nvmlDeviceGetPowerUsage=boom), torch=None
    )

    (gpu,) = read_gpus()

    assert gpu["power"] is None
    assert gpu["util"] == 75.0
    assert gpu["vram_used"] == 18 * GIB
    assert gpu["temp"] == 71.0


def test_read_gpus_without_pynvml_uses_torch_vram(modules):
    modules(pynvml=None, torch=make_torch(devices=((1_000, 8_000),)))

    gpus = read_gpus()

    assert gpus == [
        {
            "index": 0,
            "name": "Fake CUDA 0",
            "util": None,
            "vram_used": 7_000,
            "vram_total": 8_000,
            "temp": None,
            "power": None,
        }
    ]


def test_read_gpus_does_not_touch_cuda_before_comfyui_initialised_it(modules):
    modules(pynvml=None, torch=make_torch(initialized=False))

    assert read_gpus() == []


def test_read_gpus_no_gpu_returns_empty_list(modules):
    modules(pynvml=None, torch=None)

    assert read_gpus() == []


def test_read_gpus_torch_without_cuda_returns_empty_list(modules):
    modules(pynvml=None, torch=make_torch(available=False))

    assert read_gpus() == []


def test_read_gpus_nvml_init_failure_is_retried_later(modules):
    calls = []

    def flaky_init():
        calls.append(1)
        if len(calls) == 1:
            raise RuntimeError("NVML not ready")

    modules(pynvml=make_pynvml(TWO_DEVICES, nvmlInit=flaky_init), torch=None)

    first = read_gpus()
    second = read_gpus()

    assert first == []
    assert [gpu["index"] for gpu in second] == [0, 1]


def test_read_gpus_initialises_nvml_once(modules):
    fake = make_pynvml(TWO_DEVICES)
    modules(pynvml=fake, torch=None)

    read_gpus()
    read_gpus()

    assert fake.init_calls == 1


def test_read_gpus_device_lost_mid_session_shows_block_unavailable(modules):
    fake = make_pynvml(TWO_DEVICES)
    modules(pynvml=fake, torch=None)
    read_gpus()
    healthy = fake.nvmlDeviceGetHandleByIndex

    def lost(index):
        if index == 1:
            raise RuntimeError("GPU is lost")
        return healthy(index)

    fake.nvmlDeviceGetHandleByIndex = lost

    gpus = read_gpus()

    assert gpus[0]["util"] == 75.0
    assert gpus[1] == {
        "index": 1,
        "name": "RTX 3060",
        "util": None,
        "vram_used": None,
        "vram_total": None,
        "temp": None,
        "power": None,
    }


def test_read_gpus_driver_gone_mid_session_keeps_blocks_and_reinitialises(modules):
    fake = make_pynvml(TWO_DEVICES)
    modules(pynvml=fake, torch=None)
    read_gpus()
    fake.nvmlDeviceGetCount = boom

    during = read_gpus()
    fake.nvmlDeviceGetCount = lambda: 2
    after = read_gpus()

    assert [gpu["util"] for gpu in during] == [None, None]
    assert [gpu["name"] for gpu in during] == ["RTX 4090", "RTX 3060"]
    assert [gpu["util"] for gpu in after] == [75.0, 5.0]
    assert fake.init_calls == 2


def test_read_gpus_logs_a_repeating_error_once(modules, caplog):
    modules(
        pynvml=make_pynvml(TWO_DEVICES[:1], nvmlDeviceGetPowerUsage=boom), torch=None
    )

    with caplog.at_level(logging.WARNING, logger="kikostats"):
        read_gpus()
        read_gpus()

    assert len([r for r in caplog.records if "power" in r.getMessage()]) == 1


def test_capabilities_reflect_available_libraries(modules):
    modules(
        pynvml=make_pynvml(TWO_DEVICES), psutil=None, torch=make_torch(available=True)
    )
    assert capabilities() == {"nvml": True, "psutil": False, "cuda": True}

    modules(pynvml=None, psutil=object(), torch=None)
    assert capabilities() == {"nvml": False, "psutil": True, "cuda": False}


def test_capabilities_nvml_false_when_init_fails(modules):
    modules(pynvml=make_pynvml(TWO_DEVICES, nvmlInit=boom), psutil=None, torch=None)

    assert capabilities()["nvml"] is False


def test_read_gpus_keeps_known_blocks_while_nvml_will_not_restart(modules):
    fake = make_pynvml(TWO_DEVICES)
    modules(pynvml=fake, torch=None)
    read_gpus()
    fake.nvmlDeviceGetCount = boom
    read_gpus()  # the driver goes away; NVML is restarted on the next read
    fake.nvmlInit = boom

    gpus = read_gpus()

    assert [(gpu["index"], gpu["name"], gpu["util"]) for gpu in gpus] == [
        (0, "RTX 4090", None),
        (1, "RTX 3060", None),
    ]
