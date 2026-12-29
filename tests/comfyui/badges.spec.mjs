import { BADGE, badgesOf, badgeTexts, expect, loadWorkflow, openPanel, queueRun, readWorkflow, setRenderer, setSetting, test } from './host.mjs';

const noneBadged = { 1: '', 2: '', 3: '' };

test('executed nodes get badges; a second, cached run clears them and the table shows only the nodes that ran', async ({ page }) => {
    // The server keeps the last run of earlier tests, so a freshly loaded workflow may start
    // with that run's badges. What counts is that they become this run's.
    await loadWorkflow(page, 'cpu_tiny.json');

    const first = await queueRun(page);

    expect(first.nodes).toHaveLength(3);
    await expect.poll(() => badgeTexts(page)).toEqual(badgesOf(first));
    expect(Object.values(badgesOf(first))).toEqual([expect.stringMatching(BADGE), expect.stringMatching(BADGE), expect.stringMatching(BADGE)]);

    const cached = await queueRun(page, { fresh: false });

    expect(cached.nodes, 'nothing ran: every node was cached').toHaveLength(0);
    await expect.poll(() => badgeTexts(page)).toEqual(noneBadged);
    const panel = await openPanel(page);
    await expect(panel.locator('.ks-runs .ks-note')).toHaveText('0 nodes ran');
    await expect(panel.locator('.ks-table')).toBeHidden();
});

test('badges survive switching renderer both ways', async ({ page }, testInfo) => {
    const initial = testInfo.project.metadata.initialRenderer;
    await loadWorkflow(page, 'cpu_tiny.json');
    const texts = badgesOf(await queueRun(page));
    await expect.poll(() => badgeTexts(page)).toEqual(texts);

    await setRenderer(page, !initial);
    await expect.poll(() => badgeTexts(page)).toEqual(texts);

    await setRenderer(page, initial);
    await expect.poll(() => badgeTexts(page)).toEqual(texts);
});

test('turning KikoStats.Badges.Show off removes badges', async ({ page }) => {
    await loadWorkflow(page, 'cpu_tiny.json');
    const texts = badgesOf(await queueRun(page));
    await expect.poll(() => badgeTexts(page)).toEqual(texts);

    await setSetting(page, 'KikoStats.Badges.Show', false);
    await expect.poll(() => badgeTexts(page)).toEqual(noneBadged);

    await setSetting(page, 'KikoStats.Badges.Show', true);
    await expect.poll(() => badgeTexts(page)).toEqual(texts);
});

// A root node with the same number as a node inside a subgraph cannot be made in this
// frontend, which renumbers nodes so ids are unique. That case is covered by the unit tests
// in tests/js/badge-ids.test.mjs and tests/js/badge-thunk.test.mjs only.
test('badge shows on a node inside a subgraph', async ({ page }) => {
    await loadWorkflow(page, 'cpu_tiny.json');
    const ids = await page.evaluate(() => {
        const app = window.comfyAPI.app.app;
        const made = app.graph.convertToSubgraph(new Set([app.graph.nodes.find(node => node.type === 'ImageScale')]));
        app.canvas.setDirty(true, true);
        return { host: String(made.node.id), inner: String(made.subgraph.nodes[0].id) };
    });

    const run = await queueRun(page);

    const innerId = `${ids.host}:${ids.inner}`;
    expect(run.nodes.map(node => node.node_id).sort()).toEqual(['1', '3', innerId].sort());
    // On the root graph: the two plain nodes have badges, the subgraph node has none of its own.
    const texts = badgesOf(run);
    await expect.poll(() => badgeTexts(page)).toEqual({ 1: texts['1'], 3: texts['3'], [ids.host]: '' });
    // Inside the subgraph: the inner node shows its own result.
    await page.evaluate(() => {
        const app = window.comfyAPI.app.app;
        app.canvas.setGraph(app.graph.nodes.find(node => node.subgraph).subgraph);
        app.canvas.ds.scale = 0.8;
        app.canvas.ds.offset = [400, 160];
        app.canvas.setDirty(true, true);
    });
    expect(texts[innerId]).toMatch(BADGE);
    await expect.poll(() => badgeTexts(page)).toEqual({ [ids.inner]: texts[innerId] });
    await page.evaluate(() => window.comfyAPI.app.app.canvas.setGraph(window.comfyAPI.app.app.graph));
});

test('badges appear on nodes of a workflow loaded from file', async ({ page }) => {
    const text = JSON.stringify(await readWorkflow('cpu_tiny.json'));
    await page.evaluate(async json => {
        const app = window.comfyAPI.app.app;
        app.graph.clear();
        await app.handleFile(new File([json], 'cpu_tiny.json', { type: 'application/json' }));
    }, text);
    await expect.poll(() => page.evaluate(() => window.comfyAPI.app.app.graph.nodes.map(node => node.type).sort())).toEqual(['EmptyImage', 'ImageScale', 'PreviewImage']);
    await page.evaluate(() => {
        const app = window.comfyAPI.app.app;
        app.canvas.ds.scale = 0.8;
        app.canvas.ds.offset = [260, 120];
        app.canvas.setDirty(true, true);
    });

    const run = await queueRun(page);

    expect(run.nodes).toHaveLength(3);
    await expect.poll(() => badgeTexts(page)).toEqual(badgesOf(run));
});
