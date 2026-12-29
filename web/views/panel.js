// The KikoStats sidebar panel: live meters, a Free memory button and the run table.

import { createButton, createScope, mountTheme } from '../ui/core.js';
import { element, ensureStylesheet } from './dom.js';
import { mountMeters } from './meters.js';
import { mountRunTable } from './run-table.js';

const FREE_REQUEST = { unload_models: true, free_memory: true };

/** Select the node a table row stands for and bring it into view. A node that is gone does nothing. */
export function focusNode(app, displayNodeId) {
    // A node inside a subgraph is reported as "4:2"; the outermost node (4) is the one on the root canvas.
    const [rootId] = String(displayNodeId).split(':');
    const node = (app.rootGraph ?? app.graph)?.getNodeById?.(rootId);
    if (!node) return;
    app.canvas.selectNode?.(node);
    app.canvas.centerOnNode?.(node);
}

function freeMemoryControl(api, scope) {
    const row = element('div', 'ks-actions');
    const button = createButton('Free memory');
    button.title = 'Unload models and free cached memory';
    const status = element('p', 'ks-error');
    status.setAttribute('role', 'alert');
    status.hidden = true;
    scope.listen(button, 'click', async () => {
        button.disabled = true;
        status.hidden = true;
        try {
            const response = await api.fetchApi('/free', { method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(FREE_REQUEST) });
            if (!response.ok) throw new Error(`ComfyUI answered with status ${response.status}`);
        } catch (error) {
            status.textContent = `Could not free memory: ${error.message}`;
            status.hidden = false;
        } finally {
            button.disabled = false;
        }
    });
    row.append(button);
    return [row, status];
}

/** Mount the panel in `container`. Returns a function that removes it; calling it twice is safe. */
export function mountPanel(container, { store, app, api, settings, onSelectNode = id => focusNode(app, id) }) {
    const scope = createScope();
    const root = element('div', 'ca-tools kikostats-panel');
    ensureStylesheet(new URL('../ui/kikostats.css', import.meta.url).href);
    mountTheme(root, settings, scope);
    scope.cleanup(mountMeters(root, { store }));
    root.append(...freeMemoryControl(api, scope));
    scope.cleanup(mountRunTable(root, { store, onSelectNode }));
    container.replaceChildren(root);
    scope.cleanup(() => root.remove());
    return () => scope.dispose();
}
