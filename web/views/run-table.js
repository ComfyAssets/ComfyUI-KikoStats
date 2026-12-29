// Where a run's time went: a run picker and one row per node that ran, slowest first.

import { formatBytes, formatClock, formatDelta, formatDuration } from '../badges/format.js';
import { createScope } from '../ui/core.js';
import { element } from './dom.js';

const FOLLOW_NEWEST = '';
const UNAVAILABLE = 'Per-node stats are unavailable on this ComfyUI version.';
const NO_RUNS = 'Run a workflow to see where its time goes.';

/** Pure: table rows for a run, slowest first, each compared with the same node in `previous`. */
export function tableRows(run, previous) {
    const before = new Map((previous?.nodes || []).map(record => [record.node_id, record.ms]));
    return [...run.nodes].sort((a, b) => b.ms - a.ms).map(record => ({
        nodeId: record.node_id,
        displayNodeId: record.display_node_id,
        title: record.title,
        classType: record.class_type,
        ms: record.ms,
        delta: formatDelta(record.ms, previous ? before.get(record.node_id) : null),
        vramPeak: record.vram_peak,
    }));
}

/** Pure: the run the table shows, the run it is compared with, and whether it is still running. */
export function shownRun(state) {
    const selected = state.selectedRun && state.runs.find(run => run.prompt_id === state.selectedRun);
    if (selected) return { run: selected, previous: state.runs[state.runs.indexOf(selected) + 1] ?? null, live: false };
    if (state.activeRun) return { run: state.activeRun, previous: state.runs[0] ?? null, live: true };
    if (state.runs.length) return { run: state.runs[0], previous: state.runs[1] ?? null, live: false };
    return null;
}

/** Pure: run picker entries, newest first. The first entry follows whatever is newest. */
export function runOptions(state, clock = formatClock) {
    const finished = state.runs.map(run => ({ value: run.prompt_id, label: `${clock(run.started)} · ${formatDuration(run.ms)}` }));
    if (state.activeRun) return [{ value: FOLLOW_NEWEST, label: `${clock(state.activeRun.started)} · running` }, ...finished];
    return finished.map((option, index) => index ? option : { ...option, value: FOLLOW_NEWEST });
}

/** Pure: the two summary lines for a shown run. */
export function summary({ run, live }) {
    const count = `${run.nodes.length} ${run.nodes.length === 1 ? 'node' : 'nodes'} ran${live ? ' so far' : ''}`;
    if (live) return { total: 'running…', count };
    const peak = run.vram_peak === null || run.vram_peak === undefined ? '' : ` · peak ${formatBytes(run.vram_peak)}`;
    return { total: `total ${formatDuration(run.ms)}${peak}`, count };
}

function headerRow() {
    const row = element('tr');
    for (const [text, label] of [['Node'], ['Time'], ['Δ', 'Change against the previous run, in seconds'], ['VRAM', 'Peak VRAM']]) {
        const cell = element('th', '', text);
        cell.scope = 'col';
        if (label) cell.title = label;
        if (label) cell.setAttribute('aria-label', label);
        row.append(cell);
    }
    return row;
}

function bodyRow(row, scope, onSelectNode) {
    const line = element('tr');
    const name = element('button', 'ks-node', row.title);
    name.type = 'button';
    name.title = `${row.classType} · node ${row.displayNodeId} · show on canvas`;
    scope.listen(name, 'click', () => onSelectNode(row.displayNodeId));
    const first = element('td');
    first.append(name);
    const delta = element('td', row.delta.startsWith('+') ? 'ks-slower' : row.delta.startsWith('-') ? 'ks-faster' : '', row.delta);
    line.append(first, element('td', '', formatDuration(row.ms)), delta, element('td', '', formatBytes(row.vramPeak)));
    return line;
}

/** Mount the run area in `container`. `onSelectNode(displayNodeId)` is called for a clicked row. */
export function mountRunTable(container, { store, onSelectNode }) {
    const scope = createScope();
    let rows = createScope();
    scope.cleanup(() => rows.dispose());
    const root = element('section', 'ks-runs');
    const picker = element('select', 'ks-run-picker');
    picker.setAttribute('aria-label', 'Run');
    const total = element('span', 'ks-total');
    const head = element('div', 'ks-run-head');
    head.append(picker, total);
    const table = element('table', 'ks-table');
    const body = element('tbody');
    const tableHead = element('thead');
    tableHead.append(headerRow());
    table.append(tableHead, body);
    const note = element('p', 'ks-note');
    let shown = {};

    scope.listen(picker, 'change', () => store.select(picker.value || null));

    function render(state) {
        if (['runs', 'activeRun', 'selectedRun', 'capabilities'].every(key => state[key] === shown[key])) return;
        shown = state;
        const view = state.capabilities?.per_node === false ? null : shownRun(state);
        if (!view) {
            note.textContent = state.capabilities?.per_node === false ? UNAVAILABLE : NO_RUNS;
            root.replaceChildren(note);
            return;
        }
        picker.replaceChildren(...runOptions(state).map(option => new Option(option.label, option.value)));
        picker.value = state.selectedRun ?? FOLLOW_NEWEST;
        const text = summary(view);
        total.textContent = text.total;
        note.textContent = text.count;
        rows.dispose();
        rows = createScope();
        body.replaceChildren(...tableRows(view.run, view.previous).map(row => bodyRow(row, rows, onSelectNode)));
        table.hidden = view.run.nodes.length === 0;
        root.replaceChildren(head, table, note);
    }

    container.append(root);
    scope.cleanup(store.subscribe(render));
    scope.cleanup(() => root.remove());
    render(store.get());
    return () => scope.dispose();
}
