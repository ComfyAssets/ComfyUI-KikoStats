import importlib.util
import logging
import sys
import threading
from pathlib import Path
from types import SimpleNamespace

from fakes import FakeDynPrompt, FakePromptServer, make_comfy_modules

import kikostats
from kikostats import runtime
from kikostats.monitoring import sampler as sampler_module

ROOT = Path(__file__).resolve().parents[2]


def sampler_threads():
    return [t for t in threading.enumerate() if t.name == "kikostats-sampler"]


def quiet_readers(monkeypatch):
    monkeypatch.setattr(sampler_module, "read_gpus", lambda: [])
    monkeypatch.setattr(
        sampler_module,
        "read_system",
        lambda: {"cpu": 1.0, "ram_used": 2, "ram_total": 3},
    )


def test_setup_twice_starts_one_sampler(modules, monkeypatch):
    quiet_readers(monkeypatch)
    modules(**make_comfy_modules(), torch=None)
    server = FakePromptServer()

    kikostats.setup(server)
    first = runtime.current()
    kikostats.setup(server)

    assert runtime.current() is first
    assert len(sampler_threads()) == 1
    assert [route.path for route in server.routes] == [
        "/kikostats/state",
        "/kikostats/interval",
    ]


def test_setup_broadcasts_samples_and_run_events(modules, monkeypatch):
    quiet_readers(monkeypatch)
    comfy = make_comfy_modules()
    modules(**comfy, torch=None)
    server = FakePromptServer()

    kikostats.setup(server)
    sample = runtime.current().sampler.sample_once()
    comfy["execution"].reset_progress_state("p1", FakeDynPrompt({}))

    assert ("kikostats.sample", sample, None) in server.sent
    assert server.sent[-1][0] == "kikostats.run_start"
    assert server.sent[-1][2] is None  # broadcast, not addressed to one tab
    assert runtime.current().per_node is True


def test_setup_survives_missing_hook_seam(modules, monkeypatch):
    quiet_readers(monkeypatch)
    modules(execution=None)

    kikostats.setup(FakePromptServer())

    assert runtime.current().per_node is False
    assert len(sampler_threads()) == 1


def test_teardown_stops_the_sampler(modules, monkeypatch):
    quiet_readers(monkeypatch)
    modules(execution=None)
    kikostats.setup(FakePromptServer())

    runtime.teardown()

    assert runtime.current() is None
    assert sampler_threads() == []


def load_root_package(name):
    spec = importlib.util.spec_from_file_location(
        name, ROOT / "__init__.py", submodule_search_locations=[str(ROOT)]
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def unload(name):
    for loaded in [
        key for key in sys.modules if key == name or key.startswith(name + ".")
    ]:
        del sys.modules[loaded]


def test_custom_node_entry_point_registers_and_starts(modules, monkeypatch):
    quiet_readers(monkeypatch)
    server = FakePromptServer()
    modules(
        server=SimpleNamespace(PromptServer=SimpleNamespace(instance=server)),
        execution=None,
    )
    try:
        package = load_root_package("kikostats_as_custom_node")
        try:
            assert set(package.NODE_CLASS_MAPPINGS) == {"ResourceMonitor"}
            assert package.NODE_DISPLAY_NAME_MAPPINGS == {
                "ResourceMonitor": "Resource Monitor"
            }
            assert package.WEB_DIRECTORY == "./web"
            assert [route.path for route in server.routes] == [
                "/kikostats/state",
                "/kikostats/interval",
            ]
        finally:
            package.kikostats.runtime.teardown()
    finally:
        unload("kikostats_as_custom_node")


def test_custom_node_entry_point_survives_a_failing_setup(modules, caplog):
    modules(server=SimpleNamespace(PromptServer=SimpleNamespace()))  # no .instance
    try:
        with caplog.at_level(logging.ERROR, logger="kikostats"):
            package = load_root_package("kikostats_as_custom_node")
        assert set(package.NODE_CLASS_MAPPINGS) == {"ResourceMonitor"}
        assert len(caplog.records) == 1
    finally:
        unload("kikostats_as_custom_node")


def test_setup_on_a_broken_server_leaves_comfyui_unpatched(modules, monkeypatch):
    quiet_readers(monkeypatch)
    comfy = make_comfy_modules()
    original = comfy["execution"].reset_progress_state
    modules(**comfy, torch=None)

    class ServerWithoutRoutes:
        def send_sync(self, event, data, sid=None):
            pass

    try:
        kikostats.setup(ServerWithoutRoutes())
    except AttributeError:
        pass
    else:
        raise AssertionError("setup should fail on a server without routes")

    assert comfy["execution"].reset_progress_state is original
    assert runtime.current() is None
    assert sampler_threads() == []
