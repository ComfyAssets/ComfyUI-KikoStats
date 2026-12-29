// KikoStats extension entry: one store, kept in step with the server, shown in a sidebar tab.

import { api } from '../../scripts/api.js';
import { app } from '../../scripts/app.js';
import { followServer } from './live.js';
import { createStore } from './store.js';
import { mountPanel } from './views/panel.js';

const store = createStore();
// Listen from module load, before ComfyUI opens its websocket, so no early event is dropped.
followServer(store, api);
let disposePanel = null;

function unmountPanel() {
    disposePanel?.();
    disposePanel = null;
}

app.registerExtension({
    name: 'KikoStats',
    settings: [
        { id: 'KikoStats.Badges.Show', category: ['KikoStats', 'Badges', 'Show'], name: 'Show time and VRAM badges on nodes',
            type: 'boolean', defaultValue: true },
        { id: 'KikoStats.Badges.Content', category: ['KikoStats', 'Badges', 'Content'], name: 'Badge content',
            type: 'combo', defaultValue: 'time+vram',
            options: [{ text: 'Time', value: 'time' }, { text: 'Time and peak VRAM', value: 'time+vram' }] },
        { id: 'KikoStats.SampleInterval', category: ['KikoStats', 'Monitoring', 'SampleInterval'], name: 'Sample interval (seconds)',
            type: 'number', defaultValue: 1, attrs: { min: 0.5, max: 5, step: 0.5 } },
    ],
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
