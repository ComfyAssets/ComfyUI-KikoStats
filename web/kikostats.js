// KikoStats extension entry: one store, kept in step with the server, shown as node
// badges and in a sidebar tab.

import { api } from '../../scripts/api.js';
import { app } from '../../scripts/app.js';
import { CONTENT_SETTING, mountBadges, REVISION_SETTING, SHOW_SETTING } from './badges/index.js';
import { followServer } from './live.js';
import { attachMetersView, isResourceMonitor } from './resource_monitor_node.js';
import { createStore } from './store.js';
import { mountPanel } from './views/panel.js';

const INTERVAL_SETTING = 'KikoStats.SampleInterval';
const reportError = error => console.error('[KikoStats]', error);

const store = createStore();
// Listen from module load, before ComfyUI opens its websocket, so no early event is dropped.
followServer(store, api);
const badges = mountBadges({ store, app, settings: () => app.extensionManager.setting });
let disposePanel = null;

function unmountPanel() {
    disposePanel?.();
    disposePanel = null;
}

async function applySampleInterval(seconds) {
    if (!Number.isFinite(Number(seconds))) return;
    try {
        const response = await api.fetchApi('/kikostats/interval', { method: 'POST',
            headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seconds: Number(seconds) }) });
        if (!response.ok) throw new Error(`KikoStats could not set the sample interval (status ${response.status})`);
    } catch (error) {
        reportError(error);
    }
}

app.registerExtension({
    name: 'KikoStats',
    settings: [
        { id: SHOW_SETTING, category: ['KikoStats', 'Badges', 'Show'], name: 'Show time and VRAM badges on nodes',
            type: 'boolean', defaultValue: true, onChange: () => badges.refresh() },
        { id: CONTENT_SETTING, category: ['KikoStats', 'Badges', 'Content'], name: 'Badge content',
            type: 'combo', defaultValue: 'time+vram', onChange: () => badges.refresh(),
            options: [{ text: 'Time', value: 'time' }, { text: 'Time and peak VRAM', value: 'time+vram' }] },
        { id: INTERVAL_SETTING, category: ['KikoStats', 'Monitoring', 'SampleInterval'], name: 'Sample interval (seconds)',
            type: 'number', defaultValue: 1, attrs: { min: 0.5, max: 5, step: 0.5 }, onChange: applySampleInterval },
        // Not shown in the settings dialog. Nodes 2.0 re-renders badges when this changes.
        { id: REVISION_SETTING, name: 'KikoStats badge revision', type: 'hidden', defaultValue: 0 },
    ],
    nodeCreated(node) {
        // One badge function per node, for the node's life; it shows nothing until the node has a result.
        if (Array.isArray(node.badges)) node.badges.push(badges.thunkFor(node));
        if (!isResourceMonitor(node)) return;
        try {
            attachMetersView(node, { store, settings: app.ui?.settings });
        } catch (error) {
            reportError(error); // the node still loads, without its meters
        }
    },
    setup() {
        app.extensionManager.registerSidebarTab({
            id: 'kikostats',
            icon: 'pi pi-chart-line',
            title: 'KikoStats',
            tooltip: 'KikoStats',
            type: 'custom',
            // ComfyUI calls render again without destroy when the user comes back from another tab,
            // and may call destroy twice; both are safe here.
            render(container) {
                unmountPanel();
                disposePanel = mountPanel(container, { store, app, api, settings: app.ui?.settings });
            },
            destroy: unmountPanel,
        });
    },
});
