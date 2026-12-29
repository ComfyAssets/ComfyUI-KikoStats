# KikoStats 0.2 Always-On Stats Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> On this workstation, execution follows `~/.config/herdr/AGENTS.md`: visible Herdr workers, cross-engine review through `review-loop`.

**Goal:** Rebuild KikoStats so every node shows a time/VRAM badge after it runs and a sidebar panel shows live hardware load and a per-run table, in Classic and Nodes 2.0, with no node required.

**Architecture:** A Python sampler thread and a pure-logic run tracker fed by ComfyUI's per-node progress handlers broadcast three websocket events. One browser extension keeps them in a store that feeds a sidebar panel, per-node badges and the legacy node's compact view, all built on a pinned copy of the ComfyAssets Toolkit controls.

**Tech Stack:** Python 3.10+, pynvml (`nvidia-ml-py`), psutil, torch (from ComfyUI), aiohttp routes on `PromptServer`; plain ES modules, no build step; pytest, `node --test`, Playwright via `@comfyassets/toolkit/testing/host`.

**Spec:** `docs/superpowers/specs/2026-12-28-always-on-stats-design.md`

## Global Constraints

- ComfyUI pin for tests: revision `42fcf290e59d10fc02f0ffeda9a2be8232402b88`, `comfyui-frontend-package==1.62.3`.
- Toolkit pin: commit `9ed375a5eaac9f4b969c3f1deca23821714d5ecd` of `ComfyAssets/ComfyAssets-Toolkit`. `web/ui/core.js` and `web/ui/controls.css` are byte-identical copies; `web/ui/TOOLKIT.md` records the commit and both SHA-256 sums.
- No runtime network request leaves the machine. No CDN. No npm at install time.
- No KikoStats exception may reach prompt execution: every hook/handler body is wrapped, logs once per distinct error through `logging.getLogger("kikostats")`, and carries on. No `print`.
- Node id `ResourceMonitor`, display name `Resource Monitor`, category `ComfyAssets`, `RETURN_TYPES = ("STRING", "STRING")`, `RETURN_NAMES = ("stats", "json_data")` do not change.
- Websocket event names: `kikostats.sample`, `kikostats.node`, `kikostats.run`. Route: `GET /kikostats/state`. Settings ids: `KikoStats.Badges.Show`, `KikoStats.Badges.Content`, `KikoStats.SampleInterval`.
- All sizes are bytes and all durations integer milliseconds on the wire; formatting happens only in `web/badges/format.js`.
- Tests never touch the running ComfyUI on this machine, its config or a GPU. Disposable CPU host only.
- TDD: failing test first, recorded, then code. Python coverage ≥ 80% (`pytest --cov=kikostats`). Source files stay under 400 lines.
- Conventional Commits. No AI attribution of any kind in commits, PRs or comments.
- Work on branch `feat/always-on-stats`. Leave the untracked files `chart-rendering-fix.md`, `node-fixes-analysis.md`, `node.zip`, `web/test_charts.html` alone.

## Review Focus

1. **A node errors or the run is interrupted mid-node.** Expected: the run still closes, the table shows what finished, the next run starts clean, no badge is stuck "running". (Task 3)
2. **Two prompts in flight at once** (async nodes). Expected: records never mix between `prompt_id`s. (Task 3)
3. **Subgraph / expanded nodes** with ids like `12:3`. Expected: the badge lands on the node the user sees (display node id); the table row still jumps somewhere sensible. (Tasks 4, 8)
4. **Tab opened mid-run, or reloaded after runs.** Expected: panel and badges fill from `/kikostats/state`, not empty until the next run. (Tasks 5, 6)
5. **Machine with no NVIDIA GPU, or pynvml present but the driver call raises mid-session** (GPU falls off the bus, driver reload). Expected: that GPU block shows unavailable, sampling continues, no thread death. (Tasks 1, 2)

## Wire shapes (used by every task)

```
Sample     {t: float, cpu: float|null, ram_used: int|null, ram_total: int|null,
            gpus: [{index: int, name: str, util: float|null, vram_used: int|null,
                    vram_total: int|null, temp: float|null, power: float|null}]}
NodeRecord {prompt_id: str, node_id: str, display_node_id: str, class_type: str,
            title: str, ms: int, vram_peak: int|null}
RunRecord  {prompt_id: str, started: float, ms: int, vram_peak: int|null,
            nodes: [NodeRecord], cached: int}
State      {capabilities: {nvml: bool, psutil: bool, cuda: bool, per_node: bool},
            samples: [Sample], runs: [RunRecord]}   # runs newest first, max 10; samples max 120
```

