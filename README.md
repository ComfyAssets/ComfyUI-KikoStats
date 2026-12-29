# ComfyUI-KikoStats

Always-on performance stats for ComfyUI. After a run, every node shows what it cost, and a
sidebar panel shows live hardware load and where the run's time went. No node has to be
added to the workflow.

Works in the Classic and the Nodes 2.0 renderer, in dark and light themes, and offline.

![The KikoStats sidebar panel](docs/screenshots/panel/classic-dark.png)

## What you get

**Badges on nodes.** When a node finishes it gets a badge with its execution time and its
peak VRAM, for example `12.4s · 9.8 GB`. Starting the next run clears the badges; nodes that
run again get new ones, and nodes ComfyUI skipped because they were cached stay without.

![Badges after a run](docs/screenshots/badges/classic.png)

**A KikoStats tab in the sidebar** with:

- one block per GPU: utilisation, VRAM, temperature and power, each as the current value
  and a chart of the last two minutes; then CPU and RAM;
- a **Free memory** button, which asks ComfyUI to unload models and free its cache;
- a run table: one row per node that ran, slowest first, with its time, the change against
  the previous run, and peak VRAM. Click a row to select and centre that node;
- the last 10 runs, to pick from.

**The Resource Monitor node** from KikoStats 0.1 still exists, so old workflows keep
loading. It now shows the same meters in a compact view and outputs the latest readings as
JSON on `json_data`. You no longer need it to see stats.

## Install

Clone this repository into ComfyUI's `custom_nodes` folder, install its requirements into
ComfyUI's Python environment, and restart ComfyUI:

```sh
git clone https://github.com/ComfyAssets/ComfyUI-KikoStats.git
pip install -r ComfyUI-KikoStats/requirements.txt
```

The requirements are `nvidia-ml-py` and `psutil`; both are optional at run time (see below).

## Settings

In ComfyUI's settings, under **KikoStats**:

| Setting | Default | Meaning |
|---|---|---|
| Show time and VRAM badges on nodes | on | turn node badges on or off |
| Badge content | Time and peak VRAM | or time only |
| Sample interval (seconds) | 1 | how often hardware is read, 0.5 to 5 |

## Things to know

- **Nodes 2.0 badge refresh writes a hidden setting.** The Nodes 2.0 renderer only redraws
  a badge when a setting it read changes, so KikoStats bumps a hidden setting
  (`KikoStats.Badges.Revision`) to refresh badges. That is one small settings write, at
  most once every 500 ms, and only while Nodes 2.0 is the active renderer.
- **Peak VRAM is process-wide and approximate.** It is torch's peak allocation counter,
  reset when a node starts and read when it finishes. The counter belongs to the whole
  ComfyUI process, so with several prompts in flight at once, or with another extension
  that resets it (ComfyUI-Dev-Utils does), a node's figure can include or miss memory that
  was not its own. Memory not allocated through torch is not counted.
- **Without an NVIDIA GPU you get VRAM only.** Utilisation, temperature and power come
  from NVIDIA's NVML. On other GPUs, or without `nvidia-ml-py`, the GPU block shows VRAM
  from torch where torch can report it, and dashes for the rest. Without `psutil`, CPU and
  RAM show dashes. Timings always work.
- **There is no count of cached nodes.** ComfyUI does not report which nodes it skipped
  because they were cached, so the table lists the nodes that ran and says how many.
- **Nodes created at run time** by a node that expands into a subgraph are not listed
  separately; their time and memory are part of the node that created them.
- **Stats are not kept across a ComfyUI restart**, and nothing is sent anywhere: KikoStats
  makes no request that leaves your machine.

## Known limits

- A node with the same id and the same type as a node of the last run shows that run's
  badge until the next run, for example after loading a different workflow.
- In Nodes 2.0, a Resource Monitor node that is smaller than its content (or on a machine
  with several GPUs) lets the meters spill below the node instead of scrolling. Resize the
  node. Classic scrolls.
- Badges use LiteGraph's default badge colours in both themes.
- A subgraph used more than once: a node inside it shows the result of the first use that
  has one.

## If per-node stats are missing

KikoStats learns about each node through one hook in ComfyUI's execution code. On a ComfyUI
version where that hook is missing it logs one line at startup
(`per-node stats are unavailable on this ComfyUI version`), the panel says the same, and the
live hardware meters keep working. It is tested against ComfyUI `42fcf290` with frontend
1.62.3.

## Development

See [TESTING.md](TESTING.md). In short:

```sh
make setup && make coverage                           # Python unit tests
npm ci --ignore-scripts --prefix tools/testing
make test-js                                          # JavaScript unit tests
make test-comfyui                                     # browser suite on a disposable ComfyUI
```

## Credits

The panel's controls and the test host come from the
[ComfyAssets Toolkit](https://github.com/ComfyAssets/ComfyAssets-Toolkit) (MIT); a pinned
copy of its controls is checked in under `web/ui/` (see `web/ui/TOOLKIT.md`). The per-node
time badge was inspired by
[ComfyUI-Dev-Utils](https://github.com/ty0x2333/ComfyUI-Dev-Utils).

MIT licensed.
