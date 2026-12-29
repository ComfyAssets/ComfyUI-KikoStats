// Node badges: the time and peak VRAM of each node in the newest run.
//
// One mechanism serves the Classic and Nodes 2.0 renderers: a function on `node.badges`
// that returns an LGraphBadge. It is added once, when the node is created, and stays for
// the node's life; with nothing to show it returns an empty badge, which neither renderer
// draws. Classic calls it on every canvas draw. Nodes 2.0 calls it again only when
// something reactive it read has changed, so every call reads a hidden revision setting,
// and a refresh bumps that setting.

import { formatBytes, formatDuration } from './format.js';

export const SHOW_SETTING = 'KikoStats.Badges.Show';
export const CONTENT_SETTING = 'KikoStats.Badges.Content';
export const REVISION_SETTING = 'KikoStats.Badges.Revision';
const REVISION_LIMIT = 1_000_000;
const REFRESH_INTERVAL_MS = 500;

/** "12.4s" or "12.4s · 9.8 GB". An unknown peak leaves the VRAM part out. */
export function badgeText(record, content) {
    const time = formatDuration(record.ms);
    const hasPeak = record.vram_peak !== null && record.vram_peak !== undefined;
    return content === 'time+vram' && hasPeak ? `${time} · ${formatBytes(record.vram_peak)}` : time;
}

const nodesOf = graph => graph?.nodes ?? graph?._nodes ?? [];

/** For every subgraph in use under `root`: the id paths ("4", "4:5") of the nodes that hold it. */
export function subgraphPaths(root) {
    const paths = new Map();
    const walk = (graph, prefix, open) => {
        for (const node of nodesOf(graph)) {
            const inner = node.subgraph;
            if (!inner || open.includes(inner)) continue;
            const path = prefix ? `${prefix}:${node.id}` : String(node.id);
            paths.set(inner, [...(paths.get(inner) ?? []), path]);
            walk(inner, path, [...open, inner]);
        }
    };
    walk(root, '', [root]);
    return paths;
}

/**
 * The ids ComfyUI reports for a node: its own id on the root graph, or the ids of the
 * subgraph nodes above it joined with ":" ("4:2"). A subgraph used twice gives two ids.
 */
export function executionIds(node, pathsFor = subgraphPaths) {
    const graph = node?.graph;
    if (!graph) return [];
    const root = graph.rootGraph ?? graph;
    if (graph === root) return [String(node.id)];
    return (pathsFor(root, graph).get(graph) ?? []).map(path => `${path}:${node.id}`);
}

/** Find the node an execution id names, and the outermost node that contains it. */
export function resolveNode(app, id) {
    let graph = app?.rootGraph ?? app?.graph;
    if (!graph || typeof id !== 'string' || !id) return null;
    const parts = id.split(':');
    let rootNode = null;
    for (const part of parts.slice(0, -1)) {
        const holder = graph.getNodeById(part);
        if (!holder?.subgraph) return null;
        rootNode ??= holder;
        graph = holder.subgraph;
    }
    const node = graph.getNodeById(parts.at(-1));
    return node ? { node, rootNode: rootNode ?? node } : null;
}

/**
 * Limits how often `bump` runs: at once when it has been quiet, otherwise once at the end
 * of the interval, so the last request is always honoured.
 */
export function refreshScheduler({ bump, now = Date.now, setTimer = setTimeout, interval = REFRESH_INTERVAL_MS }) {
    let last = -Infinity;
    let waiting = false;
    const run = () => {
        waiting = false;
        last = now();
        try { bump(); } catch { /* the next request tries again */ }
    };
    return () => {
        if (waiting) return;
        const wait = last + interval - now();
        if (wait <= 0) return run();
        waiting = true;
        setTimer(run, wait);
    };
}

// What a thunk returns when LGraphBadge itself is missing: drawn by neither renderer.
const NO_BADGE = Object.freeze({ text: '', visible: false, height: 0, getWidth: () => 0, draw() {} });

/**
 * Keeps badges in step with the store. `settings` is ComfyUI's setting store ({ get, set })
 * or a function returning it. Returns { thunkFor(node), refresh(), dispose() }.
 */
export function mountBadges({ store, app, settings, now, setTimer, interval }) {
    const settingsNow = typeof settings === 'function' ? settings : () => settings;
    let epoch = 0;
    let paths = null; // { root, map }: the subgraph paths of one root graph
    let disposed = false;
    let seenResults = store.get().nodeResults;
    // Switching workflow tabs or loading a workflow again makes new graph objects without a
    // new run, so the paths are worked out again whenever they do not cover the graph asked for.
    const pathsFor = (root, graph) => {
        if (!paths || paths.root !== root || !paths.map.has(graph)) paths = { root, map: subgraphPaths(root) };
        return paths.map;
    };

    const requestBump = refreshScheduler({ now, setTimer, interval, bump() {
        if (disposed) return; // a bump that was waiting when the badges were removed
        const current = settingsNow();
        // Each set is a POST to /api/settings, which is why it is rate-limited.
        Promise.resolve(current.set(REVISION_SETTING, ((Number(current.get(REVISION_SETTING)) || 0) + 1) % REVISION_LIMIT))
            .catch(() => {});
    } });

    function refresh() {
        if (disposed) return;
        epoch++;
        paths = null;
        app.canvas?.setDirty?.(true, true);
        // Classic redraws from setDirty alone; only Nodes 2.0 needs the revision.
        if (globalThis.LiteGraph?.vueNodesMode !== false) requestBump();
    }

    const unsubscribe = store.subscribe(state => {
        if (state.nodeResults === seenResults) return;
        seenResults = state.nodeResults;
        refresh();
    });

    function thunkFor(node) {
        let found = { epoch: -1, record: null };
        let badge = NO_BADGE;
        return () => {
            let text = '';
            try {
                const current = settingsNow();
                current.get(REVISION_SETTING); // the read Nodes 2.0 re-renders on
                if (!disposed && current.get(SHOW_SETTING) !== false) {
                    if (found.epoch !== epoch) {
                        const results = store.get().nodeResults;
                        // Ids repeat between workflows, so a result only counts for the same kind of node.
                        const kind = node.comfyClass ?? node.type;
                        const record = executionIds(node, pathsFor).map(id => results.get(id))
                            .find(candidate => candidate?.class_type === kind);
                        found = { epoch, record: record ?? null };
                    }
                    if (found.record) text = badgeText(found.record, current.get(CONTENT_SETTING));
                }
                if (badge.text !== text || badge === NO_BADGE) {
                    const Badge = globalThis.window?.LGraphBadge;
                    badge = typeof Badge === 'function' ? new Badge({ text }) : NO_BADGE;
                }
            } catch {
                // A throwing thunk blanks the Classic canvas and breaks the node in Nodes 2.0.
                badge = safeEmptyBadge();
            }
            return badge;
        };
    }

    function dispose() {
        disposed = true;
        paths = null;
        unsubscribe();
        app.canvas?.setDirty?.(true, true);
    }

    return { thunkFor, refresh, dispose };
}

function safeEmptyBadge() {
    try {
        const Badge = globalThis.window?.LGraphBadge;
        return typeof Badge === 'function' ? new Badge({ text: '' }) : NO_BADGE;
    } catch {
        return NO_BADGE;
    }
}
