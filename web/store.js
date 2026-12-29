// What the browser knows: hardware samples, finished runs, the run in flight and the
// newest run's per-node results. No DOM here. State objects are replaced, never mutated,
// so a view can compare references to see what changed.

const resultsOf = nodes => new Map((nodes || []).map(record => [record.display_node_id, record]));

export function createStore({ maxSamples = 120, maxRuns = 10, onError = error => console.error('[KikoStats]', error) } = {}) {
    let state = { capabilities: null, samples: [], runs: [], selectedRun: null, activeRun: null, nodeResults: new Map() };
    const listeners = new Set();

    function update(changes) {
        state = { ...state, ...changes };
        if (state.selectedRun !== null && !state.runs.some(run => run.prompt_id === state.selectedRun)) {
            state = { ...state, selectedRun: null };
        }
        for (const listener of [...listeners]) {
            try { listener(state); } catch (error) { onError(error); }
        }
    }

    function startRun(promptId, started, nodes = []) {
        return { activeRun: { prompt_id: promptId, started, nodes }, nodeResults: resultsOf(nodes) };
    }

    return {
        get: () => state,

        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },

        /** Fill from GET /kikostats/state. Node results come from the newest run in flight, else the newest finished run. */
        load(loaded) {
            if (!loaded || typeof loaded !== 'object') return;
            const runs = (Array.isArray(loaded.runs) ? loaded.runs : state.runs).slice(0, maxRuns);
            const samples = (Array.isArray(loaded.samples) ? loaded.samples : state.samples).slice(-maxSamples);
            const active = Array.isArray(loaded.active) ? loaded.active.at(-1) : undefined;
            update({ capabilities: loaded.capabilities ?? state.capabilities, samples, runs,
                ...(active ? startRun(active.prompt_id, active.started, active.nodes || [])
                    : { activeRun: null, nodeResults: resultsOf(runs[0]?.nodes) }) });
        },

        addSample(sample) {
            update({ samples: [...state.samples, sample].slice(-maxSamples) });
        },

        /** A run began: the previous run's node results (and so its badges) go away. */
        runStarted(promptId, started = null) {
            update(startRun(promptId, started));
        },

        addNode(record) {
            const active = state.activeRun;
            if (active && active.prompt_id !== record.prompt_id) {
                // An older prompt that is still in flight; the newest run owns the node results.
                if (active.started !== null) return;
            }
            const base = active?.prompt_id === record.prompt_id ? active : { prompt_id: record.prompt_id, started: null, nodes: [] };
            const nodes = base.nodes.some(item => item.node_id === record.node_id)
                ? base.nodes.map(item => item.node_id === record.node_id ? record : item)
                : [...base.nodes, record];
            update(startRun(base.prompt_id, base.started, nodes));
        },

        addRun(run) {
            const runs = [run, ...state.runs.filter(item => item.prompt_id !== run.prompt_id)].slice(0, maxRuns);
            const active = state.activeRun;
            update(active && active.prompt_id !== run.prompt_id
                ? { runs }
                : { runs, activeRun: null, nodeResults: resultsOf(run.nodes) });
        },

        /** Show one stored run; null (or an id that is not stored) follows the newest. */
        select(promptId) {
            update({ selectedRun: state.runs.some(run => run.prompt_id === promptId) ? promptId : null });
        },

        /** The finished run before this one, to compare against. */
        previousOf(promptId) {
            const index = state.runs.findIndex(run => run.prompt_id === promptId);
            if (index === -1) return state.activeRun?.prompt_id === promptId ? state.runs[0] ?? null : null;
            return state.runs[index + 1] ?? null;
        },
    };
}
