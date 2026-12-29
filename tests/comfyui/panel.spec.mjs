import { badgesOf, badgeTexts, expect, loadWorkflow, openPanel, queueRun, ready, serverState, test } from './host.mjs';

const meter = (panel, label) => panel.locator('.ks-meter').filter({ has: panel.page().locator('.ks-meter-label', { hasText: new RegExp(`^${label}$`) }) });

test('panel opens and shows CPU and RAM meters', async ({ page }) => {
    const panel = await openPanel(page);

    await expect(meter(panel, 'CPU').locator('.ks-meter-value')).toHaveText(/^\d+%$/);
    await expect(meter(panel, 'RAM').locator('.ks-meter-value')).toHaveText(/^\d+(\.\d)? (MB )?\/ \d+(\.\d)? (GB|MB)$/);
    await expect.poll(() => meter(panel, 'CPU').locator('canvas').evaluate(canvas => canvas.width)).toBeGreaterThan(0);

    // A machine without a readable GPU says so; one with a GPU shows its block.
    const gpus = (await serverState(page)).samples.at(-1).gpus;
    if (gpus.length === 0) {
        await expect(panel.getByText('No GPU stats available.')).toBeVisible();
    } else {
        await expect(panel.locator('.ks-block-title').first()).toHaveText(new RegExp(`^GPU ${gpus[0].index} · `));
        await expect(panel.getByText('No GPU stats available.')).toHaveCount(0);
    }
});

test('running a workflow fills the run table, slowest first', async ({ page }) => {
    await loadWorkflow(page, 'cpu_tiny.json');
    const panel = await openPanel(page);
    const rows = panel.locator('.ks-table tbody tr');

    const run = await queueRun(page);

    expect(run.nodes).toHaveLength(3);
    const slowestFirst = [...run.nodes].sort((a, b) => b.ms - a.ms).map(node => node.title);
    await expect(rows.locator('.ks-node')).toHaveText(slowestFirst);
    await expect(panel.locator('.ks-runs .ks-note')).toHaveText('3 nodes ran');
    await expect(panel.locator('.ks-total')).toHaveText(/^total \d/);

    // The same nodes ran in the run before, so every row is compared with it.
    const again = await queueRun(page);

    expect(again.nodes).toHaveLength(3);
    await expect(rows).toHaveCount(3);
    await expect(rows.locator('td:nth-child(3)')).toHaveText([/^([+-]\d+\.\d|0\.0)$/, /^([+-]\d+\.\d|0\.0)$/, /^([+-]\d+\.\d|0\.0)$/]);
    await expect(rows.locator('.ks-node')).toHaveText([...again.nodes].sort((a, b) => b.ms - a.ms).map(node => node.title));
});

test('clicking a run-table row selects and centres that node', async ({ page }) => {
    await loadWorkflow(page, 'cpu_tiny.json');
    const panel = await openPanel(page);
    await queueRun(page);
    await expect(panel.locator('.ks-table tbody tr')).toHaveCount(3);
    // Where node 2 is on screen, measured from the middle of the canvas, and whether it is selected.
    const nodeTwo = () => page.evaluate(() => {
        const app = window.comfyAPI.app.app;
        const node = app.graph.getNodeById(2);
        const { scale, offset } = app.canvas.ds;
        const box = app.canvas.canvas.getBoundingClientRect();
        const centre = [0, 1].map(axis => (node.pos[axis] + node.size[axis] / 2 + offset[axis]) * scale);
        return { selected: Boolean(app.canvas.selected_nodes?.[node.id] ?? node.selected),
            offCentre: Math.round(Math.hypot(centre[0] - box.width / 2, centre[1] - box.height / 2)) };
    });
    await page.evaluate(() => {
        const app = window.comfyAPI.app.app;
        app.canvas.deselectAll();
        app.canvas.ds.offset = [-4000, -3000];
        app.canvas.setDirty(true, true);
    });
    const before = await nodeTwo();
    expect(before.selected).toBe(false);
    expect(before.offCentre).toBeGreaterThan(1000);

    await panel.locator('.ks-node', { hasText: 'Scale down' }).click();

    await expect.poll(nodeTwo).toEqual({ selected: true, offCentre: expect.any(Number) });
    expect((await nodeTwo()).offCentre, 'pixels between the node and the middle of the canvas').toBeLessThanOrEqual(2);
    const others = await page.evaluate(() => Object.keys(window.comfyAPI.app.app.canvas.selected_nodes ?? {}));
    expect(others).toEqual(['2']);
});

