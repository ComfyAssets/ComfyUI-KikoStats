import pytest

from kikostats.execution.tracker import RunTracker


class Clock:
    def __init__(self, now=0.0):
        self.now = now

    def __call__(self):
        return self.now


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def tracker(clock):
    return RunTracker(clock=clock, wall=lambda: 1700000000.0)


def start(tracker, prompt_id, node_id, title=None, class_type="KSampler", display=None):
    tracker.node_start(
        prompt_id,
        node_id,
        display_node_id=display or node_id,
        class_type=class_type,
        title=title or class_type,
    )


def test_run_start_returns_the_wall_clock_start(tracker):
    assert tracker.run_start("a") == 1700000000.0


def test_node_record_has_elapsed_ms_and_metadata(tracker, clock):
    tracker.run_start("a")
    tracker.node_start(
        "a", "4:2", display_node_id="4:2", class_type="KSampler", title="My Sampler"
    )
    clock.now = 1.2345

    record = tracker.node_finish("a", "4:2", 9_800)

    assert record == {
        "prompt_id": "a",
        "node_id": "4:2",
        "display_node_id": "4:2",
        "class_type": "KSampler",
        "title": "My Sampler",
        "ms": 1234,
        "vram_peak": 9_800,
    }


def test_pending_pauses_the_clock(tracker, clock):
    tracker.run_start("a")
    start(tracker, "a", "6")
    clock.now = 1
    tracker.node_pending("a", "6")
    clock.now = 5
    start(tracker, "a", "6")
    clock.now = 6

    assert tracker.node_finish("a", "6", None)["ms"] == 2000


def test_pending_for_a_node_that_is_not_running_is_ignored(tracker, clock):
    tracker.run_start("a")
    tracker.node_pending("a", "never-started")
    start(tracker, "a", "6")
    clock.now = 1
    tracker.node_pending("a", "6")
    clock.now = 2
    tracker.node_pending("a", "6")
    clock.now = 3

    assert tracker.node_finish("a", "6", None)["ms"] == 1000


def test_finish_without_start_is_ignored(tracker):
    tracker.run_start("a")

    assert tracker.node_finish("a", "3", None) is None
    assert tracker.run_end("a")["nodes"] == []


def test_run_record_has_no_cached_count(tracker):
    tracker.run_start("a")

    assert set(tracker.run_end("a")) == {
        "prompt_id",
        "started",
        "ms",
        "vram_peak",
        "nodes",
    }


def test_run_record_totals(tracker, clock):
    clock.now = 10
    tracker.run_start("a")
    start(tracker, "a", "1")
    clock.now = 11
    first = tracker.node_finish("a", "1", 100)
    start(tracker, "a", "2")
    clock.now = 14
    second = tracker.node_finish("a", "2", 900)
    start(tracker, "a", "3")
    clock.now = 15
    third = tracker.node_finish("a", "3", None)
    clock.now = 15.5

    run = tracker.run_end("a")

    assert run == {
        "prompt_id": "a",
        "started": 1700000000.0,
        "ms": 5500,
        "vram_peak": 900,
        "nodes": [first, second, third],
    }


def test_run_vram_peak_is_none_when_no_node_reported_one(tracker):
    tracker.run_start("a")
    start(tracker, "a", "1")
    tracker.node_finish("a", "1", None)

    assert tracker.run_end("a")["vram_peak"] is None


def test_two_prompts_do_not_mix(tracker, clock):
    tracker.run_start("a")
    start(tracker, "a", "1", title="in a")
    clock.now = 1
    tracker.run_start("b")
    start(tracker, "b", "1", title="in b")
    clock.now = 3
    record_a = tracker.node_finish("a", "1", 10)
    clock.now = 4
    record_b = tracker.node_finish("b", "1", 20)
    run_a = tracker.run_end("a")
    clock.now = 6
    run_b = tracker.run_end("b")

    assert (record_a["ms"], record_a["title"], record_a["prompt_id"]) == (
        3000,
        "in a",
        "a",
    )
    assert (record_b["ms"], record_b["title"], record_b["prompt_id"]) == (
        3000,
        "in b",
        "b",
    )
    assert (run_a["ms"], run_a["nodes"], run_a["vram_peak"]) == (4000, [record_a], 10)
    assert (run_b["ms"], run_b["nodes"], run_b["vram_peak"]) == (5000, [record_b], 20)


