import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const ui = new URL('../../web/ui/', import.meta.url);
const sha256 = async name => createHash('sha256').update(await readFile(new URL(name, ui))).digest('hex');

test('toolkit-pin: core.js and controls.css match the SHA-256 in TOOLKIT.md', async () => {
    const notes = await readFile(new URL('TOOLKIT.md', ui), 'utf8');

    const commit = notes.match(/Commit: `([0-9a-f]{40})`/)?.[1];
    const core = notes.match(/SHA-256 of `core\.js`: `([0-9a-f]{64})`/)?.[1];
    const controls = notes.match(/SHA-256 of `controls\.css`: `([0-9a-f]{64})`/)?.[1];

    assert.equal(commit, '9ed375a5eaac9f4b969c3f1deca23821714d5ecd');
    assert.equal(await sha256('core.js'), core);
    assert.equal(await sha256('controls.css'), controls);
});
