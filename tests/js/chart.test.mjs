import assert from 'node:assert/strict';
import { test } from 'node:test';

import { chartPoints } from '../../web/ui/chart.js';

test('chartPoints: an empty array gives no segments', () => {
    assert.deepEqual(chartPoints([], 100, 10, 100), []);
});

test('chartPoints: all nulls give no segments', () => {
    assert.deepEqual(chartPoints([null, null, undefined], 100, 10, 100), []);
});

test('chartPoints: values spread across the width, zero at the bottom', () => {
    assert.deepEqual(chartPoints([0, 50, 100], 100, 10, 100),
        [[{ x: 0, y: 10 }, { x: 50, y: 5 }, { x: 100, y: 0 }]]);
});

test('chartPoints: a null in the middle splits the line in two', () => {
    const segments = chartPoints([0, 100, null, 100, 0], 100, 10, 100);

    assert.deepEqual(segments, [
        [{ x: 0, y: 10 }, { x: 25, y: 0 }],
        [{ x: 75, y: 0 }, { x: 100, y: 10 }],
    ]);
});

test('chartPoints: a single value is one point', () => {
    assert.deepEqual(chartPoints([50], 100, 10, 100), [[{ x: 0, y: 5 }]]);
});

test('chartPoints: without a max it scales to the largest value', () => {
    assert.deepEqual(chartPoints([100, 400], 100, 10, 0), [[{ x: 0, y: 7.5 }, { x: 100, y: 0 }]]);
    assert.deepEqual(chartPoints([100, 400], 100, 10), [[{ x: 0, y: 7.5 }, { x: 100, y: 0 }]]);
});

test('chartPoints: the automatic scale is never below 1', () => {
    assert.deepEqual(chartPoints([0, 0.5], 100, 10, null), [[{ x: 0, y: 10 }, { x: 100, y: 5 }]]);
});

test('chartPoints: values outside the scale are clamped to the chart', () => {
    assert.deepEqual(chartPoints([-5, 150], 100, 10, 100), [[{ x: 0, y: 10 }, { x: 100, y: 0 }]]);
});
