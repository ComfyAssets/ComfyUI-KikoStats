// All text formatting of durations and sizes. On the wire, durations are whole
// milliseconds and sizes are bytes; nothing else in the UI turns them into text.

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;
const DASH = '—';
const missing = value => value === null || value === undefined;

export function formatDuration(ms) {
    if (missing(ms)) return DASH;
    if (ms < 1000) return `${Math.round(ms)}ms`;
    const seconds = ms / 1000;
    if (seconds < 9.995) return `${seconds.toFixed(2)}s`;
    if (seconds < 59.95) return `${seconds.toFixed(1)}s`;
    const whole = Math.round(seconds);
    return `${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, '0')}s`;
}

export function formatBytes(bytes) {
    if (missing(bytes)) return DASH;
    const mebibytes = Math.round(bytes / MIB);
    return mebibytes < 1024 ? `${mebibytes} MB` : `${(bytes / GIB).toFixed(1)} GB`;
}

/** "18.2 / 24.0 GB" when both share a unit, otherwise each with its own. */
export function formatUsage(used, total) {
    if (missing(used)) return DASH;
    const usedText = formatBytes(used);
    if (missing(total)) return usedText;
    const totalText = formatBytes(total);
    const [usedNumber, usedUnit] = usedText.split(' ');
    return usedUnit === totalText.split(' ')[1] ? `${usedNumber} / ${totalText}` : `${usedText} / ${totalText}`;
}

/** Change against the previous run, in signed seconds; "new" when there is no previous time. */
export function formatDelta(ms, previousMs) {
    if (missing(previousMs)) return 'new';
    const difference = ms - previousMs;
    if (Math.abs(difference) < 50) return '0.0';
    return `${difference > 0 ? '+' : '-'}${(Math.round(Math.abs(difference) / 100) / 10).toFixed(1)}`;
}

export const formatPercent = value => missing(value) ? DASH : `${Math.round(value)}%`;
export const formatTemperature = value => missing(value) ? DASH : `${Math.round(value)}°C`;
export const formatPower = value => missing(value) ? DASH : `${Math.round(value)} W`;

/** Local time of day, HH:MM:SS, from seconds since the epoch. */
export function formatClock(epochSeconds) {
    if (missing(epochSeconds)) return DASH;
    const date = new Date(epochSeconds * 1000);
    return [date.getHours(), date.getMinutes(), date.getSeconds()].map(part => String(part).padStart(2, '0')).join(':');
}
