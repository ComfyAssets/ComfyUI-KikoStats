// Keeps a store in step with the server: one state request, then the websocket events.

/** Returns a function that stops following. `api` is ComfyUI's api object. */
export function followServer(store, api, { onError = error => console.error('[KikoStats]', error) } = {}) {
    const controller = new AbortController();
    const on = (type, handle) => api.addEventListener(type, event => {
        if (event.detail) handle(event.detail);
    }, { signal: controller.signal });

    async function loadState() {
        try {
            const response = await api.fetchApi('/kikostats/state');
            if (!response.ok) throw new Error(`KikoStats state request failed with status ${response.status}`);
            const state = await response.json();
            if (!controller.signal.aborted) store.load(state);
        } catch (error) {
            onError(error);
        }
    }

    on('kikostats.sample', sample => store.addSample(sample));
    // Our own broadcast event: ComfyUI's execution_start reaches only the tab that queued the prompt.
    on('kikostats.run_start', run => store.runStarted(run.prompt_id, run.started ?? null));
    on('kikostats.node', record => store.addNode(record));
    on('kikostats.run', run => store.addRun(run));
    // After a ComfyUI restart the server's history is gone; start again from what it has.
    api.addEventListener('reconnected', loadState, { signal: controller.signal });
    loadState();
    return () => controller.abort();
}

/** Seconds from a setting value: a finite number or a non-empty numeric string, otherwise null. */
export function parseSeconds(value) {
    if (typeof value === 'string' && value.trim() !== '') value = Number(value);
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Keeps the server's sample interval at the user's setting. `read` returns the setting now.
 * `apply(value)` sends a changed value. `start()` sends a non-default value once and again
 * whenever the server comes back, because a restarted ComfyUI samples at the default.
 */
export function keepSampleInterval(api, read, { defaultSeconds = 1, onError = error => console.error('[KikoStats]', error) } = {}) {
    const controller = new AbortController();

    async function apply(value) {
        const seconds = parseSeconds(value);
        if (seconds === null) return;
        try {
            const response = await api.fetchApi('/kikostats/interval', { method: 'POST',
                headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ seconds }) });
            if (!response.ok) throw new Error(`KikoStats could not set the sample interval (status ${response.status})`);
        } catch (error) {
            onError(error);
        }
    }

    function restore() {
        const seconds = parseSeconds(read());
        if (seconds !== null && seconds !== defaultSeconds) apply(seconds);
    }

    return {
        apply,
        start() {
            api.addEventListener('reconnected', restore, { signal: controller.signal });
            restore();
        },
        dispose: () => controller.abort(),
    };
}
