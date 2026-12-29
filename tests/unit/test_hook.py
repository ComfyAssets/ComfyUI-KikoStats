import logging

import pytest
from fakes import FakeDynPrompt, FakeRegistry, make_comfy_modules, make_torch

from kikostats.execution.hook import CudaPeak, KikoStatsProgressHandler, install
from kikostats.execution.tracker import RunTracker

NODES = {
    "2": {"class_type": "KSampler", "inputs": {}, "_meta": {"title": "My Sampler"}},
    "3": {"class_type": "VAEDecode", "inputs": {}},
    "4:2": {"class_type": "KSampler", "inputs": {}, "_meta": {"title": "Inner"}},
    "12": {"class_type": "Expander", "inputs": {}, "_meta": {"title": "Expander"}},
    "12.0.0.1": {"class_type": "KSampler", "inputs": {}},
}
DISPLAY = {"12.0.0.1": "12"}


class FakeVram:
    def __init__(self, peak=None):
        self.value = peak
        self.resets = 0

    def reset(self):
        self.resets += 1

    def peak(self):
        return self.value


class Clock:
    now = 0.0

    def __call__(self):
        return self.now


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def tracker(clock):
    return RunTracker(clock=clock, wall=lambda: 1700000000.0)


@pytest.fixture
def events():
    return []


def make_handler(tracker, events, vram=None, prompt_id="p"):
    handler = KikoStatsProgressHandler(
        tracker,
        lambda event, payload: events.append((event, payload)),
        vram or FakeVram(),
    )
    handler.set_registry(FakeRegistry(prompt_id, FakeDynPrompt(NODES, DISPLAY)))
    tracker.run_start(prompt_id)
    return handler


def test_handler_is_named_kikostats_and_enabled(tracker, events):
    handler = make_handler(tracker, events)

    assert (handler.name, handler.enabled) == ("kikostats", True)


def test_executed_node_emits_node_event_with_metadata(tracker, events, clock):
    vram = FakeVram(peak=9_800)
    handler = make_handler(tracker, events, vram)

    handler.start_handler("2", {}, "p")
    clock.now = 1.5
    handler.finish_handler("2", {}, "p")

    assert events == [
        (
            "kikostats.node",
            {
                "prompt_id": "p",
                "node_id": "2",
                "display_node_id": "2",
                "class_type": "KSampler",
                "title": "My Sampler",
                "ms": 1500,
                "vram_peak": 9_800,
            },
        )
    ]
    assert vram.resets == 1


def test_title_falls_back_to_class_type(tracker, events):
    handler = make_handler(tracker, events)

    handler.start_handler("3", {}, "p")
    handler.finish_handler("3", {}, "p")

    assert events[0][1]["title"] == "VAEDecode"


def test_cached_node_emits_nothing(tracker, events):
    handler = make_handler(tracker, events)

    handler.finish_handler(
        "3", {}, "p"
    )  # ComfyUI finishes a cached output node without starting it

    assert events == []


def test_pending_pauses_the_node_clock(tracker, events, clock):
    handler = make_handler(tracker, events)

    handler.start_handler("2", {}, "p")
    clock.now = 1
    handler.pending_handler("2", {}, "p")
    clock.now = 5
    handler.start_handler("2", {}, "p")
    clock.now = 6
    handler.finish_handler("2", {}, "p")

    assert events[0][1]["ms"] == 2000


def test_reset_emits_run_event_once(tracker, events, clock):
    handler = make_handler(tracker, events)
    handler.start_handler("2", {}, "p")
    clock.now = 2
    handler.finish_handler("2", {}, "p")
    events.clear()

    handler.reset()
    handler.reset()

    assert [event for event, _ in events] == ["kikostats.run"]
    assert events[0][1]["prompt_id"] == "p"
    assert [node["node_id"] for node in events[0][1]["nodes"]] == ["2"]


def test_reset_after_error_mid_node_still_closes_the_run(tracker, events):
    handler = make_handler(tracker, events)
    handler.start_handler("2", {}, "p")  # the node raises: ComfyUI sends no finish

    handler.reset()

    assert events == [
        (
            "kikostats.run",
            {
                "prompt_id": "p",
                "started": 1700000000.0,
                "ms": 0,
                "vram_peak": None,
                "nodes": [],
            },
        )
    ]


