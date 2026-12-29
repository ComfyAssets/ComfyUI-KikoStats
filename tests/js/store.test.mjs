import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createStore } from '../../web/store.js';

const sample = t => ({ t, cpu: 1, ram_used: 2, ram_total: 3, gpus: [] });
const node = (promptId, id, ms = 1000, extra = {}) => ({ prompt_id: promptId, node_id: id, display_node_id: id,
    class_type: 'KSampler', title: `Node ${id}`, ms, vram_peak: null, ...extra });
const run = (promptId, nodes = [], started = 1) => ({ prompt_id: promptId, started, ms: 5000, vram_peak: null, nodes });
const quiet = { onError() {} };

test('store: starts empty', () => {
    const state = createStore().get();

    assert.deepEqual(state.samples, []);
    assert.deepEqual(state.runs, []);
    assert.equal(state.selectedRun, null);
    assert.equal(state.activeRun, null);
    assert.equal(state.nodeResults.size, 0);
    assert.equal(state.capabilities, null);
});

test("store: load fills samples, runs and newest run's nodeResults", () => {
    const store = createStore();

    store.load({ capabilities: { nvml: true, psutil: true, cuda: true, per_node: true },
        samples: [sample(1), sample(2)],
        runs: [run('new', [node('new', '1'), node('new', '4:2')]), run('old', [node('old', '9')])], active: [] });

    const state = store.get();
    assert.equal(state.capabilities.per_node, true);
    assert.deepEqual(state.samples.map(item => item.t), [1, 2]);
    assert.deepEqual(state.runs.map(item => item.prompt_id), ['new', 'old']);
    assert.deepEqual([...state.nodeResults.keys()], ['1', '4:2']);
    assert.equal(state.activeRun, null);
});

test('store: load prefers the newest run in flight for nodeResults', () => {
    const store = createStore();

    store.load({ capabilities: {}, samples: [], runs: [run('done', [node('done', '9')])],
        active: [{ prompt_id: 'first', started: 5, nodes: [node('first', '7')] },
            { prompt_id: 'second', started: 6, nodes: [node('second', '1')] }] });

    const state = store.get();
    assert.deepEqual([...state.nodeResults.keys()], ['1']);
    assert.deepEqual(state.activeRun, { prompt_id: 'second', started: 6, nodes: [node('second', '1')] });
});

test('store: load tolerates a state without an active list or with junk', () => {
    const store = createStore();

    store.load({ capabilities: {}, samples: null, runs: [run('a', [node('a', '1')])] });
    assert.deepEqual([...store.get().nodeResults.keys()], ['1']);

    store.load(null);
    assert.deepEqual(store.get().runs.map(item => item.prompt_id), ['a']);
});

test('store: load caps samples and runs', () => {
    const store = createStore({ maxSamples: 3, maxRuns: 2 });

    store.load({ capabilities: {}, samples: [1, 2, 3, 4, 5].map(sample), runs: ['c', 'b', 'a'].map(id => run(id)), active: [] });

    assert.deepEqual(store.get().samples.map(item => item.t), [3, 4, 5]);
    assert.deepEqual(store.get().runs.map(item => item.prompt_id), ['c', 'b']);
});

test('store: addSample caps at 120', () => {
    const store = createStore();

    for (let t = 0; t < 130; t++) store.addSample(sample(t));

    assert.equal(store.get().samples.length, 120);
    assert.equal(store.get().samples[0].t, 10);
    assert.equal(store.get().samples.at(-1).t, 129);
});

test('store: addNode keys by display_node_id', () => {
    const store = createStore();
    store.runStarted('p', 10);

    store.addNode(node('p', '4:2', 1500));
    store.addNode(node('p', '4:2', 2500));
    store.addNode(node('p', '3'));

    const state = store.get();
    assert.deepEqual([...state.nodeResults.keys()], ['4:2', '3']);
    assert.equal(state.nodeResults.get('4:2').ms, 2500);
    assert.deepEqual(state.activeRun.nodes.map(item => [item.node_id, item.ms]), [['4:2', 2500], ['3', 1000]]);
});

test('store: runStarted clears nodeResults and notifies', () => {
    const store = createStore();
    store.load({ capabilities: {}, samples: [], runs: [run('a', [node('a', '1')])], active: [] });
    let calls = 0;
    store.subscribe(() => calls++);

    store.runStarted('b', 42);

    assert.equal(store.get().nodeResults.size, 0);
    assert.deepEqual(store.get().activeRun, { prompt_id: 'b', started: 42, nodes: [] });
    assert.equal(calls, 1);
});

