# KikoStats 0.2: always-on stats, node badges and a sidebar panel

Date: 2026-12-28. Status: awaiting Vito's approval.

## Intent

KikoStats 0.1.3 was written against an older ComfyUI and has rotted. Bring it
up to date so stats are there whenever you want them, without planning ahead:
every node shows what it cost after a run, and one sidebar panel shows live
hardware load and where the run's time went. It should look and behave like
the other ComfyAssets packs (KikoTools, PromptManager) in both the Classic and
Nodes 2.0 frontends, and do what ComfyUI-Dev-Utils' execution-time feature
does, better.

## What exists today (verified 2026-12-28)

- ComfyUI checkout `42fcf290e`, `comfyui-frontend-package==1.62.3`.
- `kikostats/execution_hooks.py` wraps `PromptExecutor.execute_node`, which no
  longer exists in ComfyUI. Per-node tracking never fires.
- `kikostats/tools/resource_monitor/logic.py` (731 lines): a 1 s sampler
  thread (pynvml + psutil) that pushes `kikostats.monitor` websocket events.
  This part is sound in outline.
- `web/resource_monitor_ui.js` (2,874 lines): one DOM widget, hard-coded dark
  theme, fixed 400×600 minimum, loads Chart.js from jsdelivr at runtime.
- Stats are only visible if a Resource Monitor node is in the workflow.
- `tests/` is empty.
- Dev-Utils (`custom_nodes/comfyui-dev-utils/nodes/execution_time.py`) gives a
  time badge per node, a this-run/last-run table and per-node peak VRAM. It
  does so by replacing `execution.execute` and `PromptServer.send_sync`.

## Goals

1. **Badges.** After a node executes, it shows a badge with its execution time
   and its peak VRAM. Works in Classic and Nodes 2.0, and survives switching
   renderer without a reload. A setting turns badges off.
2. **Sidebar panel.** A KikoStats tab in ComfyUI's sidebar with:
   - live GPU utilisation, VRAM, temperature, power, CPU and RAM, each as a
     current value plus a short history chart; one block per GPU;
   - a run table: one row per executed node with title, type, time, change
     against the previous run, and peak VRAM; sorted slowest first; total run
     time on top; cached (not executed) nodes are left out and counted in one
     summary line;
   - clicking a row selects and centres that node on the canvas;
   - a short run history (last 10 runs: when, total time, peak VRAM), and
     picking one shows its table;
   - a "Free memory" button that calls ComfyUI's existing `POST /free`
     (unload models and free cache).
3. **No node required.** All of the above works on any workflow.
4. **Saved workflows keep loading.** The `ResourceMonitor` node keeps its id,
   category `ComfyAssets` and its two `STRING` outputs (`stats`, `json_data`).
   Its in-node display becomes a compact view built from the same panel parts.
5. **Works without NVIDIA.** No pynvml or no NVIDIA GPU: GPU blocks say so,
   VRAM figures come from torch where available, CPU/RAM and timings still
   work. No psutil: same, the other way round. Nothing crashes at import.
6. **Offline.** No runtime request leaves the machine. Chart.js from the CDN
   is removed.
7. **Tests.** The repo gets real ones (see Testing).

## Non-goals

- The Dev-Utils log console, reroute helpers, URL download and upload nodes.
- AMD/Intel GPU utilisation, temperature or power (VRAM via torch only).
- Persisting stats across ComfyUI restarts, or exporting to files.
- Disk and network monitoring.
- Per-node CPU% and GPU% averages (the 0.1 "unique feature"): with a 1 s
  sampler they are noise for any node shorter than a few seconds. Time and
  peak VRAM replace them. *(My call; say if you want them kept.)*

## Anti-goals

- Slowing ComfyUI down. Sampling stays in its own thread, under 0.5% CPU, and
  per-node bookkeeping is a few dict operations.
- Breaking a run. No KikoStats error may propagate into prompt execution;
  every hook body is guarded and logs once.