def test_expansion_child_is_skipped_and_does_not_reset_vram(tracker, events, clock):
    vram = FakeVram(peak=500)
    handler = make_handler(tracker, events, vram)

    handler.start_handler("12", {}, "p")
    handler.start_handler("12.0.0.1", {}, "p")
    handler.pending_handler("12.0.0.1", {}, "p")
    clock.now = 3
    handler.finish_handler("12.0.0.1", {}, "p")
    handler.finish_handler("12", {}, "p")

    assert vram.resets == 1
    assert [payload["node_id"] for _, payload in events] == ["12"]
    assert events[0][1]["ms"] == 3000


def test_subgraph_node_is_tracked_under_its_own_id(tracker, events):
    handler = make_handler(tracker, events)

    handler.start_handler("4:2", {}, "p")
    handler.finish_handler("4:2", {}, "p")

    assert (events[0][1]["node_id"], events[0][1]["display_node_id"]) == ("4:2", "4:2")


def test_update_handler_does_nothing(tracker, events):
    handler = make_handler(tracker, events)

    handler.update_handler("2", 1, 10, {}, "p", None)

    assert events == []


def test_handler_swallows_tracker_errors(events, caplog):
    class BrokenTracker:
        def __getattr__(self, name):
            def boom(*args, **kwargs):
                raise RuntimeError("tracker is broken")

            return boom

    handler = KikoStatsProgressHandler(
        BrokenTracker(), lambda event, payload: events.append(event), FakeVram()
    )
    handler.set_registry(FakeRegistry("p", FakeDynPrompt(NODES, DISPLAY)))

    with caplog.at_level(logging.WARNING, logger="kikostats"):
        handler.start_handler("2", {}, "p")
        handler.pending_handler("2", {}, "p")
        handler.finish_handler("2", {}, "p")
        handler.reset()

    assert events == []
    assert len(caplog.records) == 1


def test_emit_error_is_swallowed(tracker, caplog):
    def emit(event, payload):
        raise ConnectionError("socket closed")

    handler = KikoStatsProgressHandler(tracker, emit, FakeVram())
    handler.set_registry(FakeRegistry("p", FakeDynPrompt(NODES, DISPLAY)))
    tracker.run_start("p")

    with caplog.at_level(logging.WARNING, logger="kikostats"):
        handler.start_handler("2", {}, "p")
        handler.finish_handler("2", {}, "p")
        handler.reset()

    assert len(caplog.records) == 1
    assert [run["prompt_id"] for run in tracker.runs()] == ["p"]


def test_unknown_node_is_swallowed(tracker, events):
    handler = make_handler(tracker, events)

    handler.start_handler("not-in-prompt", {}, "p")
    handler.finish_handler("not-in-prompt", {}, "p")

    assert events == []


def test_reset_without_a_registry_does_nothing(tracker, events):
    handler = KikoStatsProgressHandler(
        tracker, lambda event, payload: events.append(event), FakeVram()
    )

    handler.reset()

    assert events == []


def test_install_registers_handler_on_every_new_registry(modules, tracker, events):
    comfy = make_comfy_modules()
    modules(**comfy, torch=None)
    emit = lambda event, payload: events.append((event, payload))  # noqa: E731

    assert install(tracker, emit) is True
    comfy["execution"].reset_progress_state("p1", FakeDynPrompt(NODES), "client")
    comfy["execution"].reset_progress_state("p2", FakeDynPrompt(NODES))

    registries = comfy["comfy_execution.progress"].progress_registries
    first, second = (
        registries["p1"].handlers["kikostats"],
        registries["p2"].handlers["kikostats"],
    )
    assert registries["p1"].client_id == "client"
    assert first is not second
    assert first.registry is registries["p1"]
    assert events == [
        ("kikostats.run_start", {"prompt_id": "p1", "started": 1700000000.0}),
        ("kikostats.run_start", {"prompt_id": "p2", "started": 1700000000.0}),
    ]


