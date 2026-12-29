# Testing KikoStats

Three suites. None of them touches a running ComfyUI, its configuration or a GPU.

| Suite | Command | What it covers |
|---|---|---|
| Python unit tests | `make coverage` | hardware readers, sampler, run tracker, ComfyUI hook, routes, the legacy node |
| JavaScript unit tests | `make test-js` | store, formatters, charts, run table, meters, badges, the pinned toolkit copy |
| Browser suite | `make test-comfyui` | the panel, badges and the legacy node in a real ComfyUI, Classic and Nodes 2.0 |

`make test-all` runs all three.

## Python unit tests

```sh
make setup        # once: creates .venv and installs requirements-dev.txt
make coverage     # pytest tests/unit with the 80% coverage gate
```

The tests fake `pynvml`, `psutil`, `torch` and ComfyUI's `execution` and
`comfy_execution.progress` modules through `sys.modules`, so they need neither ComfyUI nor
a GPU. Torch is deliberately not in `requirements-dev.txt`.

## JavaScript unit tests

```sh
npm ci --ignore-scripts --prefix tools/testing    # once
make test-js                                      # node --test tests/js/*.test.mjs
```

They run in Node with no browser. `toolkit-pin.test.mjs` fails if `web/ui/core.js` or
`web/ui/controls.css` differ from the ComfyAssets Toolkit commit recorded in
`web/ui/TOOLKIT.md`.

## Browser suite

`tools/testing/comfyui-host.mjs` starts a disposable ComfyUI for the suite:

- It keeps **its own clean clone** of ComfyUI at the revision pinned in
  `tools/testing/comfyui-runtime.json`, under `tools/testing/.cache/ComfyUI` (not committed).
  It never runs an existing checkout.
- It runs with `--cpu --offline`, on `127.0.0.1`, with temporary user, input, output and temp
  directories, an in-memory database, and KikoStats as the only custom node. The files
  installed are the ones git tracks in this repository, so **stage new files** (`git add`)
  before running the suite.
- It installs nothing. The Python interpreter you point it at must already have ComfyUI's
  requirements, including the pinned `comfyui-frontend-package`.

Settings (environment variables):

| Variable | Meaning | Default |
|---|---|---|
| `KIKOSTATS_COMFY_SOURCE` | where to clone ComfyUI from; a local checkout path avoids the download | the upstream repository |
| `KIKOSTATS_TEST_PYTHON` | interpreter with ComfyUI's requirements | `python` |
| `KIKOSTATS_COMFY_PORT` | port on 127.0.0.1; 8188 is refused | `8190` |

```sh
npm ci --ignore-scripts --prefix tools/testing
npx --prefix tools/testing playwright install chromium     # once
KIKOSTATS_COMFY_SOURCE=/path/to/ComfyUI \
KIKOSTATS_TEST_PYTHON=/path/to/ComfyUI/venv/bin/python \
make test-comfyui
```

The suite has two projects, `classic-start` and `nodes2-start`, which run the same specs
with ComfyUI starting in the Classic and in the Nodes 2.0 renderer. They share one server,
one after the other, so the server's run history carries over between tests; the specs are
written for that.

Every test also fails if the page makes a request that leaves the machine (such requests
are blocked and recorded), or if the page throws an uncaught error.

Logs, traces and failure screenshots go to `tools/testing/test-results/`.

### What the browser suite does not cover

- **A root node with the same number as a node inside a subgraph.** Frontend 1.62.3
  renumbers nodes so that ids are unique across a workflow, so this cannot be built in the
  browser. It is covered by unit tests only (`tests/js/badge-ids.test.mjs`,
  `tests/js/badge-thunk.test.mjs`).
- **"No GPU stats available."** is asserted only when the test machine reports no GPU. On a
  machine with an NVIDIA GPU the server reads it even with `--cpu`, and the test checks the
  GPU block instead.
- **Peak VRAM values.** The host runs on the CPU. Readers and the peak counter are covered
  by unit tests with fakes.
- **Two prompts in flight at once**, and **step timings long enough to give non-zero
  deltas**. Both are unit-tested.

## Writing tests

Write the failing test first. Python coverage must stay at or above 80%
(`--cov-fail-under=80`). Never point a test at a real ComfyUI installation.

## Continuous integration

`.github/workflows/ci.yml` runs the Python tests on 3.10 and 3.13, the JavaScript tests,
and the browser suite on Ubuntu with CPU torch and the pinned ComfyUI.

## Releasing

1. Bump `version` in `pyproject.toml` and merge to `main`.
2. `.github/workflows/publish.yml` runs on any push to `main` that changes
   `pyproject.toml` and sends the package to the [Comfy Registry](https://registry.comfy.org)
   (node `kikostats`, publisher `kiko9`) with the `REGISTRY_ACCESS_TOKEN` secret. It can
   also be started by hand from the Actions tab.

The registry package is the tracked files minus the rules in `.comfyignore`: tests, test
tooling, docs, screenshots and CI files stay on GitHub only. Every rule there starts with
`/` so it cannot match a folder inside `kikostats/` or `web/`;
`tests/unit/test_package_contents.py` checks that and that nothing ComfyUI needs at run
time is left out.
