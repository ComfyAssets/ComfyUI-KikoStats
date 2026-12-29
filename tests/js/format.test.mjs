import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatBytes, formatClock, formatDelta, formatDuration, formatPercent, formatPower,
    formatTemperature, formatUsage } from '../../web/badges/format.js';

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;

test('formatDuration: under a second is whole milliseconds', () => {
    assert.equal(formatDuration(840), '840ms');
    assert.equal(formatDuration(0), '0ms');
});

test('formatDuration: under ten seconds has two decimals', () => {
    assert.equal(formatDuration(1240), '1.24s');
    assert.equal(formatDuration(1000), '1.00s');
});

test('formatDuration: ten seconds to a minute has one decimal', () => {
    assert.equal(formatDuration(12400), '12.4s');
    assert.equal(formatDuration(9996), '10.0s');
});

test('formatDuration: a minute and over is minutes and padded seconds', () => {
    assert.equal(formatDuration(125000), '2m 05s');
    assert.equal(formatDuration(60000), '1m 00s');
    assert.equal(formatDuration(59960), '1m 00s');
});

test('formatDuration: a missing value is a dash', () => {
    assert.equal(formatDuration(null), '—');
    assert.equal(formatDuration(undefined), '—');
});

test('formatBytes: null is a dash', () => {
    assert.equal(formatBytes(null), '—');
    assert.equal(formatBytes(undefined), '—');
});

test('formatBytes: under 1 GiB is whole MiB', () => {
    assert.equal(formatBytes(512 * MIB), '512 MB');
    assert.equal(formatBytes(0), '0 MB');
});

test('formatBytes: 1 GiB and over is GiB with one decimal', () => {
    assert.equal(formatBytes(3.1 * GIB), '3.1 GB');
    assert.equal(formatBytes(24 * GIB), '24.0 GB');
    assert.equal(formatBytes(1023.7 * MIB), '1.0 GB');
});

test('formatDelta: no previous time is new', () => {
    assert.equal(formatDelta(1200, null), 'new');
    assert.equal(formatDelta(1200, undefined), 'new');
});

test('formatDelta: signed seconds with one decimal', () => {
    assert.equal(formatDelta(3100, 3000), '+0.1');
    assert.equal(formatDelta(12400, 13200), '-0.8');
    assert.equal(formatDelta(75000, 15000), '+60.0');
});

test('formatDelta: under 50 ms either way is 0.0', () => {
    assert.equal(formatDelta(1049, 1000), '0.0');
    assert.equal(formatDelta(1000, 1049), '0.0');
    assert.equal(formatDelta(1050, 1000), '+0.1');
});

test('formatPercent, formatTemperature and formatPower round and dash', () => {
    assert.equal(formatPercent(86.6), '87%');
    assert.equal(formatPercent(null), '—');
    assert.equal(formatTemperature(71), '71°C');
    assert.equal(formatTemperature(null), '—');
    assert.equal(formatPower(309.6), '310 W');
    assert.equal(formatPower(null), '—');
});

test('formatUsage: used and total share a unit when both are in GiB', () => {
    assert.equal(formatUsage(18.2 * GIB, 24 * GIB), '18.2 / 24.0 GB');
    assert.equal(formatUsage(512 * MIB, 24 * GIB), '512 MB / 24.0 GB');
    assert.equal(formatUsage(null, 24 * GIB), '—');
    assert.equal(formatUsage(2 * GIB, null), '2.0 GB');
});

test('formatClock: local wall-clock time as HH:MM:SS', () => {
    const date = new Date(2026, 11, 28, 14, 2, 11);
    assert.equal(formatClock(date.getTime() / 1000), '14:02:11');
    assert.equal(formatClock(null), '—');
});
