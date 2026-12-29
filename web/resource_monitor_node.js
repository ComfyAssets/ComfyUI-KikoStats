// The Resource Monitor node's view: the same meters as the sidebar panel, compact.
// The node exists so workflows saved with KikoStats 0.1 keep loading; stats no longer need it.

import { createScope, mountTheme } from './ui/core.js';
import { element, ensureStylesheet } from './views/dom.js';
import { mountMeters } from './views/meters.js';

export const LEGACY_NODE_TYPE = 'ResourceMonitor';
// Same widget name as 0.1, so saved workflows deserialize onto it.
const WIDGET_NAME = 'resource_monitor_ui';
// Fits one GPU block and the system block. The node can be resized freely.
const DEFAULT_SIZE = [320, 320];

export const isResourceMonitor = node => (node.comfyClass ?? node.type) === LEGACY_NODE_TYPE;

/** Give a new Resource Monitor node its meters. A size saved in a workflow is applied afterwards by ComfyUI. */
export function attachMetersView(node, { store, settings }) {
    const scope = createScope();
    const root = element('div', 'ca-tools kikostats-node');
    ensureStylesheet(new URL('./ui/kikostats.css', import.meta.url).href);
    mountTheme(root, settings, scope);
    scope.cleanup(mountMeters(root, { store, compact: true }));
    node.addDOMWidget(WIDGET_NAME, 'div', root, { serialize: false, hideOnZoom: false });
    node.size = [...DEFAULT_SIZE];
    const onRemoved = node.onRemoved;
    node.onRemoved = function (...args) {
        scope.dispose();
        return onRemoved?.apply(this, args);
    };
}
