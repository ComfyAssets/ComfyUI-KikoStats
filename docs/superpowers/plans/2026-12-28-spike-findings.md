# Spike findings for always-on stats (Task 0)

Date: 2026-12-28. Host: scratch clone of ComfyUI at `42fcf290e59d10fc02f0ffeda9a2be8232402b88`
(server 0.50.0), `comfyui-frontend-package` 1.62.3, `--cpu`, port 8191, own user/input/output/temp
directories, one scratch extension. Browser: Playwright Chromium (headless). No product code kept.

Frontend behaviour below was checked both in the browser and against the frontend's own source
maps (`static/assets/*.js.map`), which carry the original TypeScript.

## The four answers

### 1. Badge in Classic

`node.badges.push(thunk)` where `thunk = () => new window.LGraphBadge({ text })`.

- `node.badges` is typed `(LGraphBadge | (() => LGraphBadge))[]` and documented in
  `LGraphNode.ts` as "Extension-provided badges … Thunks are re-evaluated every frame".
- The constructor is the global `window.LGraphBadge`. `LiteGraph.LGraphBadge` is undefined.
- A thunk is re-run on every canvas draw, so changing the text needs only
  `app.canvas.setDirty(true, true)`.
- A badge with empty text draws nothing.
- A thunk that throws blanks the whole canvas (every draw fails). The thunk body must not throw.

`1.24s · 3.1 GB` rendered to the right of the node's source badge, above the title bar.

### 2. Badge in Nodes 2.0

The same `node.badges` entry is rendered by Nodes 2.0 (`usePartitionedBadges.ts`, group
`extension`, DOM `[data-testid="node-badge-group-extension"]`). One mechanism serves both
renderers, and the badge survived Classic → Nodes 2.0 → Classic → Nodes 2.0 without a reload.
No Vue internals are touched.

There is one catch, and it needs a decision:

- Nodes 2.0 reads `node.badges` inside a Vue `computed` (`node.badges.map(toValue).filter(b => b.text)`).
  The array is a plain array. Pushing, removing or changing the text later is **not** seen until
  the node component remounts (for example on a renderer switch). Measured: text change, push and
  splice all left the DOM unchanged.
- It does update when the thunk reads something reactive. Vue is not exposed to extensions
  (no `window.Vue`, no import map), so an extension cannot make its own `ref`. The reactive source
  I found on the public API is the settings store: a thunk that calls
  `app.extensionManager.setting.get("<id>")` is re-run when that setting changes.
- Measured with a hidden setting used as a revision counter: `setting.set("<id>", n)` made the
  badge appear, change and disappear live in Nodes 2.0. Each `set` sends
  `POST /api/settings/<id>` and so writes the user's settings file.
- Empty text hides the badge in Nodes 2.0 (it is filtered out).
- A thunk that throws stops that node from rendering at all in Nodes 2.0.

What works in both renderers:

1. Add one thunk per node in the extension's `nodeCreated` hook, before the node is first drawn,
   and leave it there for the node's life.
2. The thunk looks the node up in the store and returns a badge with the text, or with `""` when
   there is nothing to show. It reads the revision setting (and the two badge settings, which then
   apply live for free).
3. To refresh: `app.canvas.setDirty(true, true)` for Classic, and bump the revision setting for
   Nodes 2.0, coalesced (for example once per animation frame).

**Decision needed from the architect:** accept one small `POST /api/settings/…` per refresh, or
choose something else. I did not find another supported trigger. I did not test a node inside a
subgraph in Nodes 2.0, or badges on nodes created by loading a saved workflow.

### 3. Sidebar

```js
app.extensionManager.registerSidebarTab({
  id: "kikostats", icon: "pi pi-chart-line", title: "KikoStats", tooltip: "KikoStats",
  type: "custom",
  render(container) { /* HTMLElement */ },
  destroy() {},
});
```

- Returns `undefined`. The tab button shows the icon and `title`; `tooltip` becomes its aria-label.
- `render(container)` is called once each time the tab opens, with a **new, still detached**
  `<div>` (not connected, width and height 0 at call time). Once attached it was 312 px wide in a
  1600 px window, a plain block with automatic height inside `.sidebar-content-container`
  (full height, vertical scroll).
- `destroy()` is called when the tab is closed (button or `sidebarTab.toggleSidebarTab(id)`).
- `destroy()` is **not** called when the user switches to another sidebar tab. The container is
  removed from the DOM and `render` is called again with a new container on return.
- `app.extensionManager.unregisterSidebarTab(id)` on an open tab calls `destroy()` twice.
- Switching renderer with the tab open does not remount it.
- Also present: `app.extensionManager.sidebarTab.activeSidebarTabId`, `.toggleSidebarTab(id)`,
  `app.extensionManager.getSidebarTabs()`.

So `render` must dispose any earlier mount first, `destroy` must be safe to call twice, and
nothing may be measured at `render` time.

### 4. Hook seam and callback sequence

**Seam.** The wrapper must replace `execution.reset_progress_state` (the name `execution.py`
imported). A wrapper on `comfy_execution.progress.reset_progress_state` never fired in any run.
Both names are the same object at import, so wrap the attribute on the `execution` module:

```python
import execution, comfy_execution.progress as progress
original = execution.reset_progress_state
def wrapper(prompt_id, dynprompt, client_id=None):
    result = original(prompt_id, dynprompt, client_id)
    registry = progress.progress_registries[prompt_id]
    handler.set_registry(registry)        # a fresh handler per prompt
    registry.register_handler(handler)
    return result
execution.reset_progress_state = wrapper
```

The wrapper runs in `PromptExecutor.execute_async` before `acquire_turn` and before
`execution_start` is sent. All callbacks ran on the `prompt_worker` thread, not the server's
event loop.

