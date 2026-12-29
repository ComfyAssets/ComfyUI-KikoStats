import assert from 'node:assert/strict';
import { test } from 'node:test';

import { badgeText } from '../../web/badges/index.js';

const GIB = 1024 ** 3;
const record = (ms, vramPeak) => ({ prompt_id: 'p', node_id: '2', display_node_id: '2', class_type: 'KSampler',
    title: 'KSampler', ms, vram_peak: vramPeak });

test('badgeText: time only', () => {
    assert.equal(badgeText(record(12400, 9.8 * GIB), 'time'), '12.4s');
});

test('badgeText: time and peak VRAM', () => {
    assert.equal(badgeText(record(12400, 9.8 * GIB), 'time+vram'), '12.4s · 9.8 GB');
});

test('badgeText: a null peak leaves the VRAM part out', () => {
    assert.equal(badgeText(record(12400, null), 'time+vram'), '12.4s');
});

test('badgeText: under a second is milliseconds', () => {
    assert.equal(badgeText(record(840, null), 'time'), '840ms');
});