def test_installed_handler_records_a_run_end_to_end(modules, tracker, events, clock):
    comfy = make_comfy_modules()
    modules(**comfy, torch=None)
    install(tracker, lambda event, payload: events.append(event))
    comfy["execution"].reset_progress_state("p1", FakeDynPrompt(NODES))
    handler = (
        comfy["comfy_execution.progress"]
        .progress_registries["p1"]
        .handlers["kikostats"]
    )

    handler.start_handler("2", {}, "p1")
    clock.now = 1
    handler.finish_handler("2", {}, "p1")
    handler.reset()

    assert events == ["kikostats.run_start", "kikostats.node", "kikostats.run"]
    assert tracker.runs()[0]["nodes"][0]["vram_peak"] is None


def test_install_twice_wraps_once(modules, tracker, events):
    comfy = make_comfy_modules()
    modules(**comfy, torch=None)
    emit = lambda event, payload: events.append(event)  # noqa: E731

    assert install(tracker, emit) is True
    wrapped = comfy["execution"].reset_progress_state
    assert install(tracker, emit) is True

    assert comfy["execution"].reset_progress_state is wrapped
    comfy["execution"].reset_progress_state("p1", FakeDynPrompt(NODES))
    assert events == ["kikostats.run_start"]


def test_install_returns_false_when_seam_missing(modules, tracker, caplog):
    comfy = make_comfy_modules()
    del comfy["execution"].reset_progress_state
    modules(**comfy)

    with caplog.at_level(logging.WARNING, logger="kikostats"):
        assert install(tracker, lambda event, payload: None) is False
        assert install(tracker, lambda event, payload: None) is False

    assert len(caplog.records) == 1


def test_install_returns_false_when_registries_missing(modules, tracker):
    comfy = make_comfy_modules()
    del comfy["comfy_execution.progress"].progress_registries
    modules(**comfy)

    assert install(tracker, lambda event, payload: None) is False


def test_install_returns_false_without_comfyui(modules, tracker):
    modules(execution=None)

    assert install(tracker, lambda event, payload: None) is False


def test_wrapper_never_breaks_the_prompt(modules, events):
    comfy = make_comfy_modules()
    modules(**comfy, torch=None)

    class BrokenTracker:
        def run_start(self, prompt_id):
            raise RuntimeError("tracker is broken")

    install(BrokenTracker(), lambda event, payload: events.append(event))
    comfy["execution"].reset_progress_state("p1", FakeDynPrompt(NODES))

    assert "p1" in comfy["comfy_execution.progress"].progress_registries
    assert events == []


def test_wrapper_passes_arguments_through_unchanged(modules, tracker):
    comfy = make_comfy_modules()
    seen = []
    original = comfy["execution"].reset_progress_state

    def recording(*args, **kwargs):
        seen.append((args, kwargs))
        return original(*args, **kwargs)

    comfy["execution"].reset_progress_state = recording
    modules(**comfy, torch=None)
    install(tracker, lambda event, payload: None)
    dynprompt = FakeDynPrompt(NODES)

    comfy["execution"].reset_progress_state("p1", dynprompt, client_id="c")

    assert seen == [(("p1", dynprompt), {"client_id": "c"})]


def test_cuda_peak_is_none_without_cuda(modules):
    modules(torch=None)
    vram = CudaPeak()
    vram.reset()
    assert vram.peak() is None

    modules(torch=make_torch(available=False))
    vram.reset()
    assert vram.peak() is None


def test_cuda_peak_leaves_an_uninitialised_cuda_alone(modules):
    torch = make_torch(initialized=False, peak=123)
    modules(torch=torch)
    vram = CudaPeak()

    vram.reset()

    assert vram.peak() is None
    assert torch.cuda.reset_calls == 0


def test_cuda_peak_resets_and_reads_the_largest_device_peak(modules):
    torch = make_torch(devices=((1, 8), (1, 8)))
    torch.cuda.max_memory_allocated = lambda index=0: {0: 100, 1: 700}[index]
    modules(torch=torch)
    vram = CudaPeak()

    vram.reset()

    assert torch.cuda.reset_calls == 2
    assert vram.peak() == 700


def test_cuda_peak_swallows_driver_errors(modules):
    torch = make_torch()

    def boom(*args):
        raise RuntimeError("CUDA error")

    torch.cuda.reset_peak_memory_stats = boom
    torch.cuda.max_memory_allocated = boom
    modules(torch=torch)
    vram = CudaPeak()

    vram.reset()

    assert vram.peak() is None
