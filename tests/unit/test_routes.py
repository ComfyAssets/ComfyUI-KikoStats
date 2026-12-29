import asyncio
import threading

import pytest

from aiohttp import web
from aiohttp.test_utils import TestClient, TestServer
from fakes import make_pynvml, make_torch

from kikostats.execution.tracker import RunTracker
from kikostats.monitoring import sampler as sampler_module
from kikostats.monitoring.sampler import Sampler
from kikostats import routes as routes_module
from kikostats.routes import build_state, register_routes


def filled(monkeypatch):
    monkeypatch.setattr(sampler_module, "read_gpus", lambda: [])
    monkeypatch.setattr(
        sampler_module,
        "read_system",
        lambda: {"cpu": 1.0, "ram_used": 2, "ram_total": 3},
    )
    ticks = iter((10.0, 11.0, 12.0))
    sampler = Sampler(lambda sample: None, clock=lambda: next(ticks))
    sampler.sample_once()
    sampler.sample_once()
    tracker = RunTracker(wall=lambda: 1700000000.0)
    for prompt_id in ("old", "new"):
        tracker.run_start(prompt_id)
        tracker.node_start(
            prompt_id, "1", display_node_id="1", class_type="KSampler", title="KSampler"
        )
        tracker.node_finish(prompt_id, "1", None)
        tracker.run_end(prompt_id)
    tracker.run_start("flying")
    tracker.node_start(
        "flying", "1", display_node_id="1", class_type="KSampler", title="KSampler"
    )
    tracker.node_finish("flying", "1", None)
    return sampler, tracker


def test_build_state_shape(modules, monkeypatch):
    modules(pynvml=make_pynvml([]), psutil=object(), torch=make_torch(available=False))
    sampler, tracker = filled(monkeypatch)

    state = build_state(sampler, tracker, per_node=True)

    assert set(state) == {"capabilities", "samples", "runs", "active"}
    assert state["capabilities"] == {
        "nvml": True,
        "psutil": True,
        "cuda": False,
        "per_node": True,
    }
    assert [sample["t"] for sample in state["samples"]] == [10.0, 11.0]  # oldest first
    assert [run["prompt_id"] for run in state["runs"]] == ["new", "old"]  # newest first
    assert set(state["runs"][0]) == {"prompt_id", "started", "ms", "vram_peak", "nodes"}
    assert [
        (run["prompt_id"], run["started"], len(run["nodes"])) for run in state["active"]
    ] == [("flying", 1700000000.0, 1)]
    assert set(state["active"][0]) == {"prompt_id", "started", "nodes"}
    assert (
        build_state(sampler, tracker, per_node=False)["capabilities"]["per_node"]
        is False
    )


def test_state_route_returns_json(modules, monkeypatch):
    modules(pynvml=None, psutil=None, torch=None)
    sampler, tracker = filled(monkeypatch)
    routes = web.RouteTableDef()
    register_routes(routes, sampler, tracker, per_node=True)

    async def fetch():
        app = web.Application()
        app.add_routes(routes)
        async with TestClient(TestServer(app)) as client:
            response = await client.get("/kikostats/state")
            return response.status, response.content_type, await response.json()

    status, content_type, body = asyncio.run(fetch())

    assert (status, content_type) == (200, "application/json")
    assert body == build_state(sampler, tracker, per_node=True)


def test_state_route_builds_the_state_off_the_event_loop(modules, monkeypatch):
    # build_state waits for the lock the sampler holds across driver calls.
    modules(pynvml=None, psutil=None, torch=None)
    sampler, tracker = filled(monkeypatch)
    built_on = []

    def recording_build_state(*args, **kwargs):
        built_on.append(threading.current_thread())
        return {"ok": True}

    monkeypatch.setattr(routes_module, "build_state", recording_build_state)
    routes = web.RouteTableDef()
    register_routes(routes, sampler, tracker, per_node=True)

    async def fetch():
        app = web.Application()
        app.add_routes(routes)
        async with TestClient(TestServer(app)) as client:
            response = await client.get("/kikostats/state")
            return threading.current_thread(), await response.json()

    loop_thread, body = asyncio.run(fetch())

    assert body == {"ok": True}
    assert len(built_on) == 1
    assert built_on[0] is not loop_thread


def post_interval(sampler, **request):
    routes = web.RouteTableDef()
    register_routes(routes, sampler, RunTracker(), per_node=True)

    async def send():
        app = web.Application()
        app.add_routes(routes)
        async with TestClient(TestServer(app)) as client:
            response = await client.post("/kikostats/interval", **request)
            return response.status, await response.json()

    return asyncio.run(send())


def test_interval_route_sets_clamped_interval():
    sampler = Sampler(lambda sample: None)

    assert post_interval(sampler, json={"seconds": 2.5}) == (200, {"seconds": 2.5})
    assert sampler.interval == 2.5
    assert post_interval(sampler, json={"seconds": 60}) == (200, {"seconds": 5.0})
    assert post_interval(sampler, json={"seconds": 0}) == (200, {"seconds": 0.5})
    assert sampler.interval == 0.5


@pytest.mark.parametrize(
    "body",
    [
        '{"seconds": "abc"}',
        '{"seconds": null}',
        '{"seconds": NaN}',
        '{"seconds": Infinity}',
        "{}",
        '{"seconds": true}',
        "[1]",
        '{"seconds": ' + "9" * 400 + "}",
        "not json",
        "",
    ],
)
def test_interval_route_rejects_non_numeric(body):
    sampler = Sampler(lambda sample: None, interval=2.0)

    status, answer = post_interval(
        sampler, data=body, headers={"Content-Type": "application/json"}
    )

    assert status == 400
    assert "seconds" in answer["error"]
    assert sampler.interval == 2.0