def test_run_end_closes_nodes_left_running(tracker, clock):
    tracker.run_start("a")
    start(tracker, "a", "1")
    clock.now = 1
    finished = tracker.node_finish("a", "1", None)
    start(tracker, "a", "8")
    clock.now = 2

    run = tracker.run_end("a")

    assert run["nodes"] == [finished]
    assert tracker.node_finish("a", "8", None) is None


def test_run_end_twice_returns_none_second_time(tracker):
    tracker.run_start("a")

    assert tracker.run_end("a") is not None
    assert tracker.run_end("a") is None


def test_run_end_for_unknown_prompt_returns_none(tracker):
    assert tracker.run_end("nope") is None


def test_node_calls_for_unknown_prompt_are_ignored(tracker):
    start(tracker, "nope", "1")
    tracker.node_pending("nope", "1")

    assert tracker.node_finish("nope", "1", None) is None
    assert tracker.runs() == []


def test_same_node_executed_twice_in_one_run_accumulates(tracker, clock):
    tracker.run_start("a")
    start(tracker, "a", "1")
    clock.now = 1
    tracker.node_finish("a", "1", 500)
    start(tracker, "a", "2")
    clock.now = 2
    tracker.node_finish("a", "2", None)
    start(tracker, "a", "1")
    clock.now = 4

    again = tracker.node_finish("a", "1", 300)
    run = tracker.run_end("a")

    assert (again["ms"], again["vram_peak"]) == (3000, 500)
    assert [(n["node_id"], n["ms"]) for n in run["nodes"]] == [("1", 3000), ("2", 1000)]


def test_history_keeps_last_ten_newest_first(tracker):
    for number in range(12):
        tracker.run_start(f"p{number}")
        tracker.run_end(f"p{number}")

    assert [run["prompt_id"] for run in tracker.runs()] == [
        f"p{n}" for n in range(11, 1, -1)
    ]


def test_history_size_is_configurable(clock):
    tracker = RunTracker(history=2, clock=clock)
    for number in range(3):
        tracker.run_start(f"p{number}")
        tracker.run_end(f"p{number}")

    assert [run["prompt_id"] for run in tracker.runs()] == ["p2", "p1"]


def test_runs_returns_copies(tracker):
    tracker.run_start("a")
    start(tracker, "a", "1")
    tracker.node_finish("a", "1", None)
    tracker.run_end("a")

    tracker.runs()[0]["nodes"][0]["title"] = "changed"
    tracker.runs().clear()

    assert tracker.runs()[0]["nodes"][0]["title"] == "KSampler"


def test_returned_records_are_not_shared_with_history(tracker):
    tracker.run_start("a")
    start(tracker, "a", "1")
    record = tracker.node_finish("a", "1", None)
    record["title"] = "changed"

    assert tracker.run_end("a")["nodes"][0]["title"] == "KSampler"


def test_active_lists_runs_in_flight_with_nodes_finished_so_far(tracker, clock):
    tracker.run_start("a")
    start(tracker, "a", "1")
    clock.now = 1
    first = tracker.node_finish("a", "1", 100)
    start(tracker, "a", "2")
    clock.now = 2
    second = tracker.node_finish("a", "2", None)
    start(tracker, "a", "3")  # still running: not listed
    tracker.run_start("b")

    assert tracker.active() == [
        {"prompt_id": "a", "started": 1700000000.0, "nodes": [first, second]},
        {"prompt_id": "b", "started": 1700000000.0, "nodes": []},
    ]


def test_active_drops_a_run_when_it_ends(tracker):
    tracker.run_start("a")
    tracker.run_end("a")

    assert tracker.active() == []


def test_active_returns_copies(tracker):
    tracker.run_start("a")
    start(tracker, "a", "1")
    tracker.node_finish("a", "1", None)

    tracker.active()[0]["nodes"][0]["title"] = "changed"
    tracker.active().clear()

    assert tracker.active()[0]["nodes"][0]["title"] == "KSampler"
