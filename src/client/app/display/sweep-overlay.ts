import type { AppInstance } from '@/app/core/receiver.types';
import { averagePower, channelLabel, findPeaks, FPV_BANDS, powerToDb, reduceBins } from '@/display/fpv';
import { plotLook } from './plot-look';
import type { ContrastRange } from '@/display/contrast.types';
import type { SweepPlan } from '@/devices/hackrf/types';

/** Peaks are recomputed at this rate; the overlay itself redraws every frame. */
const ANALYSIS_INTERVAL_MS = 500;
const PEAK_COUNT = 5;
/** The average behind the peak list: how often it takes a line, how slowly it moves, and its largest size. */
const AVERAGE_INTERVAL_MS = 40;
const AVERAGE_TIME_MS = 250;
const ANALYSIS_BINS = 16384;
/** FPV video signals are up to 20 MHz wide, on channels up to as close as 19 MHz. */
const VIDEO_BAND_MHZ = 5000;
const VIDEO_WIDTH_MHZ = 20;
const VIDEO_SEPARATION_MHZ = { min: 4, max: 13 };
const DARK = { line: 'rgba(231, 231, 234, 0.35)', tag: '#2c2c31', text: '#e7e7ea', outline: '#0c0c0e', hold: 'rgba(255, 203, 54, 0.9)' };
const LIGHT = { line: 'rgba(40, 40, 52, 0.4)', tag: '#e4e4ea', text: '#1c1c20', outline: '#ffffff', hold: 'rgba(176, 98, 0, 0.95)' };
const inks = (app: AppInstance) => (plotLook(app.display).curveLight ? LIGHT : DARK);
const MARKER_RADIUS = 8;

/** Per-frame sweep bookkeeping: max-hold, the cross-sweep average and, twice a second, the strongest peaks. */
export function trackSweepFrame(app: AppInstance, data: Float32Array) {
	const now = performance.now();
	const fadeDb = app._sweepFrameAt ? ((now - app._sweepFrameAt) / 1000) * app.sweep.peakFadeDbPerSecond : 0;
	app._sweepFrameAt = now;
	app._sweepPeak = app.sweep.peakHold ? maxHold(app._sweepPeak, data, fadeDb) : undefined;
	if (!app.sweep.plan || !app.sweep.peakMarkers) return;
	const sinceAverage = now - (app._sweepAveragedAt ?? 0);
	if (sinceAverage < AVERAGE_INTERVAL_MS) return;
	app._sweepAveragedAt = now;
	const factor = Math.ceil(data.length / ANALYSIS_BINS);
	app._sweepAverage = averagePower(app._sweepAverage, reduceBins(data, factor), 1 - Math.exp(-sinceAverage / AVERAGE_TIME_MS));
	if (now - (app._sweepAnalysedAt ?? 0) < ANALYSIS_INTERVAL_MS) return;
	app._sweepAnalysedAt = now;
	app.sweep.peaks = strongestPeaks(powerToDb(app._sweepAverage), app.sweep.plan, factor);
}

/** `factor` is how many of the plan's bins each value of `line` covers. */
function strongestPeaks(line: Float32Array, plan: SweepPlan, factor: number) {
	const axis = { startMHz: plan.startMHz + ((factor - 1) / 2) * (plan.binWidthHz / 1e6), binWidthHz: plan.binWidthHz * factor };
	const separation = Math.max((plan.stopMHz - plan.startMHz) / 40, 0.05);
	if (plan.startMHz < VIDEO_BAND_MHZ) return findPeaks(line, axis, PEAK_COUNT, separation);
	const { min, max } = VIDEO_SEPARATION_MHZ;
	return findPeaks(line, axis, PEAK_COUNT, Math.max(min, Math.min(max, separation)), 10, VIDEO_WIDTH_MHZ);
}

/** Forget accumulated traces, e.g. for a new range or when the user clears peak hold. */
export function resetSweepTraces(app: AppInstance) {
	app._sweepPeak = undefined;
	app._sweepAverage = undefined;
	app._sweepAnalysedAt = 0;
	app._sweepAveragedAt = 0;
	app._sweepFrameAt = 0;
	app._sweepHeld = undefined;
	app._sweepRowsPerSecond = undefined;
	app._sweepRowsAt = undefined;
	app.sweep.peaks = [];
}