## File map

```
__init__.py                         registration only
kikostats/__init__.py               NODE_CLASS_MAPPINGS, setup()
kikostats/monitoring/gpu.py         read_gpus()
kikostats/monitoring/system.py      read_system()
kikostats/monitoring/sampler.py     Sampler
kikostats/execution/tracker.py      RunTracker (no ComfyUI imports)
kikostats/execution/hook.py         KikoStatsProgressHandler, install()
kikostats/routes.py                 register_routes()
kikostats/nodes/resource_monitor.py legacy node
web/kikostats.js                    extension entry
web/store.js                        createStore()
web/ui/{core.js,controls.css,TOOLKIT.md,chart.js,kikostats.css}
web/views/{panel.js,meters.js,run-table.js}
web/badges/{format.js,classic.js,nodes2.js}
web/resource_monitor_node.js        legacy node compact view
tests/unit/*.py  tests/js/*.test.mjs  tests/comfyui/*.spec.mjs
tools/testing/{package.json,comfyui-runtime.json,comfyui.config.mjs,comfyui-host.mjs}
```

Deleted by the end: `web/resource_monitor_ui.js`, `kikostats/base/`, `kikostats/tools/`, `kikostats/execution_hooks.py`.

---

### Task 0: Spike — prove the three uncertain seams (throwaway)

No product code is kept from this task. Output is `docs/superpowers/plans/2026-12-28-spike-findings.md`.

**Files:** scratch only, plus the findings file. Reference for the host harness: `~/code/personal/ComfyUI-KikoTools/tools/testing/` and `~/code/personal/ComfyAssets-Toolkit/testing/comfyui-host.mjs`.

- [ ] **Step 1:** Start a disposable CPU ComfyUI at the pinned revision/frontend with a scratch extension (use the toolkit host; port other than 8188).
- [ ] **Step 2: Badge in Classic.** Show the text `1.24s · 3.1 GB` on a node from an extension. Record the mechanism used and a screenshot.
- [ ] **Step 3: Badge in Nodes 2.0.** Same node, Nodes 2.0 renderer, then switch renderer both ways without reload. Record the mechanism and whether one mechanism serves both. Supported extension APIs only; if none exists, write that down and STOP the whole plan — report to the architect.
- [ ] **Step 4: Sidebar.** Register a sidebar tab with `app.extensionManager.registerSidebarTab` rendering a plain DOM element; record the exact call shape and the mount/unmount (destroy) callbacks available on 1.62.3.
- [ ] **Step 5: Hook.** In the scratch custom node's Python, wrap the progress-registry creation so a `ProgressHandler` subclass is registered for every prompt. Run a tiny CPU workflow twice (second run fully cached) and record: where the wrapper had to be installed for `PromptExecutor` to see it (`execution.reset_progress_state` vs `comfy_execution.progress.reset_progress_state`); the exact callback sequence for an executed node, a cached node, and a node with lazy inputs; whether `handler.reset()` fires exactly once at prompt end, including on error and interrupt; how to get class type, title and display node id from `registry.dynprompt`.
- [ ] **Step 6:** Write the findings file with the four answers and any corrections this plan needs. Commit only that file: `docs: record spike findings for always-on stats`.

**Gate:** the architect reads the findings and amends Tasks 3, 4, 7, 8 if they contradict the spike before anyone starts Task 1.

---

### Task 1: Test scaffolding and hardware readers

**Files:**
- Create: `kikostats/monitoring/__init__.py`, `kikostats/monitoring/gpu.py`, `kikostats/monitoring/system.py`, `tests/conftest.py`, `tests/unit/test_gpu.py`, `tests/unit/test_system.py`, `pytest.ini`
- Modify: `requirements-dev.txt` (pytest, pytest-cov), `Makefile` (`test`, `coverage`)

**Interfaces — Produces:**
- `read_gpus() -> list[dict]` — the `gpus` list of a Sample; `[]` when nothing can be read.
- `read_system() -> dict` — `{"cpu", "ram_used", "ram_total"}`, each `None` when psutil is missing.
- `capabilities() -> dict` in `kikostats/monitoring/__init__.py` — `{"nvml": bool, "psutil": bool, "cuda": bool}`.

`conftest.py` must make `import kikostats` work without ComfyUI on the path (no `server`, `execution` or `comfy` imports at module top level anywhere in `kikostats/monitoring`).