test('store: a node from a run whose start was missed starts that run', () => {
    const store = createStore();
    store.load({ capabilities: {}, samples: [], runs: [run('a', [node('a', '1')])], active: [] });

    store.addNode(node('b', '2'));

    assert.deepEqual([...store.get().nodeResults.keys()], ['2']);
    assert.equal(store.get().activeRun.prompt_id, 'b');
});

test('store: a node from an older run still in flight does not replace the newest run', () => {
    const store = createStore();
    store.runStarted('first', 1);
    store.runStarted('second', 2);

    store.addNode(node('first', '7'));
    store.addNode(node('second', '1'));

    assert.deepEqual([...store.get().nodeResults.keys()], ['1']);
});

test('store: addRun caps at 10 newest first', () => {
    const store = createStore();

    for (let index = 0; index < 12; index++) store.addRun(run(`p${index}`));

    assert.deepEqual(store.get().runs.map(item => item.prompt_id),
        ['p11', 'p10', 'p9', 'p8', 'p7', 'p6', 'p5', 'p4', 'p3', 'p2']);
});

test('store: addRun ends the run in flight and keeps its node results', () => {
    const store = createStore();
    store.runStarted('p', 1);
    store.addNode(node('p', '1'));

    store.addRun(run('p', [node('p', '1'), node('p', '2')]));

    assert.equal(store.get().activeRun, null);
    assert.deepEqual([...store.get().nodeResults.keys()], ['1', '2']);
});

test('store: a fully cached run leaves no node results', () => {
    const store = createStore();
    store.load({ capabilities: {}, samples: [], runs: [run('a', [node('a', '1')])], active: [] });
    store.runStarted('b', 2);

    store.addRun(run('b', []));

    assert.equal(store.get().nodeResults.size, 0);
    assert.deepEqual(store.get().runs.map(item => item.prompt_id), ['b', 'a']);
});

test('store: an older run ending does not disturb the newest run in flight', () => {
    const store = createStore();
    store.runStarted('first', 1);
    store.runStarted('second', 2);
    store.addNode(node('second', '1'));

    store.addRun(run('first', [node('first', '7')]));

    assert.equal(store.get().activeRun.prompt_id, 'second');
    assert.deepEqual([...store.get().nodeResults.keys()], ['1']);
});

test('store: the same run added twice is kept once', () => {
    const store = createStore();

    store.addRun(run('a'));
    store.addRun(run('a'));

    assert.equal(store.get().runs.length, 1);
});

test('store: previousOf returns the run before', () => {
    const store = createStore();
    ['a', 'b', 'c'].forEach(id => store.addRun(run(id)));
    store.runStarted('d', 9);

    assert.equal(store.previousOf('c').prompt_id, 'b');
    assert.equal(store.previousOf('a'), null);
    assert.equal(store.previousOf('d').prompt_id, 'c');
    assert.equal(store.previousOf('unknown'), null);
});

test('store: select picks a stored run, and null or an unknown id follows the newest', () => {
    const store = createStore();
    ['a', 'b'].forEach(id => store.addRun(run(id)));

    store.select('a');
    assert.equal(store.get().selectedRun, 'a');
    store.select('nope');
    assert.equal(store.get().selectedRun, null);
    store.select('a');
    store.select(null);
    assert.equal(store.get().selectedRun, null);
});

test('store: a selected run that drops out of history is deselected', () => {
    const store = createStore({ maxRuns: 2 });
    store.addRun(run('a'));
    store.select('a');

    store.addRun(run('b'));
    assert.equal(store.get().selectedRun, 'a');
    store.addRun(run('c'));

    assert.equal(store.get().selectedRun, null);
});

test('store: unsubscribe stops notifications', () => {
    const store = createStore();
    let calls = 0;
    const unsubscribe = store.subscribe(() => calls++);

    store.addSample(sample(1));
    unsubscribe();
    store.addSample(sample(2));

    assert.equal(calls, 1);
});

test('store: a throwing listener does not stop the others', () => {
    const errors = [];
    const store = createStore({ onError: error => errors.push(error.message) });
    let calls = 0;
    store.subscribe(() => { throw new Error('listener broke'); });
    store.subscribe(() => calls++);

    store.addSample(sample(1));

    assert.equal(calls, 1);
    assert.deepEqual(errors, ['listener broke']);
});

test('store: get returns a new object only when something changed', () => {
    const store = createStore(quiet);
    const before = store.get();

    assert.equal(store.get(), before);
    store.addSample(sample(1));

    assert.notEqual(store.get(), before);
    assert.equal(store.get().runs, before.runs);
    assert.deepEqual(before.samples, []);
});
