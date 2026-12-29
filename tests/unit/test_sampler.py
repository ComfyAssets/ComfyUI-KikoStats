import threading
import time

import pytest

from kikostats.monitoring import sampler as sampler_module
from kikostats.monitoring.sampler import Sampler

GPU = {
    "index": 0,
    "name": "RTX 4090",
    "util": 75.0,
    "vram_used": 10,
    "vram_total": 24,
    "temp": 71.0,
    "power": 310.0,
}
SYSTEM = {"cpu": 12.5, "ram_used": 24_000, "ram_total": 64_000}


@pytest.fixture
def readers(monkeypatch):
    """Replace the hardware readers; returns the list to swap behaviours in."""
    monkeypatch.setattr(sampler_module, "read_gpus", lambda: [dict(GPU)])
    monkeypatch.setattr(sampler_module, "read_system", lambda: dict(SYSTEM))
    return monkeypatch


def sampler_threads():
    return [t for t in threading.enumerate() if t.name == "kikostats-sampler"]


def test_sample_once_builds_wire_shape_and_emits(readers):
    emitted = []
    sampler = Sampler(emitted.append, clock=lambda: 1700000000.5)

    sample = sampler.sample_once()

    assert sample == {
        "t": 1700000000.5,
        "cpu": 12.5,
        "ram_used": 24_000,
        "ram_total": 64_000,
        "gpus": [GPU],
    }
    assert emitted == [sample]
    assert sampler.snapshot() == [sample]


def test_buffer_keeps_only_last_120(readers):
    ticks = iter(range(1000))
    sampler = Sampler(lambda sample: None, clock=lambda: float(next(ticks)))

    for _ in range(130):
        sampler.sample_once()

    snapshot = sampler.snapshot()
    assert len(snapshot) == 120
    assert snapshot[0]["t"] == 10.0  # oldest first
    assert snapshot[-1]["t"] == 129.0


def test_set_interval_clamps_to_half_and_five_seconds(readers):
    sampler = Sampler(lambda sample: None)

    assert sampler.set_interval(0.1) == 0.5
    assert sampler.interval == 0.5
    assert sampler.set_interval(9) == 5.0
    assert sampler.set_interval(2) == 2.0


def test_set_interval_ignores_values_that_are_not_finite(readers):
    sampler = Sampler(lambda sample: None, interval=2.0)

    assert sampler.set_interval(float("nan")) == 2.0
    assert sampler.set_interval(float("inf")) == 2.0


def test_constructor_interval_is_clamped(readers):
    assert Sampler(lambda sample: None, interval=0.01).interval == 0.5


def test_reader_exception_does_not_stop_sampling(readers):
    calls = []

    def flaky():
        calls.append(1)
        if len(calls) == 1:
            raise RuntimeError("driver hiccup")
        return [dict(GPU)]

    readers.setattr(sampler_module, "read_gpus", flaky)
    sampler = Sampler(lambda sample: None)

    first = sampler.sample_once()
    second = sampler.sample_once()

    assert first["gpus"] == []
    assert first["cpu"] == 12.5
    assert second["gpus"] == [GPU]


def test_system_reader_exception_gives_nulls(readers):
    def boom():
        raise RuntimeError("psutil hiccup")

    readers.setattr(sampler_module, "read_system", boom)

    sample = Sampler(lambda sample: None).sample_once()

    assert (sample["cpu"], sample["ram_used"], sample["ram_total"]) == (
        None,
        None,
        None,
    )
    assert sample["gpus"] == [GPU]


def test_emit_exception_does_not_stop_sampling(readers):
    def emit(sample):
        raise ConnectionError("no clients")

    sampler = Sampler(emit)

    sampler.sample_once()
    sampler.sample_once()

    assert len(sampler.snapshot()) == 2


def test_start_is_idempotent_and_stop_joins(readers):
    emitted = []
    sampler = Sampler(emitted.append, interval=5.0)
    try:
        sampler.start()
        sampler.start()
        assert len(sampler_threads()) == 1
        deadline = time.time() + 2
        while not emitted and time.time() < deadline:
            time.sleep(0.01)
        assert emitted, "the thread samples as soon as it starts"
    finally:
        began = time.time()
        sampler.stop()
    assert time.time() - began < 2
    assert sampler_threads() == []


def test_sampler_can_be_started_again_after_stop(readers):
    sampler = Sampler(lambda sample: None, interval=5.0)
    try:
        sampler.start()
        sampler.stop()
        sampler.start()
        assert len(sampler_threads()) == 1
    finally:
        sampler.stop()


def test_set_interval_wakes_the_thread(readers):
    emitted = []
    sampler = Sampler(emitted.append, interval=5.0)
    try:
        sampler.start()
        deadline = time.time() + 2
        while len(emitted) < 1 and time.time() < deadline:
            time.sleep(0.01)
        sampler.set_interval(0.5)
        deadline = time.time() + 2
        while len(emitted) < 2 and time.time() < deadline:
            time.sleep(0.01)
        assert (
            len(emitted) >= 2
        ), "a new interval applies without waiting out the old one"
    finally:
        sampler.stop()


def test_snapshot_is_a_copy(readers):
    sampler = Sampler(lambda sample: None)
    sampler.sample_once()

    snapshot = sampler.snapshot()
    snapshot[0]["gpus"][0]["util"] = -1
    snapshot.clear()

    assert sampler.snapshot()[0]["gpus"][0]["util"] == 75.0


def test_latest_is_none_before_the_first_sample(readers):
    sampler = Sampler(lambda sample: None)

    assert sampler.latest() is None
    sample = sampler.sample_once()
    assert sampler.latest() == sample


def test_set_interval_rejects_a_boolean(readers):
    sampler = Sampler(lambda sample: None, interval=2.0)

    assert sampler.set_interval(True) == 2.0
    assert sampler.interval == 2.0