**Sequences** (callbacks on our handler, in order):

- Executed node: `start_handler` → `finish_handler`. Async node: the same.
- Cached node: **nothing at all**, except a cached output node the executor visits, which gets
  `finish_handler` with no `start_handler`. Fully cached second run of a 3-node workflow:
  wrapper, `finish(3)`, `reset`. Nodes 1 and 2 were never mentioned.
- Lazy inputs: `start(lazy)` → `pending(lazy)` → the requested input's `start`/`finish` →
  `start(lazy)` → `finish(lazy)`. The input not asked for got no callbacks.
- Node raises: `start`, no `finish`, then `reset`.
- Interrupt during a node: `start`, no `finish`, then `reset`.
- Node that expands into a subgraph at run time (`{"expand": …}`): `start(12)` →
  `start(12.0.0.1)` → `finish(12.0.0.1)` → `finish(12)`. The parent gets no `pending` and no
  second `start`.
- Prompt rejected by validation (HTTP 400): nothing fires.
- `update_handler` was not exercised (no test node reported progress).

**`reset()`** fired exactly once per prompt, last, in every case: success, fully cached, error and
interrupt. It comes from `clear_progress_state` in the `finally` of `execute_async`.

**Metadata** from `handler.registry.dynprompt` (stored in `set_registry`):

- class type: `dynprompt.get_node(node_id)["class_type"]`
- title: `dynprompt.get_node(node_id).get("_meta", {}).get("title")`. The frontend sends it
  (`"_meta": {"title": "My Slow"}`). It is absent for API prompts without `_meta` and for nodes
  created by expansion.
- display node id: `dynprompt.get_display_node_id(node_id)`
- also `get_real_node_id`, `get_parent_node_id`.

Node ids seen:

| Case | `node_id` | display id | title |
|---|---|---|---|
| Ordinary node | `2` | `2` | from `_meta` |
| Node inside a frontend subgraph (subgraph node 4, inner node 2) | `4:2` | `4:2` | from `_meta` |
| Node created by run-time expansion of node 12 | `12.0.0.1` | `12` | none |

Two prompts queued back to back ran one after the other; I did not manage to get two prompts in
flight at once, so interleaving is untested.

## Where the plan disagrees with the findings

1. **Cached count (Tasks 3, 4, 10).** "Finish without start counts as cached" undercounts: only
   visited cached output nodes get that callback (1 of 3 in the fully cached run, 0 of 1 in the
   partly cached run). `RunRecord.cached` needs another source. Total prompt nodes minus started
   nodes is not right either, because it also counts lazy branches that were skipped. The
   server's `execution_cached` message has the list but goes only to the tab that queued.
2. **Run start signal (Task 7).** `execution_start` is sent with `broadcast=False`
   (`execution.py`, `execute_async`), so only the tab that queued the prompt gets it. Other tabs
   would keep the old badges. A broadcast run-start event of our own, sent from the wrapper, is
   needed; the plan's event list has no name for it. Read from the code, not tested with two tabs.
3. **Expanded nodes (Tasks 3, 4, Review Focus 3).** Children report the parent's display id, and
   the parent's own time already includes them. Keeping every `node_id` as a row gives duplicate
   rows for one visible node and counts the time twice. The test example `"12:3"` → display `"12"`
   mixes two cases: real expansion ids look like `12.0.0.1`, and `4:2` is a frontend subgraph id
   whose display id is itself. Resetting the CUDA peak at a child's start also shortens the
   parent's peak window.
4. **Subgraph nodes (Tasks 7, 8).** `nodeResults.get(String(node.id))` is wrong inside a subgraph:
   the inner node's own id is `2`, its result is keyed `4:2`, and it could pick up the result of a
   root node `2`. The key has to be the path of subgraph node ids plus the node id. The node lives
   at `rootGraph.getNodeById(4).subgraph.getNodeById(2)`, not on the root graph. The subgraph node
   itself (4) gets no record. Row click needs the same lookup.
5. **Badges (Task 8).** `classic.js` and `nodes2.js` collapse into one module. "Removes badges it
   added when the result is gone" does not work in Nodes 2.0; return empty text instead and keep
   the thunk. The refresh trigger in answer 2 is new work the plan does not have.
6. **Panel lifecycle (Task 7).** `mountPanel(...) -> dispose()` cannot rely on `destroy`; see
   answer 3.
7. **Host (Tasks 0, 10).** The toolkit launcher refuses a checkout with modified tracked files, and
   `/home/vito/comfy/ComfyUI` has two deleted tracked files, so the suite needs its own clean
   clone. I ran a scratch clone with the launcher's flags by hand rather than through the launcher.
   Core frontend code logs CSP errors for `cloud.comfy.org` and `huggingface.co` on load; nothing
   reached the network, but the "no request leaves loopback" check should watch requests, not
   console errors.

Things the plan assumed that held: `registerSidebarTab` exists with the expected shape; the
progress-handler seam exists and sees lazy pauses; `app.canvas.centerOnNode` exists (not
exercised); start-without-finish on error and interrupt matches
`test_run_end_closes_nodes_left_running`; the lazy sequence matches `test_pending_pauses_the_clock`.

## Evidence

Screenshots and logs are in the session scratch directory and are not committed:
`/tmp/claude-1000/s/589881490355/scratchpad/spike/shots/` (`07-classic-live-update.png`,
`08-nodes2-after-roundtrip.png`, `09-sidebar-classic.png`, `10-sidebar-nodes2.png`) and
`/tmp/claude-1000/s/589881490355/scratchpad/spike/hook.jsonl`. They will not survive a reboot.
