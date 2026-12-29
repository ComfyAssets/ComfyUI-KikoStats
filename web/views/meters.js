// Live hardware meters: one block per GPU, then CPU and RAM. Each meter is the current
// value and a chart of the stored samples.

import { formatPercent, formatPower, formatTemperature, formatUsage } from '../badges/format.js';
import { createScope } from '../ui/core.js';
import { drawChart } from '../ui/chart.js';
import { element } from './dom.js';

const PERCENT_MAX = 100;
const TEMPERATURE_MAX = 100;
const last = values => values.at(-1) ?? null;

function metric(key, label, values, text, max) {
    // A reading that is missing now shows a dash and no chart.
    return { key, label, text, values: last(values) === null ? null : values, max };
}

/** Pure: what the meters show for these samples (oldest first). */
export function meterModel(samples) {
    const newest = samples.at(-1);
    if (!newest) return { gpus: [], system: [] };
    const gpus = (newest.gpus || []).map(gpu => {
        const history = field => samples.map(sample => (sample.gpus || []).find(item => item.index === gpu.index)?.[field] ?? null);
        return {
            index: gpu.index,
            name: gpu.name,
            metrics: [
                metric('util', 'Util', history('util'), formatPercent(gpu.util), PERCENT_MAX),
                metric('vram', 'VRAM', history('vram_used'), formatUsage(gpu.vram_used, gpu.vram_total), gpu.vram_total ?? null),
                metric('temp', 'Temp', history('temp'), formatTemperature(gpu.temp), TEMPERATURE_MAX),
                metric('power', 'Power', history('power'), formatPower(gpu.power), null),
            ],
        };
    });
    const history = field => samples.map(sample => sample[field] ?? null);
    return {
        gpus,
        system: [
            metric('cpu', 'CPU', history('cpu'), formatPercent(newest.cpu), PERCENT_MAX),
            metric('ram', 'RAM', history('ram_used'), formatUsage(newest.ram_used, newest.ram_total), newest.ram_total ?? null),
        ],
    };
}

const layoutOf = model => JSON.stringify([
    model.gpus.map(gpu => [gpu.index, gpu.name, gpu.metrics.map(item => item.values !== null)]),
    model.system.map(item => item.values !== null),
]);

/** Mount the meters in `container`. Returns a function that removes them. */
export function mountMeters(container, { store, compact = false }) {
    const scope = createScope();
    const root = element('div', compact ? 'ks-meters ks-compact' : 'ks-meters');
    let layout = null;
    let cells = [];
    let shownSamples = null;
    // Charts take their size from the layout, so they are drawn when it is known and whenever it changes.
    const observer = new ResizeObserver(() => cells.forEach(draw));
    scope.cleanup(() => observer.disconnect());

    function draw(cell) {
        if (cell.canvas && cell.metric.values) drawChart(cell.canvas, cell.metric.values, { max: cell.metric.max });
    }

    function meterCell(item) {
        const cell = element('div', 'ks-meter');
        const value = element('span', 'ks-meter-value');
        const head = element('div', 'ks-meter-head');
        head.append(element('span', 'ks-meter-label', item.label), value);
        cell.append(head);
        let canvas = null;
        if (item.values) {
            const chart = element('div', 'ks-chart');
            canvas = element('canvas');
            canvas.setAttribute('aria-hidden', 'true');
            chart.append(canvas);
            cell.append(chart);
            observer.observe(chart);
        }
        cells.push({ value, canvas, metric: item });
        return cell;
    }

    function block(title, metrics) {
        const section = element('section', 'ks-block');
        section.append(element('h3', 'ks-block-title', title));
        const grid = element('div', 'ks-meter-grid');
        grid.append(...metrics.map(meterCell));
        section.append(grid);
        return section;
    }

    function build(model) {
        observer.disconnect();
        cells = [];
        const blocks = model.gpus.map(gpu => block(`GPU ${gpu.index} · ${gpu.name}`, gpu.metrics));
        if (!model.gpus.length) blocks.push(element('p', 'ks-note', 'No GPU stats available.'));
        if (model.system.length) blocks.push(block('System', model.system));
        root.replaceChildren(...blocks);
    }

    function render(state) {
        if (state.samples === shownSamples) return;
        shownSamples = state.samples;
        const model = meterModel(state.samples);
        if (!state.samples.length) {
            observer.disconnect(); // the charts it watched are about to be removed
            layout = null;
            cells = [];
            root.replaceChildren(element('p', 'ks-note', 'Waiting for the first sample…'));
            return;
        }
        const nextLayout = layoutOf(model);
        if (nextLayout !== layout) {
            layout = nextLayout;
            build(model);
        }
        const metrics = [...model.gpus.flatMap(gpu => gpu.metrics), ...model.system];
        cells.forEach((cell, index) => {
            cell.metric = metrics[index];
            cell.value.textContent = cell.metric.text;
            draw(cell);
        });
    }

    container.append(root);
    scope.cleanup(store.subscribe(render));
    scope.cleanup(() => root.remove());
    render(store.get());
    return () => scope.dispose();
}