- [ ] **Step 1: Failing tests** (`tests/unit/test_gpu.py`, `test_system.py`), pynvml/psutil/torch patched via `sys.modules`:
  - `test_read_gpus_reports_each_nvidia_device`: two fake devices → two dicts with `index` 0/1, `vram_used`/`vram_total` in bytes exactly as NVML returned, `util` 75.0, `temp` 71.0, `power` 310.0 (NVML gives milliwatts: feed `310000`).
  - `test_read_gpus_field_error_becomes_none`: `nvmlDeviceGetPowerUsage` raises → `power is None`, other fields intact.
  - `test_read_gpus_without_pynvml_uses_torch_vram`: pynvml import fails, `torch.cuda.is_available()` True, `mem_get_info` → `(free, total)` → one dict, `vram_used == total - free`, `util/temp/power` None.
  - `test_read_gpus_no_gpu_returns_empty_list`: neither available → `[]`.
  - `test_read_gpus_nvml_init_failure_is_retried_later`: `nvmlInit` raises on first call, succeeds on second → second call returns devices.
  - `test_read_system_reports_cpu_and_ram`; `test_read_system_without_psutil_returns_nones`.
  - `test_capabilities_reflect_available_libraries`.
- [ ] **Step 2:** `pytest tests/unit -v` → FAIL (modules missing).
- [ ] **Step 3:** Implement the three functions. `psutil.cpu_percent(interval=None)` (non-blocking). Static GPU names cached after first read.
- [ ] **Step 4:** `pytest tests/unit -v` → PASS.
- [ ] **Step 5:** Commit `feat(monitoring): add guarded GPU and system readers`.

### Task 2: Sampler

**Files:** Create `kikostats/monitoring/sampler.py`, `tests/unit/test_sampler.py`.

**Interfaces:**
- Consumes: `read_gpus`, `read_system`.
- Produces: `class Sampler(emit: Callable[[dict], None], interval: float = 1.0, capacity: int = 120, clock=time.time)` with `start()`, `stop()`, `set_interval(seconds: float)` (clamped to 0.5–5.0), `sample_once() -> dict` (reads, appends, emits, returns the Sample), `snapshot() -> list[dict]` (oldest first, a copy).

- [ ] **Step 1: Failing tests:** `test_sample_once_builds_wire_shape_and_emits`; `test_buffer_keeps_only_last_120`; `test_set_interval_clamps_to_half_and_five_seconds` (0.1 → 0.5, 9 → 5.0); `test_reader_exception_does_not_stop_sampling` (`read_gpus` raises once → sample has `gpus == []`, next sample normal); `test_emit_exception_does_not_stop_sampling`; `test_start_is_idempotent_and_stop_joins` (one thread after two `start()` calls; `stop()` returns within 2 s); `test_snapshot_is_a_copy`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement with a daemon thread waiting on a `threading.Event` (so `stop()` and `set_interval` take effect immediately) and a `deque(maxlen=capacity)` under a lock.
- [ ] **Step 4:** Run → PASS. **Step 5:** Commit `feat(monitoring): add ring-buffered sampler thread`.

### Task 3: Run tracker

**Files:** Create `kikostats/execution/__init__.py`, `kikostats/execution/tracker.py`, `tests/unit/test_tracker.py`.

**Interfaces — Produces:** `class RunTracker(history: int = 10, clock=time.perf_counter, wall=time.time)`:
- `run_start(prompt_id: str) -> None`
- `node_start(prompt_id, node_id, *, display_node_id: str, class_type: str, title: str) -> None`
- `node_pending(prompt_id, node_id) -> None` — pauses that node's clock
- `node_finish(prompt_id, node_id, vram_peak: int | None) -> dict | None` — returns the NodeRecord, or `None` for a node that never started (counted as cached)
- `run_end(prompt_id) -> dict | None` — returns the RunRecord; `None` if unknown or already ended
- `runs() -> list[dict]` — newest first, copies

No ComfyUI, torch or threading imports beyond one `threading.Lock`.

