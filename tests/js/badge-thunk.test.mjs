import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

import { mountBadges, REVISION_SETTING } from '../../web/badges/index.js';
import { createStore } from '../../web/store.js';

class FakeBadge {
    constructor({ text }) { this.text = text; }
}
const record = (id, ms = 12400, vramPeak = null) => ({ prompt_id: 'p', node_id: id, display_node_id: id,
    class_type: 'KSampler', title: 'KSampler', ms, vram_peak: vramPeak });

function harness({ vue = true, values = {} } = {}) {
    const root = { nodes: [], getNodeById: id => root.nodes.find(node => String(node.id) === String(id)) ?? null };
    root.rootGraph = root;
    const settings = { values: { 'KikoStats.Badges.Show': true, 'KikoStats.Badges.Content': 'time+vram', [REVISION_SETTING]: 0, ...values },
        reads: [], sets: [],
        get(id) { settings.reads.push(id); return settings.values[id]; },
        set(id, value) { settings.sets.push([id, value]); settings.values[id] = value; return Promise.resolve(); } };
    const app = { rootGraph: root, graph: root, dirty: 0, canvas: { setDirty: () => app.dirty++ } };
    const store = createStore();
    globalThis.LiteGraph = { vueNodesMode: vue };
    const timers = [];
    const badges = mountBadges({ store, app, settings: () => settings, now: () => 0, setTimer: callback => timers.push(callback) });
    const node = (id, type = 'KSampler') => { const made = { id, type, graph: root, badges: [] }; root.nodes.push(made); return made; };
    return { root, settings, app, store, badges, node, timers };
}

beforeEach(() => { globalThis.window = { LGraphBadge: FakeBadge }; });
afterEach(() => { delete globalThis.window; delete globalThis.LiteGraph; });

test('badge thunk: shows the result of its node and nothing for other nodes', () => {
    const { store, badges, node } = harness();
    const [two, three] = [node(2), node(3)];
    two.badges.push(badges.thunkFor(two));
    three.badges.push(badges.thunkFor(three));
    store.runStarted('p', 1);

    store.addNode(record('2', 12400, 9.8 * 1024 ** 3));

    assert.equal(two.badges[0]().text, '12.4s · 9.8 GB');
    assert.equal(three.badges[0]().text, '');
    assert.ok(two.badges[0]() instanceof FakeBadge);
});

test('badge thunk: the next run clears the badge until the node runs again', () => {
    const { store, badges, node } = harness();
    const two = node(2);
    const thunk = badges.thunkFor(two);
    store.runStarted('p', 1);
    store.addNode(record('2'));
    assert.equal(thunk().text, '12.4s');

    store.runStarted('q', 2);

    assert.equal(thunk().text, '');
});

test('badge thunk: follows the content setting and the show setting', () => {
    const { store, badges, node, settings } = harness();
    const thunk = badges.thunkFor(node(2));
    store.runStarted('p', 1);
    store.addNode(record('2', 840, 512 * 1024 ** 2));

    settings.values['KikoStats.Badges.Content'] = 'time';
    badges.refresh();
    assert.equal(thunk().text, '840ms');
    settings.values['KikoStats.Badges.Show'] = false;
    badges.refresh();
    assert.equal(thunk().text, '');
});

test('badge thunk: reads the revision setting on every call so Nodes 2.0 re-renders it', () => {
    const { badges, node, settings } = harness();
    const thunk = badges.thunkFor(node(2));

    thunk();
    settings.reads.length = 0;
    thunk();

    assert.ok(settings.reads.includes(REVISION_SETTING));
});

test('badge thunk: reuses the badge object while its text is unchanged', () => {
    const { store, badges, node } = harness();
    const thunk = badges.thunkFor(node(2));
    store.runStarted('p', 1);
    store.addNode(record('2'));

    assert.equal(thunk(), thunk());
});

test('badge thunk: never throws, whatever breaks', () => {
    const { store, badges, node, settings } = harness();
    const two = node(2);
    const thunk = badges.thunkFor(two);
    store.runStarted('p', 1);
    store.addNode(record('2'));

    settings.get = () => { throw new Error('settings are gone'); };
    assert.equal(thunk().text, '');
    two.graph = { get rootGraph() { throw new Error('graph is gone'); } };
    badges.refresh();
    assert.equal(thunk().text, '');
    globalThis.window = {};
    assert.equal(thunk().text, '');
    delete globalThis.window;
    assert.equal(thunk().text, '');
});

test('badge thunk: a node inside a subgraph shows its own result, not a same-numbered root node', () => {
    const { root, store, badges, node } = harness();
    const rootTwo = node(2);
    const subgraph = { nodes: [], rootGraph: root, getNodeById: id => subgraph.nodes.find(item => String(item.id) === String(id)) ?? null };
    const innerTwo = { id: 2, type: 'KSampler', graph: subgraph, badges: [] };
    subgraph.nodes.push(innerTwo);
    root.nodes.push({ id: 4, graph: root, subgraph, badges: [] });
    store.runStarted('p', 1);

    store.addNode(record('4:2', 3100));

    assert.equal(badges.thunkFor(innerTwo)().text, '3.10s');
    assert.equal(badges.thunkFor(rootTwo)().text, '');
});

test('mountBadges: a change in node results redraws the canvas and bumps the revision in Nodes 2.0', () => {
    const { store, app, settings } = harness({ vue: true });

    store.runStarted('p', 1);

    assert.equal(app.dirty, 1);
    assert.deepEqual(settings.sets, [[REVISION_SETTING, 1]]);
});

test('mountBadges: in the Classic renderer nothing is written to the settings', () => {
    const { store, app, settings } = harness({ vue: false });

    store.runStarted('p', 1);

    assert.equal(app.dirty, 1);
    assert.deepEqual(settings.sets, []);
});

test('mountBadges: samples alone trigger nothing', () => {
    const { store, app, settings } = harness();

    store.addSample({ t: 1, gpus: [] });

    assert.equal(app.dirty, 0);
    assert.deepEqual(settings.sets, []);
});

test('mountBadges: the revision wraps instead of growing for ever', () => {
    const { store, settings } = harness({ values: { [REVISION_SETTING]: 999999 } });

    store.runStarted('p', 1);

    assert.deepEqual(settings.sets, [[REVISION_SETTING, 0]]);
});

test('mountBadges: after dispose badges are empty and nothing more is triggered', () => {
    const { store, badges, node, app } = harness();
    const thunk = badges.thunkFor(node(2));
    store.runStarted('p', 1);
    store.addNode(record('2'));

    badges.dispose(); // redraws once so Classic drops the badges
    const dirtyBefore = app.dirty;
    store.runStarted('q', 2);

    assert.equal(thunk().text, '');
    assert.equal(app.dirty, dirtyBefore);
});

test('badge thunk: a result left by another workflow does not land on a different kind of node', () => {
    const { store, badges, node } = harness();
    const sameKind = node(2, 'KSampler');
    const otherKind = node(3, 'VAEDecode');
    const renamedByFrontend = { id: 4, type: 'Something', comfyClass: 'KSampler', graph: sameKind.graph, badges: [] };
    store.runStarted('p', 1);

    store.addNode(record('2'));
    store.addNode(record('3'));
    store.addNode(record('4'));

    assert.equal(badges.thunkFor(sameKind)().text, '12.4s');
    assert.equal(badges.thunkFor(otherKind)().text, '');
    assert.equal(badges.thunkFor(renamedByFrontend)().text, '12.4s');
});
