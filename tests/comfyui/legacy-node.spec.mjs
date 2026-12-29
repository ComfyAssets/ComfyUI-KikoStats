import { expect, readWorkflow, test } from './host.mjs';

test('legacy workflow with ResourceMonitor loads and shows meters', async ({ page }) => {
    const text = JSON.stringify(await readWorkflow('legacy_resource_monitor.json'));
    await page.evaluate(async json => {
        const app = window.comfyAPI.app.app;
        app.graph.clear();
        await app.handleFile(new File([json], 'legacy_resource_monitor.json', { type: 'application/json' }));
    }, text);
    const node = () => page.evaluate(() => {
        const found = window.comfyAPI.app.app.graph.nodes.find(item => item.type === 'ResourceMonitor');
        return found ? { size: [...found.size].map(Math.round), widgets: found.widgets.map(widget => widget.name),
            outputs: found.outputs.map(output => `${output.name}:${output.type}`) } : null;
    });

    await expect.poll(node).toEqual({ size: [420, 700], widgets: ['resource_monitor_ui'], outputs: ['stats:STRING', 'json_data:STRING'] });
    await page.evaluate(() => {
        const app = window.comfyAPI.app.app;
        app.canvas.ds.scale = 0.8;
        app.canvas.ds.offset = [260, 40];
        app.canvas.setDirty(true, true);
    });
    const view = page.locator('.kikostats-node');
    await expect(view).toHaveCount(1);
    const value = label => view.locator('.ks-meter').filter({ has: page.locator('.ks-meter-label', { hasText: new RegExp(`^${label}$`) }) }).locator('.ks-meter-value');
    await expect(value('CPU')).toHaveText(/^\d+%$/);
    await expect(value('RAM')).toHaveText(/\d (GB|MB)$/);
    await expect.poll(() => view.locator('canvas').evaluateAll(charts => charts.length > 0 && charts.every(chart => chart.width > 0))).toBe(true);
});