export function drawSweepOverlays(app: AppInstance, ctx: CanvasRenderingContext2D, w: number, h: number, range: ContrastRange) {
	const x = (freqMHz: number) => ((freqMHz - app.minFreq) / (app.maxFreq - app.minFreq)) * w;
	const y = (db: number) => h - (h * (Math.max(range.minDB, Math.min(range.maxDB, db)) - range.minDB)) / (range.maxDB - range.minDB);
	ctx.save();
	ctx.font = '10px Inter, sans-serif';
	drawChannels(app, ctx, x, w, h);
	if (app._sweepPeak) drawPeakHold(app, ctx, app._sweepPeak, w, y);
	drawPeakMarkers(app, ctx, x, y);
	ctx.restore();
}

/** Channel centres as labelled dashed lines. */
function drawChannels(app: AppInstance, ctx: CanvasRenderingContext2D, x: (freqMHz: number) => number, w: number, h: number) {
	const band = FPV_BANDS.find((candidate) => candidate.id === app.sweep.channelBand);
	if (!band) return;
	const ink = inks(app);
	ctx.setLineDash([3, 4]);
	band.channels.forEach((freqMHz, index) => {
		const px = x(freqMHz);
		if (px < 0 || px > w) return;
		ctx.strokeStyle = ink.line;
		ctx.beginPath();
		ctx.moveTo(px, 20);
		ctx.lineTo(px, h);
		ctx.stroke();
		drawTag(ctx, channelLabel(band, index), px, ink);
	});
	ctx.setLineDash([]);
}

/** A channel name in a small box, as in the IMD calculator on maxd.ax. */
function drawTag(ctx: CanvasRenderingContext2D, text: string, px: number, ink: typeof DARK) {
	const width = ctx.measureText(text).width + 10;
	ctx.fillStyle = ink.tag;
	ctx.beginPath();
	ctx.roundRect(px - width / 2, 4, width, 16, 4);
	ctx.fill();
	ctx.fillStyle = ink.text;
	ctx.textAlign = 'center';
	ctx.fillText(text, px, 15.5);
	ctx.textAlign = 'left';
}

function drawPeakHold(app: AppInstance, ctx: CanvasRenderingContext2D, peak: Float32Array, w: number, y: (db: number) => number) {
	const pointsToDraw = Math.floor(peak.length / app.view.zoomScale);
	const startIdx = Math.floor(peak.length * app.view.zoomOffset);
	const drawPoints = Math.min(w, pointsToDraw);
	const factor = pointsToDraw / drawPoints;
	ctx.beginPath();
	for (let i = 0; i < drawPoints; i++) {
		const start = startIdx + Math.floor(i * factor);
		const end = startIdx + Math.floor((i + 1) * factor);
		let valDB = -1000;
		for (let j = start; j < end && j < peak.length; j++) if (peak[j] > valDB) valDB = peak[j];
		if (i === 0) ctx.moveTo(0, y(valDB));
		else ctx.lineTo((i / drawPoints) * w, y(valDB));
	}
	ctx.strokeStyle = inks(app).hold;
	ctx.lineWidth = 1;
	ctx.stroke();
}

/** Numbered red discs above the strongest peaks of the averaged sweep, with the same numbers as the list beside it. */
function drawPeakMarkers(app: AppInstance, ctx: CanvasRenderingContext2D, x: (freqMHz: number) => number, y: (db: number) => number) {
	ctx.font = 'bold 11px Inter, sans-serif';
	ctx.textAlign = 'center';
	const { outline } = inks(app);
	app.sweep.peaks.forEach((peak, index) => {
		const px = x(peak.freqMHz);
		const py = Math.max(34, y(peak.db) - MARKER_RADIUS - 5);
		ctx.beginPath();
		ctx.arc(px, py, MARKER_RADIUS, 0, 2 * Math.PI);
		ctx.fillStyle = '#d92b2b';
		ctx.fill();
		ctx.strokeStyle = outline;
		ctx.lineWidth = 1.5;
		ctx.stroke();
		ctx.fillStyle = '#fff';
		ctx.fillText(String(index + 1), px, py + 4);
	});
	ctx.textAlign = 'left';
}

/** Max-hold that first lowers the held trace by `fadeDb`, so a fading hold drops back to the live level. */
export function maxHold(peak: Float32Array | undefined, data: Float32Array, fadeDb = 0): Float32Array {
	if (!peak || peak.length !== data.length) return data.slice();
	for (let i = 0; i < data.length; i++) {
		const held = peak[i] - fadeDb;
		peak[i] = held > data[i] ? held : data[i];
	}
	return peak;
}
