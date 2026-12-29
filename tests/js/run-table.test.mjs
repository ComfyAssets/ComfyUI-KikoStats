import assert from 'node:assert/strict';
import { test } from 'node:test';

import { runOptions, shownRun, summary, tableRows } from '../../web/views/run-table.js';

const node = (id, ms, extra = {}) => ({ prompt_id: 'p', node_id: id, display_node_id: id, class_type: 'KSampler',
    title: `Node ${id}`, ms, vram_peak: null, ...extra });
const run = (promptId, nodes, extra = {}) => ({ prompt_id: promptId, started: 1798466531, ms: 18900, vram_peak: null, nodes, ...extra });

test('tableRows: sorted slowest first, with wire names mapped', () => {
    const rows = tableRows(run('p', [node('1', 2900), node('4:2', 12400, { title: 'KSampler', vram_peak: 98 }), node('3', 3100)]), null);

    assert.deepEqual(rows.map(row => row.nodeId), ['4:2', '3', '1']);
    assert.deepEqual(rows[0], { nodeId: '4:2', displayNodeId: '4:2', title: 'KSampler', classType: 'KSampler',
        ms: 12400, delta: 'new', vramPeak: 98 });
});

test('tableRows: delta is new for a node absent from the previous run', () => {
    const rows = tableRows(run('p', [node('1', 1000), node('2', 1000)]), run('before', [node('1', 1000)]));

    assert.deepEqual(rows.map(row => [row.nodeId, row.delta]), [['1', '0.0'], ['2', 'new']]);
});

test('tableRows: delta against the same node in the previous run', () => {
    const rows = tableRows(run('p', [node('1', 12400)]), run('before', [node('1', 13200)]));

    assert.equal(rows[0].delta, '-0.8');
});

test('tableRows: no previous run makes every delta new', () => {
    assert.deepEqual(tableRows(run('p', [node('1', 5), node('2', 9)]), null).map(row => row.delta), ['new', 'new']);
});

test('tableRows: does not reorder the run it was given', () => {
    const nodes = [node('1', 1), node('2', 2)];

    tableRows(run('p', nodes), null);

    assert.deepEqual(nodes.map(item => item.node_id), ['1', '2']);
});

const state = (changes = {}) => ({ capabilities: { per_node: true }, samples: [], runs: [], selectedRun: null,
    activeRun: null, nodeResults: new Map(), ...changes });

test('shownRun: follows the newest finished run, compared with the one before', () => {
    const runs = [run('b', []), run('a', [])];

    assert.deepEqual(shownRun(state({ runs })), { run: runs[0], previous: runs[1], live: false });
});

test('shownRun: a run in flight is shown live against the newest finished run', () => {
    const runs = [run('a', [])];
    const activeRun = { prompt_id: 'c', started: 5, nodes: [node('1', 10)] };

    assert.deepEqual(shownRun(state({ runs, activeRun })), { run: activeRun, previous: runs[0], live: true });
});

test('shownRun: a selected run wins over the run in flight', () => {
    const runs = [run('c', []), run('b', []), run('a', [])];
    const activeRun = { prompt_id: 'd', started: 5, nodes: [] };

    assert.deepEqual(shownRun(state({ runs, activeRun, selectedRun: 'b' })), { run: runs[1], previous: runs[2], live: false });
});

test('shownRun: nothing to show before the first run', () => {
    assert.equal(shownRun(state()), null);
});

test('runOptions: newest first, the first option follows the newest', () => {
    const clock = seconds => `t${seconds}`;
    const runs = [run('b', [], { started: 20, ms: 18900 }), run('a', [], { started: 10, ms: 840 })];

    assert.deepEqual(runOptions(state({ runs }), clock), [
        { value: '', label: 't20 · 18.9s' },
        { value: 'a', label: 't10 · 840ms' },
    ]);
});

test('runOptions: a run in flight comes first and finished runs keep their ids', () => {
    const clock = seconds => `t${seconds}`;
    const runs = [run('a', [], { started: 10, ms: 840 })];

    assert.deepEqual(runOptions(state({ runs, activeRun: { prompt_id: 'c', started: 30, nodes: [] } }), clock), [
        { value: '', label: 't30 · running' },
        { value: 'a', label: 't10 · 840ms' },
    ]);
});

test('summary: total time, peak VRAM and how many nodes ran', () => {
    assert.deepEqual(summary({ run: run('p', [node('1', 5), node('2', 9)], { vram_peak: 3.1 * 1024 ** 3 }), live: false }),
        { total: 'total 18.9s · peak 3.1 GB', count: '2 nodes ran' });
    assert.deepEqual(summary({ run: run('p', [node('1', 5)]), live: false }), { total: 'total 18.9s', count: '1 node ran' });
    assert.deepEqual(summary({ run: run('p', []), live: false }), { total: 'total 18.9s', count: '0 nodes ran' });
});

test('summary: a run in flight has no total yet', () => {
    assert.deepEqual(summary({ run: { prompt_id: 'c', started: 5, nodes: [node('1', 5)] }, live: true }),
        { total: 'running…', count: '1 node ran so far' });
});
