import json
import math

import kikostats
from kikostats import NODE_CLASS_MAPPINGS, NODE_DISPLAY_NAME_MAPPINGS, runtime
from kikostats.monitoring import sampler as sampler_module
from kikostats.nodes.resource_monitor import ResourceMonitorNode
from fakes import FakePromptServer


def test_node_contract_is_unchanged():
    assert NODE_CLASS_MAPPINGS == {"ResourceMonitor": ResourceMonitorNode}
    assert NODE_DISPLAY_NAME_MAPPINGS == {"ResourceMonitor": "Resource Monitor"}
    assert (
        ResourceMonitorNode.CATEGORY == "🫶 ComfyAssets/🛠️ Utils"
    )  # exactly as in 0.1.3
    assert ResourceMonitorNode.RETURN_TYPES == ("STRING", "STRING")
    assert ResourceMonitorNode.RETURN_NAMES == ("stats", "json_data")
    assert ResourceMonitorNode.INPUT_TYPES() == {"required": {}, "optional": {}}
    assert getattr(ResourceMonitorNode(), ResourceMonitorNode.FUNCTION)


def test_node_reruns_on_every_queue():
    assert math.isnan(ResourceMonitorNode.IS_CHANGED())


def test_node_returns_latest_sample_as_json(modules, monkeypatch):
    modules(execution=None)
    monkeypatch.setattr(sampler_module, "read_gpus", lambda: [])
    monkeypatch.setattr(
        sampler_module,
        "read_system",
        lambda: {"cpu": 7.0, "ram_used": 2, "ram_total": 3},
    )
    kikostats.setup(FakePromptServer())
    sample = runtime.current().sampler.sample_once()

    stats, json_data = ResourceMonitorNode().monitor_resources()

    assert stats == ""
    assert json.loads(json_data) == sample
    assert json.loads(json_data)["cpu"] == 7.0


def test_node_before_first_sample_returns_null_sample():
    stats, json_data = ResourceMonitorNode().monitor_resources()

    assert stats == ""
    assert json.loads(json_data) == {
        "t": None,
        "cpu": None,
        "ram_used": None,
        "ram_total": None,
        "gpus": [],
    }
