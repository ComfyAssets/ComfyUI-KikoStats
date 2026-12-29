import assert from 'node:assert/strict';
import { test } from 'node:test';

import { followServer } from '../../web/live.js';
import { createStore } from '../../web/store.js';

function fakeApi(responses) {
    const api = new EventTarget();
    api.requests = [];
    api.fetchApi = async (path, options) => {
        api.requests.push([path, options]);
        const next = responses.shift();
        if (next instanceof Error) throw next;
        return next ?? { ok: false, status: 500, json: async () => ({}) };
    };
    api.emit = (type, detail) => api.dispatchEvent(new CustomEvent(type, { detail }));
    return api;
}
const ok = body => ({ ok: true, status: 200, json: async () => body });
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const node = { prompt_id: 'p', node_id: '1', display_node_id: '1', class_type: 'K', title: 'K', ms: 5, vram_peak: null };
const stateBody = { capabilities: { per_node: true }, samples: [{ t: 1, gpus: [] }], runs: [], active: [] };

test('followServer: loads the state once through the api prefix', async () => {
    const api = fakeApi([ok(stateBody)]);
    const store = createStore();

    followServer(store, api);
    await settle();

    assert.deepEqual(api.requests.map(([path]) => path), ['/kikostats/state']);
    assert.equal(store.get().samples.length, 1);
    assert.equal(store.get().capabilities.per_node, true);
});

test('followServer: follows the four events', async () => {
    const api = fakeApi([ok(stateBody)]);
    const store = createStore();
    followServer(store, api);
    await settle();

    api.emit('kikostats.sample', { t: 2, gpus: [] });
    api.emit('kikostats.run_start', { prompt_id: 'p', started: 9 });
    assert.deepEqual(store.get().activeRun, { prompt_id: 'p', started: 9, nodes: [] });
    api.emit('kikostats.node', node);
    assert.deepEqual([...store.get().nodeResults.keys()], ['1']);
    api.emit('kikostats.run', { prompt_id: 'p', started: 9, ms: 7, vram_peak: null, nodes: [node] });

    assert.equal(store.get().samples.length, 2);
    assert.equal(store.get().activeRun, null);
    assert.deepEqual(store.get().runs.map(run => run.prompt_id), ['p']);
});

test('followServer: does not use the execution_start event of ComfyUI', async () => {
    const api = fakeApi([ok(stateBody)]);
    const store = createStore();
    followServer(store, api);
    await settle();

    api.emit('execution_start', { prompt_id: 'p' });

    assert.equal(store.get().activeRun, null);
});

test('followServer: a failed or refused state request is reported and events still work', async () => {
    for (const response of [new Error('offline'), { ok: false, status: 404, json: async () => ({}) }]) {
        const errors = [];
        const api = fakeApi([response]);
        const store = createStore();

        followServer(store, api, { onError: error => errors.push(error.message) });
        await settle();
        api.emit('kikostats.sample', { t: 2, gpus: [] });

        assert.equal(errors.length, 1);
        assert.equal(store.get().samples.length, 1);
    }
});

test('followServer: loads the state again when the server comes back', async () => {
    const api = fakeApi([ok(stateBody), ok({ ...stateBody, samples: [] })]);
    const store = createStore();
    followServer(store, api);
    await settle();

    api.emit('reconnected');
    await settle();

    assert.equal(api.requests.length, 2);
    assert.equal(store.get().samples.length, 0);
});

test('followServer: an event without a payload is ignored', async () => {
    const api = fakeApi([ok(stateBody)]);
    const store = createStore();
    followServer(store, api);
    await settle();

    api.emit('kikostats.node', undefined);
    api.emit('kikostats.run_start', null);

    assert.equal(store.get().activeRun, null);
});

test('followServer: dispose stops following', async () => {
    const api = fakeApi([ok(stateBody)]);
    const store = createStore();
    const dispose = followServer(store, api);
    await settle();

    dispose();
    api.emit('kikostats.sample', { t: 2, gpus: [] });

    assert.equal(store.get().samples.length, 1);
});