- [ ] **Step 1: Failing tests** (fake clock advanced by hand):
  - `test_node_record_has_elapsed_ms_and_metadata` (start at 0, finish at 1.2345 → `ms == 1234`).
  - `test_pending_pauses_the_clock`: start@0, pending@1, start@5, finish@6 → `ms == 2000`.
  - `test_finish_without_start_counts_as_cached_and_returns_none`; RunRecord `cached == 1`.
  - `test_run_record_totals`: `ms` is wall time from `run_start` to `run_end`; `vram_peak` is the max of node peaks, `None` when all are `None`; `nodes` in finish order.
  - `test_two_prompts_do_not_mix`: interleaved calls for `"a"` and `"b"`.
  - `test_run_end_closes_nodes_left_running`: node started, never finished, `run_end` → that node is absent from `nodes`, nothing raises, a later `node_finish` for it returns `None`. *(Review Focus 1)*
  - `test_run_end_twice_returns_none_second_time`; `test_run_end_for_unknown_prompt_returns_none`.
  - `test_same_node_executed_twice_in_one_run_accumulates` (loops/expansion): two start/finish pairs → one record, summed `ms`, max `vram_peak`.
  - `test_history_keeps_last_ten_newest_first`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(execution): add per-prompt run tracker`.

### Task 4: ComfyUI hook

**Files:** Create `kikostats/execution/hook.py`, `tests/unit/test_hook.py`.

**Interfaces:**
- Consumes: `RunTracker`; spike findings (callback order, wrapper location, dynprompt accessors).
- Produces:
  - `class KikoStatsProgressHandler(ProgressHandler)` named `"kikostats"`, constructed with `(tracker, emit, vram)`, where `emit(event: str, payload: dict)` and `vram` is an object with `reset() -> None` and `peak() -> int | None`.
  - `class CudaPeak` implementing that `vram` interface with `torch.cuda.reset_peak_memory_stats()` / `torch.cuda.max_memory_allocated()`; both no-ops returning `None` when CUDA is unavailable.
  - `install(tracker, emit) -> bool` — wraps the registry-creation function at the location the spike identified so each new registry gets a fresh handler and `tracker.run_start(prompt_id)` is called; idempotent (second call is a no-op returning True); returns False and logs one warning if the seam is missing.

Handler mapping: `start_handler` → `vram.reset()` + `tracker.node_start`; `pending_handler` → `tracker.node_pending`; `finish_handler` → `tracker.node_finish(…, vram.peak())` and, when a record comes back, `emit("kikostats.node", record)`; `reset()` → `tracker.run_end` and, when a record comes back, `emit("kikostats.run", record)`. `update_handler` does nothing.

- [ ] **Step 1: Failing tests** against a fake registry/dynprompt module injected in `sys.modules` (shape copied from the spike findings):
  - `test_executed_node_emits_node_event_with_metadata` — `display_node_id`, `class_type`, `title` taken from the fake dynprompt; title falls back to `class_type` when `_meta.title` is absent.
  - `test_cached_node_emits_nothing`.
  - `test_reset_emits_run_event_once`.
  - `test_expanded_node_uses_display_node_id` — node id `"12:3"`, display id `"12"`. *(Review Focus 3)*
  - `test_handler_swallows_tracker_errors` — tracker raises in each callback → no exception escapes, one warning logged.
  - `test_emit_error_is_swallowed`.
  - `test_install_registers_handler_on_every_new_registry` and `test_install_twice_wraps_once`.
  - `test_install_returns_false_when_seam_missing`.
  - `test_cuda_peak_is_none_without_cuda`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(execution): track nodes through ComfyUI progress handlers`.

### Task 5: Routes, legacy node, registration; remove the old backend

**Files:**
- Create: `kikostats/routes.py`, `kikostats/nodes/__init__.py`, `kikostats/nodes/resource_monitor.py`, `tests/unit/test_routes.py`, `tests/unit/test_node.py`, `tests/unit/test_setup.py`
- Rewrite: `__init__.py`, `kikostats/__init__.py`
- Delete: `kikostats/base/`, `kikostats/tools/`, `kikostats/execution_hooks.py`
- Modify: `pyproject.toml` (version `0.2.0`), `requirements.txt` unchanged

**Interfaces:**
- Consumes: `Sampler`, `RunTracker`, `install`, `capabilities`.
- Produces:
  - `build_state(sampler, tracker, per_node: bool) -> dict` — the State shape.
  - `register_routes(routes, sampler, tracker, per_node: bool) -> None` — adds `GET /kikostats/state` returning `build_state` as JSON.
  - `kikostats.setup(prompt_server) -> None` — builds one Sampler (emit = `prompt_server.send_sync("kikostats.sample", sample)`), one RunTracker, calls `install`, registers routes, starts the sampler. Safe to call twice.
  - `ResourceMonitorNode.monitor_resources() -> tuple[str, str]` — `("", json.dumps(latest sample or an empty Sample with nulls))`; `IS_CHANGED` returns `float("nan")` so it re-runs each queue.
  - Root `__init__.py` exports `NODE_CLASS_MAPPINGS`, `NODE_DISPLAY_NAME_MAPPINGS`, `WEB_DIRECTORY = "./web"` and calls `setup(PromptServer.instance)` inside a guard that logs and continues on failure.

