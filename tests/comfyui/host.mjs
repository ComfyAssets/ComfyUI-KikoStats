// Shared fixture and helpers for the real-host suite. Every test gets a page on the
// disposable ComfyUI, in the renderer its project starts in, and fails if any request
// leaves the machine or the page throws.

import { readFile } from 'node:fs/promises';
import { expect, test as base } from '../../tools/testing/node_modules/@playwright/test/index.mjs';
import runtime from '../../tools/testing/comfyui-runtime.json' with { type: 'json' };
import { badgeText } from '../../web/badges/index.js';

export { expect };

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const fixturePath = name => new URL(`../fixtures/workflows/${name}`, import.meta.url);
export const readWorkflow = async name => JSON.parse(await readFile(fixturePath(name), 'utf8'));
const isNetwork = url => url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'ws:' || url.protocol === 'wss:';

/** Wait until ComfyUI and KikoStats are loaded in the page. */
export async function ready(page, renderer) {
    await page.waitForFunction(() => {
        const app = window.comfyAPI?.app?.app;
        return !!app?.graph && !!globalThis.LiteGraph?.registered_node_types?.ResourceMonitor
            && !!app.extensionManager?.getSidebarTabs?.().some(tab => tab.id === 'kikostats');
    }, null, { timeout: 60000 });
    if (renderer !== undefined) await expect.poll(() => page.evaluate(() => LiteGraph.vueNodesMode)).toBe(renderer);
}

export const test = base.extend({
    page: async ({ page, context, request, baseURL }, use, testInfo) => {
        const renderer = testInfo.project.metadata.initialRenderer;
        const info = await (await request.get(`${baseURL}system_stats`)).json();
        expect(info.system.comfyui_version).toBe(runtime.serverVersion);
        expect(info.system.required_frontend_version).toBe(runtime.frontendVersion);
        expect(info.system.comfy_package_versions.find(item => item.name === 'comfyui-frontend-package')?.installed).toBe(runtime.frontendVersion);

        const leftLoopback = [];
        const pageErrors = [];
        page.on('request', seen => {
            const url = new URL(seen.url());
            if (isNetwork(url) && !LOOPBACK.has(url.hostname)) leftLoopback.push(url.href);
        });
        page.on('pageerror', error => pageErrors.push(String(error)));
        await context.route('**/*', async route => {
            const seen = route.request();
            const url = new URL(seen.url());
            if (isNetwork(url) && !LOOPBACK.has(url.hostname)) return route.abort();
            if (url.pathname.replace(/^\/api/, '') === '/settings' && seen.method() === 'GET') {
                // Every test starts from the same settings, whatever earlier tests stored.
                const response = await route.fetch();
                return route.fulfill({ json: { ...await response.json(),
                    'Comfy.VueNodes.Enabled': renderer, 'Comfy.TutorialCompleted': true, 'Comfy.Workflow.Persist': false,
                    'Comfy.Notification.ShowVersionUpdates': false, 'Comfy.ColorPalette': 'dark',
                    'KikoStats.Badges.Show': true, 'KikoStats.Badges.Content': 'time+vram', 'KikoStats.SampleInterval': 1 } });
            }
            return route.continue();
        });
        await page.goto('/', { waitUntil: 'domcontentloaded' });
        await ready(page, renderer);

        await use(page);

        await context.unrouteAll({ behavior: 'ignoreErrors' });
        expect(leftLoopback, 'requests that left this machine').toEqual([]);
        expect(pageErrors, 'uncaught errors in the page').toEqual([]);
    },
});

export const serverState = page => page.evaluate(async () => (await window.comfyAPI.api.api.fetchApi('/kikostats/state')).json());

/** Replace the graph with a workflow fixture and bring its nodes into view. */
export async function loadWorkflow(page, name) {
    const workflow = await readWorkflow(name);
    await page.evaluate(async data => {
        const app = window.comfyAPI.app.app;
        await app.loadGraphData(data);
        app.canvas.ds.scale = 0.8;
        app.canvas.ds.offset = [260, 120];
        app.canvas.setDirty(true, true);
    }, workflow);
    await expect.poll(() => page.evaluate(() => window.comfyAPI.app.app.graph.nodes.length)).toBe(workflow.nodes.length);
}

let colour = Math.floor(Math.random() * 0xfff000);

/**
 * Queue the graph and wait for KikoStats to record the run. With `fresh`, the blank image
 * gets a colour no earlier run used, so ComfyUI's cache cannot skip any node.
 */
export async function queueRun(page, { fresh = true } = {}) {
    if (fresh) {
        await page.evaluate(value => {
            const source = window.comfyAPI.app.app.graph.nodes.find(node => node.type === 'EmptyImage');
            source.widgets.find(widget => widget.name === 'color').value = value;
        }, ++colour);
    }
    const before = (await serverState(page)).runs[0]?.prompt_id ?? null;
    await page.evaluate(() => window.comfyAPI.app.app.queuePrompt(0));
    let run;
    await expect.poll(async () => {
        const state = await serverState(page);
        run = state.runs[0];
        return state.active.length === 0 && (run?.prompt_id ?? null) !== before;
    }, { timeout: 30000, intervals: [200] }).toBe(true);
    return run;
}

/** Badge text per node id of the graph on screen: from the page in Nodes 2.0, from the badge functions in Classic. */
export const badgeTexts = page => page.evaluate(() => {
    const texts = {};
    for (const node of window.comfyAPI.app.app.canvas.graph.nodes) {
        if (LiteGraph.vueNodesMode) {
            const badge = document.querySelector(`[data-node-id="${node.id}"] [data-testid="node-badge-group-extension"]`);
            texts[node.id] = badge ? badge.textContent.trim() : '';
        } else {
            texts[node.id] = node.badges.map(badge => (typeof badge === 'function' ? badge() : badge).text).filter(Boolean).join(' | ');
        }
    }
    return texts;
});

/** The badge each node of a recorded run must show, by the id of the node on screen. */
export function badgesOf(run, { content = 'time+vram', ids = record => record.display_node_id } = {}) {
    return Object.fromEntries(run.nodes.map(record => [ids(record), badgeText(record, content)]));
}

export const BADGE = /^\d+(\.\d+)?(ms|s)( · \d+(\.\d)? (MB|GB))?$|^\d+m \d\ds( · \d+(\.\d)? (MB|GB))?$/;

export async function setRenderer(page, renderer) {
    await page.evaluate(value => window.comfyAPI.app.app.ui.settings.setSettingValue('Comfy.VueNodes.Enabled', value), renderer);
    await expect.poll(() => page.evaluate(() => LiteGraph.vueNodesMode)).toBe(renderer);
}

export const setSetting = (page, id, value) => page.evaluate(([key, next]) => window.comfyAPI.app.app.extensionManager.setting.set(key, next), [id, value]);

export async function openPanel(page) {
    const panel = page.locator('.kikostats-panel');
    if (!await panel.count()) await page.evaluate(() => window.comfyAPI.app.app.extensionManager.sidebarTab.toggleSidebarTab('kikostats'));
    await expect(panel).toBeVisible();
    return panel;
}
