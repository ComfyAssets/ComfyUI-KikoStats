import assert from 'node:assert/strict';
import { test } from 'node:test';

import { meterModel } from '../../web/views/meters.js';

const GIB = 1024 ** 3;
const gpu = (changes = {}) => ({ index: 0, name: 'RTX 4090', util: 87, vram_used: 18.2 * GIB, vram_total: 24 * GIB,
    temp: 71, power: 310, ...changes });
const sample = (t, gpus, system = {}) => ({ t, cpu: 12, ram_used: 31 * GIB, ram_total: 64 * GIB, gpus, ...system });

test('meterModel: no samples gives nothing', () => {
    assert.deepEqual(meterModel([]), { gpus: [], system: [] });
});

test('meterModel: one block per GPU with current text, history and scale', () => {
    const model = meterModel([sample(1, [gpu({ util: 10 })]), sample(2, [gpu()])]);

    assert.equal(model.gpus.length, 1);
    assert.deepEqual([model.gpus[0].index, model.gpus[0].name], [0, 'RTX 4090']);
    assert.deepEqual(model.gpus[0].metrics, [
        { key: 'util', label: 'Util', text: '87%', values: [10, 87], max: 100 },
        { key: 'vram', label: 'VRAM', text: '18.2 / 24.0 GB', values: [18.2 * GIB, 18.2 * GIB], max: 24 * GIB },
        { key: 'temp', label: 'Temp', text: '71°C', values: [71, 71], max: 100 },
        { key: 'power', label: 'Power', text: '310 W', values: [310, 310], max: null },
    ]);
});

test('meterModel: CPU and RAM', () => {
    const model = meterModel([sample(1, [], { cpu: 5 }), sample(2, [])]);

    assert.deepEqual(model.system, [
        { key: 'cpu', label: 'CPU', text: '12%', values: [5, 12], max: 100 },
        { key: 'ram', label: 'RAM', text: '31.0 / 64.0 GB', values: [31 * GIB, 31 * GIB], max: 64 * GIB },
    ]);
});

test('meterModel: a null reading shows a dash and has no chart', () => {
    const model = meterModel([sample(1, [gpu()]), sample(2, [gpu({ util: null, temp: null, power: null })], { cpu: null, ram_used: null, ram_total: null })]);

    const byKey = Object.fromEntries(model.gpus[0].metrics.map(metric => [metric.key, metric]));
    assert.deepEqual([byKey.util.text, byKey.util.values], ['—', null]);
    assert.deepEqual([byKey.power.text, byKey.power.values], ['—', null]);
    assert.equal(byKey.vram.text, '18.2 / 24.0 GB');
    assert.deepEqual(model.system.map(metric => [metric.text, metric.values]), [['—', null], ['—', null]]);
});

test('meterModel: history has a gap where an older sample lacked the GPU', () => {
    const model = meterModel([sample(1, []), sample(2, [gpu({ index: 1, util: 40 })]), sample(3, [gpu({ index: 1, util: 50 })])]);

    assert.equal(model.gpus[0].index, 1);
    assert.deepEqual(model.gpus[0].metrics[0].values, [null, 40, 50]);
});

test('meterModel: the newest sample decides which GPUs exist', () => {
    assert.deepEqual(meterModel([sample(1, [gpu()]), sample(2, [])]).gpus, []);
});