- [ ] **Step 1: Failing tests:** `test_build_state_shape` (capabilities incl. `per_node`, samples oldest first, runs newest first); `test_state_route_returns_json` (aiohttp test client); `test_node_contract_is_unchanged` (id, category, return types/names exactly as in Global Constraints); `test_node_returns_latest_sample_as_json`; `test_node_before_first_sample_returns_null_sample`; `test_setup_twice_starts_one_sampler`; `test_setup_survives_missing_hook_seam` (`install` False → `per_node` False, sampler still started).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement and delete the old modules. **Step 4:** `pytest tests/unit --cov=kikostats --cov-fail-under=80` → PASS.
- [ ] **Step 5:** Commit `feat!: replace legacy backend with sampler, tracker and state route`.

### Task 6: Toolkit copy, store and formatters

**Files:**
- Create: `web/ui/core.js`, `web/ui/controls.css` (copied from the pinned toolkit), `web/ui/TOOLKIT.md`, `web/store.js`, `web/badges/format.js`, `tests/js/store.test.mjs`, `tests/js/format.test.mjs`, `tests/js/toolkit-pin.test.mjs`, `tools/testing/package.json` (scripts `test`: `node --test ../../tests/js/*.test.mjs`; devDependency on the toolkit at the pinned commit, following how `~/code/personal/ComfyUI_PromptManager` consumes it)

**Interfaces — Produces:**
- `createStore({ maxSamples = 120, maxRuns = 10 } = {})` returning `{ load(state), addSample(sample), addNode(nodeRecord), addRun(runRecord), runStarted(promptId), subscribe(listener) -> unsubscribe, get() }`. `get()` returns `{ capabilities, samples, runs, selectedRun, nodeResults }` where `nodeResults` is a `Map<displayNodeId, NodeRecord>` for the newest run only, and `selectedRun` is a `prompt_id` or `null` (= newest). Also `select(promptId|null)` and `previousOf(promptId) -> RunRecord|null`.
- `runStarted(promptId)` clears `nodeResults` (badges of the previous run go away when a new run starts).
- `formatDuration(ms)`: `<1000` → `"840ms"`; `<60000` → `"1.24s"` (two decimals); otherwise `"2m 05s"`.
- `formatBytes(n)`: `null` → `"—"`; `<1 GiB` → `"512 MB"` (whole MiB); otherwise `"3.1 GB"` (one decimal, GiB).
- `formatDelta(ms, previousMs)`: `previousMs == null` → `"new"`; else signed seconds with one decimal, `"+0.1"` / `"-0.8"`, `"0.0"` when under 50 ms either way.

