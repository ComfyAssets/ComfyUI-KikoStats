// Playwright configuration for the real-host suite: one disposable CPU ComfyUI, two projects
// that start in the Classic and the Nodes 2.0 renderer.

import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const port = Number(process.env.KIKOSTATS_COMFY_PORT || 8190);
if (!Number.isInteger(port) || port === 8188) throw new Error('KIKOSTATS_COMFY_PORT must be a port other than 8188');
const baseURL = `http://127.0.0.1:${port}/`;

export default defineConfig({
    testDir: '../../tests/comfyui',
    outputDir: './test-results/comfyui',
    timeout: 90000,
    workers: 1, // the two projects share one ComfyUI and its run history
    forbidOnly: Boolean(process.env.CI),
    retries: 0,
    reporter: [['list']],
    use: { baseURL, browserName: 'chromium', viewport: { width: 1600, height: 1000 }, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
    webServer: {
        command: 'node comfyui-host.mjs',
        cwd: fileURLToPath(new URL('.', import.meta.url)),
        url: `${baseURL}system_stats`,
        timeout: 300000,
        reuseExistingServer: false,
        env: { KIKOSTATS_COMFY_PORT: String(port) },
        gracefulShutdown: { signal: 'SIGTERM', timeout: 10000 },
    },
    projects: [
        { name: 'classic-start', metadata: { initialRenderer: false } },
        { name: 'nodes2-start', metadata: { initialRenderer: true } },
    ],
});
