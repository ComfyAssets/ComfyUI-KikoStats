// Starts a disposable CPU-only ComfyUI for the browser suite.
//
// The suite never uses an existing ComfyUI checkout or a running ComfyUI. It keeps its own
// clean clone at the pinned revision under tools/testing/.cache/ComfyUI and runs it, through
// the ComfyAssets Toolkit launcher, with temporary user, input, output and temp directories
// and KikoStats as the only custom node.
//
//   KIKOSTATS_COMFY_SOURCE  where to clone ComfyUI from (default: the upstream repository;
//                           a local checkout path avoids the download)
//   KIKOSTATS_TEST_PYTHON   interpreter that has ComfyUI's requirements (default: python)
//   KIKOSTATS_COMFY_PORT    port on 127.0.0.1 (default: 8190)
//
// `node comfyui-host.mjs --prepare` only makes the clone and prints its path.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launchComfyHost } from '@comfyassets/toolkit/testing/host';
import runtime from './comfyui-runtime.json' with { type: 'json' };

const here = dirname(fileURLToPath(import.meta.url));
export const repositoryRoot = resolve(here, '../..');
export const checkoutPath = join(here, '.cache', 'ComfyUI');
export const DEFAULT_PORT = 8190;

const git = (args, options = {}) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options }).trim();
const headOf = path => { try { return git(['-C', path, 'rev-parse', 'HEAD']); } catch { return null; } };

/** Make sure tools/testing/.cache/ComfyUI is a clean clone at the pinned revision. Returns its path. */
export async function ensureCheckout({ source = process.env.KIKOSTATS_COMFY_SOURCE || runtime.repository, pins = runtime } = {}) {
    if (headOf(checkoutPath) !== pins.revision) {
        await rm(checkoutPath, { recursive: true, force: true });
        await mkdir(dirname(checkoutPath), { recursive: true });
        git(['clone', '--quiet', '--no-checkout', source, checkoutPath]);
        try {
            git(['-C', checkoutPath, 'checkout', '--quiet', '--detach', pins.revision]);
        } catch {
            // The revision was not among the branches the clone fetched: ask for it by name.
            git(['-C', checkoutPath, 'fetch', '--quiet', 'origin', pins.revision]);
            git(['-C', checkoutPath, 'checkout', '--quiet', '--detach', pins.revision]);
        }
    }
    if (headOf(checkoutPath) !== pins.revision) throw new Error(`Could not check out ComfyUI ${pins.revision} from ${source}`);
    if (git(['-C', checkoutPath, 'status', '--porcelain', '--untracked-files=no'])) {
        throw new Error(`${checkoutPath} has modified files; delete it and run again`);
    }
    return checkoutPath;
}

export async function launchKikoStatsHost({ port = DEFAULT_PORT, forwardOutput = true } = {}) {
    if (!Number.isInteger(port) || port === 8188) throw new Error('Use a port other than 8188, the usual port of a real ComfyUI');
    return launchComfyHost({
        checkout: await ensureCheckout(),
        repository: repositoryRoot,
        pluginName: 'kikostats',
        python: process.env.KIKOSTATS_TEST_PYTHON || 'python',
        port,
        pins: runtime,
        logPath: join(here, 'test-results', 'comfyui-host.log'),
        forwardOutput,
    });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    try {
        if (process.argv.includes('--prepare')) {
            console.log(await ensureCheckout());
        } else {
            const host = await launchKikoStatsHost({ port: Number(process.env.KIKOSTATS_COMFY_PORT || DEFAULT_PORT) });
            const stop = () => { host.stop().catch(error => { console.error(error.message); process.exitCode = 1; }); };
            process.once('SIGINT', stop);
            process.once('SIGTERM', stop);
            const result = await host.finished;
            if (result.code) console.error(`ComfyUI host exited with status ${result.code}; see tools/testing/test-results/comfyui-host.log`);
            process.exitCode = result.code;
        }
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
