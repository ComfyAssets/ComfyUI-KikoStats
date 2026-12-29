import assert from 'node:assert/strict';
import { test } from 'node:test';

import { refreshScheduler } from '../../web/badges/index.js';

function harness(interval) {
    const state = { time: 1000, bumps: [], timers: [] };
    const request = refreshScheduler({
        bump: () => state.bumps.push(state.time),
        now: () => state.time,
        setTimer: (callback, delay) => state.timers.push({ callback, at: state.time + delay }),
        ...(interval ? { interval } : {}),
    });
    state.advance = ms => {
        state.time += ms;
        for (const timer of state.timers.splice(0)) {
            if (timer.at <= state.time) timer.callback();
            else state.timers.push(timer);
        }
    };
    return { state, request };
}

test('refreshScheduler: first call bumps immediately', () => {
    const { state, request } = harness();

    request();

    assert.deepEqual(state.bumps, [1000]);
    assert.equal(state.timers.length, 0);
});

test('refreshScheduler: calls within 500 ms collapse into one trailing bump', () => {
    const { state, request } = harness();

    request();
    state.advance(100);
    request();
    state.advance(100);
    request();
    request();
    assert.deepEqual(state.bumps, [1000]);
    assert.equal(state.timers.length, 1);
    state.advance(300);

    assert.deepEqual(state.bumps, [1000, 1500]);
});

test('refreshScheduler: no bump when nothing was requested', () => {
    const { state, request } = harness();

    request();
    state.advance(5000);

    assert.deepEqual(state.bumps, [1000]);
    assert.equal(state.timers.length, 0);
});

test('refreshScheduler: bumps are never closer than the interval', () => {
    const { state, request } = harness();

    for (let step = 0; step < 30; step++) {
        request();
        state.advance(100);
    }
    state.advance(1000);

    const gaps = state.bumps.slice(1).map((time, index) => time - state.bumps[index]);
    assert.ok(gaps.every(gap => gap >= 500), `gaps were ${gaps}`);
    assert.equal(state.bumps.at(-1) >= 3900, true, 'the final state is shown');
});

test('refreshScheduler: a call after a quiet interval bumps immediately again', () => {
    const { state, request } = harness();

    request();
    state.advance(600);
    request();

    assert.deepEqual(state.bumps, [1000, 1600]);
});

test('refreshScheduler: the interval can be set', () => {
    const { state, request } = harness(50);

    request();
    state.advance(10);
    request();
    state.advance(40);

    assert.deepEqual(state.bumps, [1000, 1050]);
});

test('refreshScheduler: a failing bump does not stop later ones', () => {
    let calls = 0;
    let time = 0;
    const request = refreshScheduler({ bump: () => { calls++; throw new Error('settings are down'); },
        now: () => time, setTimer: () => {} });

    request();
    time = 1000;
    request();

    assert.equal(calls, 2);
});
