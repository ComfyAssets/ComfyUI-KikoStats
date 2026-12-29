"""Shared fixtures. The unit tests run without ComfyUI, torch or a GPU."""

import sys

import pytest


@pytest.fixture
def modules(monkeypatch):
    """Install or hide importable modules: modules(pynvml=fake, torch=None)."""

    def install(**named):
        for name, module in named.items():
            monkeypatch.setitem(sys.modules, name, module)

    return install


@pytest.fixture(autouse=True)
def fresh_kikostats_state():
    """Readers, the once-only log filter and the running instance keep state between calls."""
    from kikostats import logs, runtime
    from kikostats.monitoring import gpu

    def clear():
        runtime.teardown()
        gpu.reset()
        logs.reset()

    clear()
    yield
    clear()