- [ ] **Step 1: Failing tests:** each formatter with the exact strings above (840, 1240, 125000; null, 512 MiB, 3.1 GiB); `store: load fills samples, runs and newest run's nodeResults` *(Review Focus 4)*; `store: addSample caps at 120`; `store: addNode keys by display_node_id`; `store: runStarted clears nodeResults and notifies`; `store: addRun caps at 10 newest first`; `store: previousOf returns the run before`; `store: unsubscribe stops notifications`; `store: a throwing listener does not stop the others`; `toolkit-pin: core.js and controls.css match the SHA-256 in TOOLKIT.md`.
- [ ] **Step 2:** `npm test --prefix tools/testing` → FAIL. **Step 3:** Implement. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(web): add pinned toolkit controls, store and formatters`.

### Task 7: Sidebar panel

**Files:**
- Create: `web/ui/chart.js`, `web/ui/kikostats.css`, `web/views/meters.js`, `web/views/run-table.js`, `web/views/panel.js`, `web/kikostats.js`, `tests/js/chart.test.mjs`, `tests/js/run-table.test.mjs`

**Interfaces:**
- Consumes: store, formatters, toolkit `createScope`, `mountTheme`, `createButton`, `createSelect`; spike's sidebar call shape.
- Produces:
  - `chartPoints(values: (number|null)[], width, height, max) -> {x, y}[][]` — pure; splits into separate line segments at nulls; `max` falsy → scale to the largest value, minimum 1.
  - `drawChart(canvas, values, { max })` — uses `chartPoints`, handles `devicePixelRatio`, stroke colour from CSS variable `--ca-accent` on the canvas.
  - `tableRows(run: RunRecord, previous: RunRecord|null) -> {nodeId, displayNodeId, title, classType, ms, delta: string, vramPeak}[]` — pure; sorted by `ms` descending; `delta` via `formatDelta` matched on `node_id`.
  - `mountPanel(container, { store, app, api, settings }) -> dispose()`.
  - `web/kikostats.js`: `app.registerExtension({ name: "KikoStats" , ...})` that creates the store, fetches `/kikostats/state` once, subscribes to the three events plus ComfyUI's `execution_start` (→ `store.runStarted`), registers the sidebar tab (id `kikostats`, title `KikoStats`, icon `pi pi-chart-line`) and the three settings.

Panel content, top to bottom: one block per GPU (name; Util, VRAM used/total, Temp, Power — each current value plus a chart of the last 120 samples; fields that are null show `—` and no chart); CPU and RAM likewise; `Free memory` button → `POST /free` with `{"unload_models": true, "free_memory": true}`, disabled while in flight, shows the toolkit's error style on failure; run selector (newest first, `HH:MM:SS · total`), run table with columns Node, Time, Δ, VRAM, then `N nodes cached` when `cached > 0`. When `capabilities.per_node` is false the run area reads `Per-node stats are unavailable on this ComfyUI version.` When no GPU is reported: `No GPU stats available.` Row click: select and centre the node on the canvas (`app.canvas.centerOnNode` or the spike's equivalent); a node that no longer exists does nothing.

- [ ] **Step 1: Failing tests:** `chartPoints` — empty array → `[]`; all-null → `[]`; `[0, 50, 100]` with `max 100`, 100×10 → x at 0/50/100 and y at 10/5/0; a null in the middle → two segments; single value → one point. `tableRows` — sorted slowest first; delta `"new"` for a node absent from the previous run; delta `"-0.8"` for 12400 vs 13200; no previous run → all `"new"`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement pure functions, then the views. **Step 4:** → PASS.
- [ ] **Step 5:** Manual check on a disposable host in both renderers, light and dark theme; put screenshots in `docs/screenshots/panel/`.
- [ ] **Step 6:** Commit `feat(web): add KikoStats sidebar panel`.

### Task 8: Node badges and settings

**Files:** Create `web/badges/classic.js`, `web/badges/nodes2.js`, `web/badges/index.js`, `tests/js/badge-text.test.mjs`. Modify `web/kikostats.js`.

**Interfaces:**
- Consumes: store `nodeResults`, formatters, spike's badge mechanisms.
- Produces:
  - `badgeText(record: NodeRecord, content: "time" | "time+vram") -> string` in `web/badges/index.js` — `"12.4s"` or `"12.4s · 9.8 GB"`; when `vram_peak` is null the VRAM part is omitted entirely.
  - `mountBadges({ store, app, settings }) -> dispose()` — subscribes to the store and keeps every graph node's badge equal to `nodeResults.get(String(node.id))`; removes badges it added when the result is gone, when `KikoStats.Badges.Show` is false, and on dispose. If the spike found one mechanism for both renderers, `classic.js`/`nodes2.js` collapse into `index.js`.
- Settings: `KikoStats.Badges.Show` boolean default `true`; `KikoStats.Badges.Content` combo `time` / `time+vram`, default `time+vram`; `KikoStats.SampleInterval` number 0.5–5, step 0.5, default 1 — on change `POST /kikostats/interval` `{seconds}`.

The interval route is new here: add `POST /kikostats/interval` to `kikostats/routes.py` calling `sampler.set_interval`; body must be JSON with a finite number `seconds`, else `400`. Tests in `tests/unit/test_routes.py`: `test_interval_route_sets_clamped_interval`, `test_interval_route_rejects_non_numeric` (`"abc"`, `null`, `NaN`, missing key → 400).

- [ ] **Step 1: Failing tests:** `badgeText` four cases (time only; time+vram; time+vram with null peak → time only; sub-second → `"840ms"`); the two route tests.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** → PASS.
- [ ] **Step 5:** Commit `feat(web): show time and VRAM badges on executed nodes`.

### Task 9: Legacy node view; remove the old UI

**Files:** Create `web/resource_monitor_node.js`. Delete `web/resource_monitor_ui.js`. Modify `web/kikostats.js` (import it).

**Interfaces:** Consumes `web/views/meters.js` (`mountMeters(container, { store, compact: true }) -> dispose`), toolkit scope. The node gets one DOM widget named `resource_monitor_ui` (same widget name as 0.1 so saved workflows deserialize), default size 320×220, no enforced minimum beyond LiteGraph's; disposed in `onRemoved` while preserving any previous `onRemoved`.

- [ ] **Step 1:** Add a workflow fixture `tests/fixtures/workflows/legacy_resource_monitor.json` saved in 0.1.3's format (one `ResourceMonitor` node, size `[420, 700]`).
- [ ] **Step 2:** Implement; delete the old file. `grep -rn "resource_monitor_ui.js\|cdn.jsdelivr" web/` → no output.
- [ ] **Step 3:** Commit `feat(web)!: replace monolithic node UI with compact meters view`.

### Task 10: Real-host browser suite, CI and docs

**Files:**
- Create: `tools/testing/comfyui-runtime.json`, `tools/testing/comfyui-host.mjs`, `tools/testing/comfyui.config.mjs` (projects `classic-start`, `nodes2-start`, modelled on KikoTools'), `tests/comfyui/panel.spec.mjs`, `tests/comfyui/badges.spec.mjs`, `tests/comfyui/legacy-node.spec.mjs`, `tests/fixtures/workflows/cpu_tiny.json` (core nodes only, no models: e.g. `EmptyImage` → `ImageScale` → `PreviewImage`), `.github/workflows/ci.yml`, `TESTING.md`
- Rewrite: `README.md`, `CLAUDE.md`. Modify: `Makefile`.

- [ ] **Step 1: Write the specs** (each runs in both projects):
  - `panel opens and shows CPU and RAM meters` (CPU host: also asserts `No GPU stats available.`).
  - `running a workflow fills the run table, slowest first` — queue `cpu_tiny.json`, wait for `kikostats.run`, three rows, then queue again with one widget changed and assert a non-`new` delta appears.
  - `executed nodes get badges; a second, cached run clears them and reports cached nodes`.
  - `badges survive switching renderer both ways`.
  - `turning KikoStats.Badges.Show off removes badges`.
  - `reload after a run restores table and badges from /kikostats/state`. *(Review Focus 4)*
  - `interrupting a run leaves no stuck state and the next run records normally`. *(Review Focus 1 — use a workflow fixture with a slow core node or interrupt immediately after queueing; assert the next run produces a full table.)*
  - `legacy workflow with ResourceMonitor loads and shows meters`.
  - `no request leaves loopback` — fail the test on any non-loopback request, in every spec (shared fixture).
- [ ] **Step 2:** `npm run test:comfyui --prefix tools/testing` → fix product code until PASS in both projects. Save screenshots of panel and badges, Classic and Nodes 2.0, under `docs/screenshots/`.
- [ ] **Step 3:** CI: pytest with coverage gate on Python 3.10 and 3.13; `node --test`; the real-host suite on Ubuntu with the pinned ComfyUI and CPU torch.
- [ ] **Step 4:** Rewrite `README.md` (what it does, screenshots, settings, the approximate-VRAM note for concurrent prompts and Dev-Utils, non-NVIDIA behaviour, toolkit attribution) and `CLAUDE.md` (actual structure and commands; remove the "planning phase" text and Chart.js/WebSocket sketches).
- [ ] **Step 5:** Full run: `pytest tests/unit --cov=kikostats --cov-fail-under=80 && npm test --prefix tools/testing && npm run test:comfyui --prefix tools/testing` → all PASS.
- [ ] **Step 6:** Commit `test: add real-host suite, CI and updated docs`. Open the PR; do not merge.

---

## Amendments after the spike (2026-12-28)

These override the tasks above wherever they differ. Source: `2026-12-28-spike-findings.md`.

**A1. No cached count.** ComfyUI gives no reliable signal for cached nodes. `RunRecord` loses `cached`; `node_finish` without a prior `node_start` returns `None` and is otherwise ignored. Drop `test_finish_without_start_counts_as_cached…` in favour of `test_finish_without_start_is_ignored`. The panel's last line reads `N nodes ran` instead of `N nodes cached`. Task 10's cached-run spec asserts: badges clear, table shows only the nodes that ran.

**A2. Run-start event.** New broadcast event `kikostats.run_start` with `{prompt_id: str, started: float}`, emitted by the wrapper right after `tracker.run_start`. The frontend calls `store.runStarted(promptId)` from this event, not from ComfyUI's `execution_start` (which reaches only the queuing tab).

**A3. Hook seam.** `install` wraps the attribute `execution.reset_progress_state`; after calling the original it takes the registry from `comfy_execution.progress.progress_registries[prompt_id]` and registers a **new** handler instance per prompt. Callbacks arrive on the `prompt_worker` thread; `emit` must use `PromptServer.send_sync`.

**A4. Run-time expansion children are not tracked.** In the handler, a node whose `dynprompt.get_display_node_id(node_id) != node_id` (ids like `12.0.0.1`) is skipped in `start`, `pending` and `finish`: no tracker call, no VRAM reset, no event. The parent's record already covers its time and peak. Replace `test_expanded_node_uses_display_node_id` with `test_expansion_child_is_skipped_and_does_not_reset_vram` (child `12.0.0.1`, display `12`). Add `test_subgraph_node_is_tracked_under_its_own_id` (`4:2`, display `4:2`). Title falls back to `class_type` when `_meta.title` is absent.

**A5. Node identity in the browser.** `nodeResults` is keyed by `display_node_id`, which for a node inside a subgraph is the colon-joined path of subgraph node ids plus its own id (`4:2`). `web/badges/index.js` exports `executionId(node) -> string` that builds that path from the node's position in the graph hierarchy; root nodes give `"2"`. `resolveNode(app, executionId) -> {node, rootNode} | null` walks `rootGraph.getNodeById(...).subgraph` down the path. Row click centres `rootNode` (the outermost node) and does nothing when resolution fails. Unit tests with fake graphs: root node; depth-1 and depth-2 subgraph nodes; inner node `2` under subgraph `4` does not match root result `2`; missing node → `null`.

**A6. One badge module, thunks, never throw.** `web/badges/classic.js` and `nodes2.js` are not created. In the extension's `nodeCreated`, push one thunk onto `node.badges` and leave it for the node's life: `() => new window.LGraphBadge({ text })` where `text` is `badgeText(...)` for this node's result, or `""` when there is no result or badges are off. The whole thunk body is in `try/catch` returning an empty-text badge on any error (a throwing thunk blanks the Classic canvas and breaks the node in Nodes 2.0). `mountBadges` no longer adds/removes badges; it only triggers refreshes.

**A7. Refresh trigger.** On store change affecting `nodeResults` or on a badge-setting change: `app.canvas.setDirty(true, true)` immediately (Classic), and for Nodes 2.0 bump a hidden numeric setting `KikoStats.Badges.Revision` that every thunk reads via `app.extensionManager.setting.get`. Each bump is a `POST /api/settings/...`, so bumps are throttled: at most one per 500 ms (trailing edge guaranteed, so the final state always shows). `refreshScheduler({ bump, now, setTimer, interval = 500 })` is a pure-testable function: tests `first call bumps immediately`, `calls within 500 ms collapse into one trailing bump`, `no bump when nothing was requested`. The setting is registered hidden (not shown in the settings dialog).

**A8. Panel lifecycle.** `render(container)` first disposes any previous mount, then mounts; `destroy()` disposes and is safe to call repeatedly. Nothing is measured at render time: charts size themselves from a `ResizeObserver` on their canvas wrapper and skip drawing at zero width. The sidebar call is exactly the shape in findings §3 (`type: "custom"`).

**A9. Test host.** The suite never points the toolkit launcher at `/home/vito/comfy/ComfyUI`. `tools/testing/comfyui-host.mjs` keeps its own clean clone at the pinned SHA under `tools/testing/.cache/ComfyUI` (gitignored; created with `git clone` from `KIKOSTATS_COMFY_SOURCE`, default the upstream URL in CI and the local checkout path here), and runs it with the interpreter in `KIKOSTATS_TEST_PYTHON`. The loopback check watches network requests (`page.on('request')`), not console errors.

**A10. Extra browser specs (Task 10).** `badge shows on a node inside a subgraph and not on a same-numbered root node`; `badges appear on nodes of a workflow loaded from file` (both untested in the spike). If either cannot be made to work with supported APIs, stop and report.

**A11. Category.** The node's category is `🫶 ComfyAssets/🛠️ Utils`, exactly as in 0.1.3 and as KikoTools uses. The plan's bare `ComfyAssets` was wrong.

**A12. Runs in flight.** `State` gains `active: [{prompt_id: str, started: float, nodes: [NodeRecord]}]` (runs started and not ended, nodes finished so far, in finish order). `RunTracker.active() -> list[dict]` returns copies. The store's `load(state)` fills `nodeResults` from the newest active run when there is one, otherwise from the newest finished run.