- Breaking when ComfyUI changes. One narrow integration point (below), with a
  clear startup message and the live charts still working if it is missing.
- Needing npm, the toolkit repo or a sibling pack at install time.

## Approaches

**Per-node timing source**

1. *ComfyUI's progress handlers (chosen).* `comfy_execution.progress` calls
   `start_handler` / `finish_handler` / `pending_handler` per node on every
   registered `ProgressHandler`. The registry is created per prompt
   (`reset_progress_state`, called from `PromptExecutor.execute_async`), so
   there is no register-once call; we wrap that one function to add our
   handler to each new registry. One small wrapper on a stable seam, and it
   tells us about lazy-input pauses (`pending_handler`).
2. *Replace `execution.execute` and `send_sync`, as Dev-Utils does.* Proven,
   but it copies a 12-argument signature (Dev-Utils already carries three
   variants for different ComfyUI versions), and
   fights with Dev-Utils if both are installed.
3. *Time in the browser from `executing` websocket events.* No server patch at
   all, but no VRAM, timings include network jitter, and nothing is recorded
   when no tab is open.

Chosen: 1, because it is the smallest surface and the only one that sees
pauses. Fallback if the seam is absent at import: log one line, disable
per-node stats, keep live charts.

**Where stats live** (decided by Vito): always-on badges plus sidebar panel,
over node-only or a floating window.

**Charts**: own small canvas line charts over vendoring Chart.js (200 KB for
six sparklines) or keeping the CDN load (breaks offline).

**UI code**: a checked-in, pinned copy of the toolkit's `ui/core.js` and
`ui/controls.css` under `web/ui/`, with the toolkit commit recorded beside it,
as the toolkit README requires. No build step.

## Design

### Backend (`kikostats/`)

- `monitoring/gpu.py`, `monitoring/system.py`: read-once functions returning
  plain dataclasses; all pynvml/psutil/torch access is here and guarded.
- `monitoring/sampler.py`: one daemon thread, default 1 s. Keeps a ring buffer
  (120 samples) and emits `kikostats.sample`. Interval is a setting (0.5–5 s).
- `execution/tracker.py`: pure logic, no ComfyUI imports. Fed
  `run_start / node_start / node_pending / node_finish / run_end`; produces
  per-node records `{node_id, display_node_id, class_type, title, ms,
  vram_peak_bytes}` and a run record. Keyed by `prompt_id`, because several
  prompts can be in flight at once. A node moved back to pending has its
  clock paused. Keeps the last 10 runs.
- `execution/hook.py`: the `ProgressHandler` subclass and the wrapper that
  attaches it per prompt. Emits `kikostats.node` on each finish and
  `kikostats.run` at run end, broadcast like the samples so every open tab
  stays in step.
- Peak VRAM per node: `torch.cuda.reset_peak_memory_stats()` at node start,
  `max_memory_allocated()` at finish, when CUDA is available; otherwise the
  field is null and the UI shows a dash. This counter is process-global, so
  with concurrent prompts or Dev-Utils installed the figure is approximate;
  the README says so.
- `routes.py`: `GET /kikostats/state` returns capabilities (which metrics
  exist), the sample buffer and the stored runs, so a freshly opened tab is
  not empty. Read-only, no parameters.
- `nodes/resource_monitor.py`: the legacy node, same id and outputs,
  `json_data` is the latest sample.
- Root `__init__.py` shrinks to registration; the `id(monitor)` "hack" route
  and colour-code print block go. Logging through `logging`, not `print`.

### Frontend (`web/`)

- `kikostats.js`: the one extension entry. Registers the sidebar tab, the
  settings, and the websocket listeners; owns a single store.
- `store.js`: samples, runs and per-node results; plain subscribe/notify. No
  DOM. Loads `/kikostats/state` once, then follows events.