test('reload after a run restores table and badges from /kikostats/state', async ({ page }, testInfo) => {
    await loadWorkflow(page, 'cpu_tiny.json');
    const run = await queueRun(page);

    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready(page, testInfo.project.metadata.initialRenderer);
    await loadWorkflow(page, 'cpu_tiny.json');
    const panel = await openPanel(page);

    await expect(panel.locator('.ks-table tbody tr')).toHaveCount(3);
    await expect(panel.locator('.ks-runs .ks-note')).toHaveText('3 nodes ran');
    await expect.poll(() => badgeTexts(page)).toEqual(badgesOf(run));
    expect((await serverState(page)).runs[0].prompt_id, 'nothing ran again').toBe(run.prompt_id);
});

test('interrupting a run leaves no stuck state and the next run records normally', async ({ page }) => {
    // Five nodes, three of them slow on a CPU, so the interrupt lands while the run is going.
    const total = await page.evaluate(() => {
        const app = window.comfyAPI.app.app;
        app.graph.clear();
        const add = (type, values = {}) => {
            const node = LiteGraph.createNode(type);
            app.graph.add(node);
            for (const [name, value] of Object.entries(values)) node.widgets.find(widget => widget.name === name).value = value;
            return node;
        };
        const chain = [add('EmptyImage', { width: 1024, height: 1024, batch_size: 4, color: Math.floor(Math.random() * 0xffffff) }),
            ...[1, 2, 3].map(() => add('ImageBlur', { blur_radius: 31, sigma: 10 })), add('PreviewImage')];
        chain.slice(1).forEach((node, index) => chain[index].connect(0, node, 0));
        return chain.length;
    });
    const before = (await serverState(page)).runs[0]?.prompt_id ?? null;

    await page.evaluate(() => window.comfyAPI.app.app.queuePrompt(0));
    await expect.poll(async () => (await serverState(page)).active.length, { timeout: 30000, intervals: [50] }).toBe(1);
    await page.evaluate(() => window.comfyAPI.api.api.interrupt());
    await expect.poll(async () => (await serverState(page)).active.length, { timeout: 60000, intervals: [200] }).toBe(0);

    const interrupted = (await serverState(page)).runs[0];
    expect(interrupted.prompt_id).not.toBe(before);
    const history = await page.evaluate(async id => (await window.comfyAPI.api.api.fetchApi(`/history/${id}`)).json(), interrupted.prompt_id);
    expect(history[interrupted.prompt_id].status.messages.map(message => message[0]), 'ComfyUI reports the interrupt').toContain('execution_interrupted');
    expect(interrupted.nodes.length, 'the run closed with only the nodes that finished').toBeLessThan(total);
    const panel = await openPanel(page);
    await expect(panel.locator('.ks-total')).toHaveText(/^total /);
    await expect(panel.locator('.ks-runs .ks-note')).toHaveText(new RegExp(`^${interrupted.nodes.length} nodes? ran$`));

    await loadWorkflow(page, 'cpu_tiny.json');
    const next = await queueRun(page);

    expect(next.nodes).toHaveLength(3);
    await expect(panel.locator('.ks-table tbody tr')).toHaveCount(3);
    await expect(panel.locator('.ks-runs .ks-note')).toHaveText('3 nodes ran');
    await expect.poll(() => badgeTexts(page)).toEqual(badgesOf(next));
});
