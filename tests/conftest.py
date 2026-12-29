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
    """Readers and the once-only log filter keep state between calls."""
    from kikostats import logs
    from kikostats.monitoring import gpu

    gpu.reset()
    logs.reset()
    yield
    gpu.reset()
    logs.reset()