- `views/panel.js`, `views/run-table.js`, `views/meters.js`, `ui/chart.js`:
  built with the toolkit's `createScope`, `mountTheme`, `createButton`,
  `createSegments`. Colours follow ComfyUI's light/dark theme. The panel
  fills whatever width the sidebar gives it.
- `badges/`: `format.js` (pure: ms → `1.24s`, bytes → `3.1 GB`),
  `classic.js` and `nodes2.js` adapters. Which mechanism each uses is the
  builder's to settle on frontend 1.62.3 (see Risks); the contract is: badge
  appears on finish, clears when the next run starts for nodes that then do
  not execute, survives renderer switch, and is removed with the node.
- `resource_monitor_node.js`: the legacy node's compact view (meters only),
  resizable, no fixed minimum beyond what fits one meter.
- Settings (ComfyUI settings dialog, `KikoStats.*`): show badges, badge
  content (time / time + VRAM), sample interval.
- Everything owned (listeners, timers, canvases) is disposed through a scope.

### What it looks like

```
┌ KikoStats ───────────────────────┐   node on canvas:
│ GPU 0  RTX 4090                  │   ┌───────────────────────────┐
│  Util 87% ▁▃▆█▇▆   Temp 71°C     │   │ KSampler     12.4s · 9.8GB │
│  VRAM 18.2 / 24 GB ▂▂▅▇▇         │   ├───────────────────────────┤
│  Power 310 W                     │   │ ...                       │
│ CPU 12% ▁▁▂▁   RAM 31 / 64 GB    │   └───────────────────────────┘
│                    [Free memory] │
├──────────────────────────────────┤
│ Run 14:02:11   total 18.9s  ▾    │
│ Node            Time    Δ   VRAM │
│ KSampler        12.4s  -0.8 9.8G │
│ VAE Decode       3.1s  +0.1 4.2G │
│ Load Checkpoint  2.9s   new 6.1G │
│ 9 nodes cached                   │
└──────────────────────────────────┘
```

## Testing

- **Python (pytest, ≥80%)**: tracker logic (ordering, pause/resume,
  concurrent prompts, errors mid-run, history cap), monitors with mocked
  pynvml/psutil/torch including each "library missing" path, the hook against
  a fake registry, routes, the legacy node contract.
- **JS (`node --test`)**: store, formatters, run-table diffing, chart scaling.
- **Browser (Playwright)**: through the toolkit's `testing/host` against a
  disposable CPU-only ComfyUI at the pinned commit, never the running one.
  Fresh Classic start, fresh Nodes 2.0 start, switch both ways, saved
  workflow with a `ResourceMonitor` node reloads; panel opens; a real tiny
  CPU workflow produces badges and table rows; no external network requests.
- Written test-first, per the repo rules.

## Risks and open points for the builder

- **Badges in Nodes 2.0** are the least certain piece. Prove a badge in both
  renderers on 1.62.3 before building anything that depends on it. If Nodes
  2.0 offers no supported way, stop and report rather than patching Vue
  internals.
- **Sidebar API**: `app.extensionManager.registerSidebarTab` is the expected
  entry; confirm on 1.62.3.
- **The per-prompt wrapper**: `execution.py` imports `reset_progress_state` by
  name, so the wrapper must be placed where the executor will actually see
  it; confirm with a test against the real module in the disposable host.
- Subgraph and expanded nodes report ids like `12:3`; use ComfyUI's display
  node id so the badge lands on the node the user sees.

## Housekeeping (my calls)

- Version 0.2.0. README and `CLAUDE.md` rewritten to match what ships.
- Old `web/resource_monitor_ui.js`, `kikostats/base/`, `execution_hooks.py`
  are deleted, not kept alongside.
- Untracked files in the repo (`chart-rendering-fix.md`,
  `node-fixes-analysis.md`, `node.zip`, `web/test_charts.html`) are left
  alone.
- Work happens on a branch with a PR; nothing merges without Vito.
