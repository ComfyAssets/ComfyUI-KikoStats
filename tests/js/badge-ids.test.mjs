import assert from 'node:assert/strict';
import { test } from 'node:test';

import { executionId, executionIds, resolveNode } from '../../web/badges/index.js';

// Fake graphs shaped like LiteGraph's: a graph has nodes and getNodeById; a subgraph node has .subgraph.
function makeGraph(root = null) {
    const graph = { nodes: [], getNodeById: id => graph.nodes.find(node => String(node.id) === String(id)) ?? null };
    graph.rootGraph = root ?? graph;
    return graph;
}
function addNode(graph, id, subgraph = undefined) {
    const node = { id, graph, ...(subgraph ? { subgraph } : {}) };
    graph.nodes.push(node);
    return node;
}
/** root: 1, 2, 4 → [2, 3, 5 → [2]], 7 → same definition as 4 */
function fixture() {
    const root = makeGraph();
    const outer = makeGraph(root);
    const inner = makeGraph(root);
    const nodes = {
        root1: addNode(root, 1), root2: addNode(root, 2),
        outer2: addNode(outer, 2), outer3: addNode(outer, 3), deep2: addNode(inner, 2),
    };
    nodes.deepHost = addNode(outer, 5, inner);
    nodes.host = addNode(root, 4, outer);
    nodes.secondHost = addNode(root, 7, outer);
    return { root, outer, inner, app: { rootGraph: root, graph: root }, ...nodes };
}

test('executionId: a root node is its own id as a string', () => {
    const { root2 } = fixture();

    assert.equal(executionId(root2), '2');
});

test('executionId: a node one subgraph down is prefixed with the subgraph node id', () => {
    const { outer2 } = fixture();

    assert.equal(executionId(outer2), '4:2');
});

test('executionId: a node two subgraphs down carries the whole path', () => {
    const { deep2 } = fixture();

    assert.equal(executionId(deep2), '4:5:2');
});

test('executionIds: a subgraph used twice gives one id per use', () => {
    const { outer3, deep2 } = fixture();

    assert.deepEqual(executionIds(outer3), ['4:3', '7:3']);
    assert.deepEqual(executionIds(deep2), ['4:5:2', '7:5:2']);
});

test('executionId: inner node 2 under subgraph 4 does not match root node 2', () => {
    const { root2, outer2 } = fixture();

    assert.notEqual(executionId(outer2), executionId(root2));
    assert.equal(executionIds(outer2).includes('2'), false);
});

test('executionId: a node that is in no graph has no id', () => {
    assert.equal(executionId({ id: 9, graph: null }), null);
    assert.deepEqual(executionIds({ id: 9 }), []);
    const { root } = fixture();
    const orphanGraph = makeGraph(root); // a subgraph no node uses any more
    assert.equal(executionId(addNode(orphanGraph, 3)), null);
});

test('executionIds: a subgraph that contains itself does not loop forever', () => {
    const root = makeGraph();
    const loop = makeGraph(root);
    addNode(root, 4, loop);
    addNode(loop, 5, loop);
    const inside = addNode(loop, 2);

    assert.deepEqual(executionIds(inside), ['4:2']);
});

test('resolveNode: a root node resolves to itself', () => {
    const { app, root2 } = fixture();

    assert.deepEqual(resolveNode(app, '2'), { node: root2, rootNode: root2 });
});

test('resolveNode: depth-1 and depth-2 ids resolve to the inner node and the outermost node', () => {
    const { app, outer2, deep2, host, secondHost } = fixture();

    assert.deepEqual(resolveNode(app, '4:2'), { node: outer2, rootNode: host });
    assert.deepEqual(resolveNode(app, '4:5:2'), { node: deep2, rootNode: host });
    assert.deepEqual(resolveNode(app, '7:5:2'), { node: deep2, rootNode: secondHost });
});

test('resolveNode: a missing node, a broken path or no graph gives null', () => {
    const { app } = fixture();

    assert.equal(resolveNode(app, '99'), null);
    assert.equal(resolveNode(app, '4:99'), null);
    assert.equal(resolveNode(app, '1:2'), null); // node 1 is not a subgraph
    assert.equal(resolveNode(app, ''), null);
    assert.equal(resolveNode(app, null), null);
    assert.equal(resolveNode({}, '2'), null);
});

test('resolveNode: falls back to app.graph when there is no app.rootGraph', () => {
    const { root, root2 } = fixture();

    assert.deepEqual(resolveNode({ graph: root }, '2'), { node: root2, rootNode: root2 });
});
