// Small line charts for the meters. chartPoints is pure; drawChart paints a canvas.

const INSET = 1; // keeps the stroke from being clipped at the canvas edge
const FILL_OPACITY = 0.14;
const isNumber = value => typeof value === 'number' && Number.isFinite(value);

/**
 * Turn readings into line segments in a width × height box, zero at the bottom.
 * Missing readings (null) split the line. A falsy max scales to the largest value, at least 1.
 */
export function chartPoints(values, width, height, max) {
    const scale = max || Math.max(1, ...values.filter(isNumber));
    const step = values.length > 1 ? width / (values.length - 1) : 0;
    const segments = [];
    let current = null;
    values.forEach((value, index) => {
        if (!isNumber(value)) {
            current = null;
            return;
        }
        if (!current) segments.push(current = []);
        const share = Math.min(1, Math.max(0, value / scale));
        current.push({ x: index * step, y: height - share * height });
    });
    return segments;
}

/** Draw readings on a canvas at its displayed size. Does nothing while the canvas has no width. */
export function drawChart(canvas, values, { max } = {}) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    const ratio = globalThis.devicePixelRatio || 1;
    const [pixelWidth, pixelHeight] = [Math.round(width * ratio), Math.round(height * ratio)];
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    const context = canvas.getContext('2d');
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const color = getComputedStyle(canvas).getPropertyValue('--ca-accent').trim() || '#0877bb';
    const innerHeight = height - 2 * INSET;
    context.translate(INSET, INSET);
    context.strokeStyle = context.fillStyle = color;
    context.lineWidth = 1.5;
    context.lineJoin = 'round';
    for (const points of chartPoints(values, width - 2 * INSET, innerHeight, max)) {
        if (points.length === 1) {
            context.beginPath();
            context.arc(points[0].x, points[0].y, 1.5, 0, 2 * Math.PI);
            context.fill();
            continue;
        }
        context.beginPath();
        points.forEach((point, index) => index ? context.lineTo(point.x, point.y) : context.moveTo(point.x, point.y));
        context.stroke();
        context.lineTo(points.at(-1).x, innerHeight);
        context.lineTo(points[0].x, innerHeight);
        context.closePath();
        context.globalAlpha = FILL_OPACITY;
        context.fill();
        context.globalAlpha = 1;
    }
}
