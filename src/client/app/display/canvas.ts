import type { AppInstance } from '@/app/core/receiver.types';
import { VFO_COLORS } from '@/app/core/constants';
import { WaterfallGL } from '@/display/utils';
import { HighResolutionWaterfall } from '@/display/waterfall-gl';
import { waterfallPalette } from '@/display/palettes';
import { SpectrumFrameLimiter, WaterfallClock } from '@/display/spectrum-rate';
import { keepPeaks, sweepRowFactor } from '@/display/sweep-rows';
import { sidebandOffsetHz } from '@/worker/decoders/ssb';
import { applyAutoLevels, updateContrast } from './contrast';
import { submitDiscovery, drawDiscovery } from '@/app/discovery/bridge';
import { drawSweepOverlays, trackSweepFrame } from './sweep-overlay';
import { createSweepSelection } from './sweep-selection';
import type { SweepPlan } from '@/devices/hackrf/types';
import type { SweepSelection } from './types';

export const canvasMethods = {
	initCanvas(this: AppInstance) {
		const fftSize =
			this.sweep.active && this.sweep.plan
				? Math.ceil(this.sweep.plan.binCount / sweepRowFactor(this.sweep.plan.binCount))
				: this.radio.fftSize;
		const { waterfall } = this.$refs;

		this._waterfallEngine?.destroy?.();
		this._waterfallRow = undefined;
		this.renderSize = Math.min(fftSize, 8192);
		if (this.display.highResolutionWaterfall) {
			try {
				this._waterfallEngine = new HighResolutionWaterfall(waterfall, fftSize, 512);
				this.renderSize = fftSize;
			} catch (error) {
				console.warn('High-resolution waterfall unavailable; using the standard renderer', error);
				this.showMsg('High-resolution waterfall unavailable on this device. Using the standard waterfall.');
				this._waterfallEngine = new WaterfallGL(waterfall, this.renderSize, 512);
			}
		} else {
			this._waterfallEngine = new WaterfallGL(waterfall, this.renderSize, 512);
		}

		this._waterfallEngine.setRange(this.display.minDB, this.display.maxDB);
		applyWaterfallPalette(this);
		applyWaterfallSmoothing(this);
		this._lastSpectrumData = undefined;
		this._autoLevels = undefined;
		this._waterfallClock = new WaterfallClock();
		this._remoteSpectrumLimiter = new SpectrumFrameLimiter();

		this.resizeFftCanvas();

		// Re-apply saved zoom to the newly created engine
		this.applyZoomToEngine();
	},
	resizeFftCanvas(this: AppInstance) {
		const fft = this.$refs.fft;
		const rect = this.$refs.fftContainer.getBoundingClientRect();
		const dpr = window.devicePixelRatio || 1;
		fft.width = rect.width * dpr;
		fft.height = rect.height * dpr;
		// Let CSS width:100%/height:100% handle display sizing
		// so the canvas shrinks with its container
		fft.style.width = '';
		fft.style.height = '';
		const context = fft.getContext('2d');
		if (!context) return;
		this._fftCtx = context;
		this._fftCtx.scale(dpr, dpr);
		if (this._waterfallEngine instanceof HighResolutionWaterfall) this._waterfallEngine.render();

		// Redraw spectrum with last frame data if available
		if (this._lastSpectrumData) {
			this._zoomRepaint = true;
			this.drawSpectrum(this._lastSpectrumData);
			this._zoomRepaint = false;
		}
	},
	/**
	 * Draw a batch of sweeps on the next frame: `trace` is their peak, `rows` the waterfall rows. Resolves once drawn,
	 * which is what lets the next batch through. `plan` drops batches left over from an earlier range.
	 */
	drawSweepRows(this: AppInstance, trace: Float32Array, rows: Float32Array, count: number, plan: SweepPlan | null) {
		return new Promise<void>((resolve) => {
			requestAnimationFrame(() => {
				try {
					const bins = rows.length / count;
					if (!this.running || !this.sweep.active || plan !== this.sweep.plan) return;
					const lines = Array.from({ length: count }, (_, row) => rows.subarray(row * bins, (row + 1) * bins));
					this.drawSpectrum(trace, lines);
				} finally {
					resolve();
				}
			});
		});
	},
	/** `lines` are the waterfall rows of the sweeps behind this frame, oldest first, when the waterfall should show them one by one. */
	drawSpectrum(this: AppInstance, data: Float32Array, lines?: Float32Array[]) {
		if (!this._fftCtx) return;
		if (!this.running && !this._zoomRepaint) return;

		// Cache latest frame so zoom/pan can repaint immediately without new data
		if (!this._zoomRepaint) this._lastSpectrumData = data;
		if (!this._zoomRepaint) trackFrame(this, data);

		// FPS calculation
		const now = performance.now();
		if (!this._zoomRepaint) applyAutoLevels(this, data, lines, now);
		const range = updateContrast.call(this);
		if (this.remoteMode === 'client' && !this._zoomRepaint && !this._remoteSpectrumLimiter.shouldDraw(now, this.display.spectrumFps))
			return;
		if (!this._zoomRepaint && !this._lastFrameTime) {
			this._lastFrameTime = now;
			this._framesDrawn = 0;
		} else if (!this._zoomRepaint) {
			this._framesDrawn++;
			if (now - this._lastFrameTime >= 1000) {
				this.fps = Math.round((this._framesDrawn * 1000) / (now - this._lastFrameTime));
				this._framesDrawn = 0;
				this._lastFrameTime = now;
			}
		}

		// Re-sample data to exactly renderSize bins for the waterfall texture.
		// Downsample (max-hold) when input is larger, linear-interpolate when smaller
		// (e.g. compressed remote frames arrive as 2048 bins but renderSize is 8192).
		renderWaterfallFrame.call(this, data, now, lines);

		const ctx = this._fftCtx;
		const dpr = window.devicePixelRatio || 1;
		const w = ctx.canvas.width / dpr;
		const h = ctx.canvas.height / dpr;

		ctx.fillStyle = '#0c0c0e';
		ctx.fillRect(0, 0, w, h);
		drawGrid(ctx, w, h, range);

		// Spectrum Data
		ctx.save();
		ctx.beginPath();

		const pointsToDraw = Math.floor(data.length / this.view.zoomScale);
		const startIdx = Math.floor(data.length * this.view.zoomOffset);
		const dbRange = range.maxDB - range.minDB;

		// Decimate points so we don't draw 65k lines
		const drawPoints = Math.min(w, pointsToDraw);
		const factor = pointsToDraw / drawPoints;

		for (let i = 0; i < drawPoints; i++) {
			const start = startIdx + Math.floor(i * factor);
			const end = startIdx + Math.floor((i + 1) * factor);

			let valDB = -1000;
			for (let j = start; j < end; j++) {
				if (j >= data.length) break;
				if (data[j] > valDB) valDB = data[j];
			}

			valDB = Math.max(range.minDB, Math.min(range.maxDB, valDB));

			// 0 is bottom (minDB), 1 is top (maxDB)
			const n = (valDB - range.minDB) / dbRange;
			const y = h - h * n;

			const x = (i / drawPoints) * w;

			if (i === 0) {
				ctx.moveTo(x, y);
			} else {
				ctx.lineTo(x, y);
			}
		}
		ctx.strokeStyle = 'rgba(255, 214, 214, 0.95)';
		ctx.lineWidth = 1.0;
		ctx.stroke();

		// Fill under the trace: the accent red at the top fading out at the floor.
		ctx.lineTo(w, h);
		ctx.lineTo(0, h);
		ctx.fillStyle = spectrumFill(ctx, h);
		ctx.fill();
		ctx.restore();

		drawOverlays.call(this, w, h, range);
	},
};

let fillCache: { ctx: CanvasRenderingContext2D; h: number; gradient: CanvasGradient } | undefined;
function spectrumFill(ctx: CanvasRenderingContext2D, h: number) {
	if (fillCache?.ctx === ctx && fillCache.h === h) return fillCache.gradient;
	const gradient = ctx.createLinearGradient(0, 0, 0, h);
	gradient.addColorStop(0, 'rgba(246, 171, 171, 0.85)');
	gradient.addColorStop(0.35, 'rgba(239, 91, 91, 0.75)');
	gradient.addColorStop(0.75, 'rgba(184, 38, 43, 0.5)');
	gradient.addColorStop(1, 'rgba(90, 20, 26, 0.35)');
	fillCache = { ctx, h, gradient };
	return gradient;
}

/** Faint vertical quarters plus a horizontal line and label every 10 dB. */
function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number, range: { minDB: number; maxDB: number }) {
	ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
	ctx.lineWidth = 1;
	ctx.beginPath();
	for (const p of [0.25, 0.5, 0.75]) {
		ctx.moveTo(Math.round(w * p) + 0.5, 0);
		ctx.lineTo(Math.round(w * p) + 0.5, h);
	}
	const span = range.maxDB - range.minDB;
	const stepDb = span > 120 ? 20 : span > 50 ? 10 : 5;
	const labels: Array<[number, number]> = [];
	for (let db = Math.ceil(range.minDB / stepDb) * stepDb; db <= range.maxDB; db += stepDb) {
		const y = Math.round(h - ((db - range.minDB) / span) * h) + 0.5;
		ctx.moveTo(0, y);
		ctx.lineTo(w, y);
		labels.push([db, y]);
	}
	ctx.stroke();
	ctx.fillStyle = 'rgba(160, 172, 186, 0.75)';
	ctx.font = '10px Inter, system-ui, sans-serif';
	for (const [db, y] of labels) if (y > 12 && y < h - 22) ctx.fillText(String(db), 4, y - 3);
}

/** Sweep mode shows its own overlays (channels, peak hold, peak markers) instead of VFO and discovery markers. */
function drawOverlays(this: AppInstance, w: number, h: number, range: { minDB: number; maxDB: number }) {
	if (this.sweep.active) {
		drawSweepOverlays(this, this._fftCtx, w, h, range);
		return;
	}
	if (this.showVfos) drawVfoHighlights.call(this, w, this._fftCtx, h);
	drawDiscovery(this, this._fftCtx, w, h);
}

function trackFrame(app: AppInstance, data: Float32Array) {
	if (app.sweep.active) trackSweepFrame(app, data);
	else submitDiscovery(app, data);
}

function drawVfoHighlights(this: AppInstance, w: number, ctx: CanvasRenderingContext2D, h: number) {
	for (let vi = 0; vi < this.vfos.length; vi++) {
		const vfo = this.vfos[vi];
		if (vfo.freq === null) continue;

		const muted = !vfo.enabled;
		const color = VFO_COLORS[vi % VFO_COLORS.length];
		const bandwidthHz = vfo.bandwidth;
		const currentSpanHz = this.radio.sampleRate / this.view.zoomScale;
		const pixelWidth = (bandwidthHz / currentSpanHz) * w;

		const offsetFreq = (vfo.freq - this.radio.centerFreq) * 1e6;
		const basePixel = (offsetFreq / this.radio.sampleRate) * w + w / 2;
		const zoomedPixelOffset = basePixel - this.view.zoomOffset * w;
		const centerPixel = zoomedPixelOffset * this.view.zoomScale;

		ctx.save();
		if (muted) ctx.globalAlpha = 0.35;

		// Tint block
		ctx.fillStyle = this.vfoTint(vi);
		const sidebandPixels = (sidebandOffsetHz(vfo.mode, bandwidthHz) / currentSpanHz) * w;
		ctx.fillRect(centerPixel + sidebandPixels - pixelWidth / 2, 0, Math.max(pixelWidth, 2), h);

		// Center line — dashed when muted to reinforce the mute state
		ctx.strokeStyle = color;
		ctx.lineWidth = 1;
		if (muted) ctx.setLineDash([4, 3]);
		ctx.beginPath();
		ctx.moveTo(centerPixel, 0);
		ctx.lineTo(centerPixel, h);
		ctx.stroke();
		ctx.setLineDash([]);

		// Label
		ctx.fillStyle = color;
		ctx.font = '10px Inter, sans-serif';
		ctx.fillText(muted ? `VFO ${vi + 1} (mute)` : `VFO ${vi + 1}`, centerPixel + 4, 12 + vi * 12);

		ctx.restore();
	}
}

/** Fit a line to exactly renderSize bins: max-hold when it is larger, linear interpolation when smaller. */
function resampleRow(app: AppInstance, data: Float32Array<ArrayBufferLike>) {
	const size = app.renderSize;
	if (data.length === size) return data;
	const row = app._waterfallRow?.length === size ? app._waterfallRow : (app._waterfallRow = new Float32Array(size));
	const factor = data.length / size;
	if (factor > 1) {
		for (let i = 0; i < size; i++) {
			let peak = -1000;
			const end = Math.floor((i + 1) * factor);
			for (let j = Math.floor(i * factor); j < end; j++) if (data[j] > peak) peak = data[j];
			row[i] = peak;
		}
	} else {
		// Interpolate so compressed remote frames fill the texture
		for (let i = 0; i < size; i++) {
			const srcPos = i * factor;
			const lo = Math.floor(srcPos);
			const hi = Math.min(lo + 1, data.length - 1);
			const t = srcPos - lo;
			row[i] = data[lo] * (1 - t) + data[hi] * t;
		}
	}
	return row;
}

function renderWaterfallFrame(this: AppInstance, data: Float32Array<ArrayBufferLike>, now: number, lines?: Float32Array[]) {
	const engine = this._waterfallEngine;
	if (this._zoomRepaint) {
		// For a zoom-only repaint, just redraw the existing texture at the new zoom
		engine.render?.();
		return;
	}
	const prepare = (line: Float32Array<ArrayBufferLike>) => {
		const row = smoothWaterfallRow(this, resampleRow(this, line));
		if (!this._gainMarkerPending) return row;
		this._gainMarkerPending = false;
		return withGainMarker(row.slice(), this.display.maxDB);
	};
	if (lines && sweepsOutpaceClock(this, lines.length, now) && this.sweep.waterfallSpeed === 'every') {
		for (const line of lines) {
			if ('appendLine' in engine) engine.appendLine(prepare(line));
			else engine.renderLine(prepare(line));
		}
		engine.render?.();
		// Restart the clock, so a switch to it doesn't add rows for the time it wasn't used.
		this._waterfallClock = new WaterfallClock();
		this._sweepHeld = undefined;
		return;
	}
	const step = this._waterfallClock.advance(now);
	let row = data;
	if (lines) {
		// Several sweeps share a row: keep their peaks until the row is complete.
		const held = lines.reduce(keepPeaks, this._sweepHeld ?? new Float32Array(lines[0].length).fill(-Infinity));
		this._sweepHeld = step.rows > 0 ? undefined : held;
		row = held;
	}
	engine.renderLine(prepare(row), step.rows, step.fraction);
}

/** Whether sweeps arrive faster than the 20 rows a second of the timed waterfall, so each can have its own row. */
function sweepsOutpaceClock(app: AppInstance, count: number, now: number) {
	const elapsed = app._sweepRowsAt === undefined ? 0 : now - app._sweepRowsAt;
	app._sweepRowsAt = now;
	if (elapsed > 0) {
		const measured = (count * 1000) / elapsed;
		const previous = app._sweepRowsPerSecond ?? measured;
		app._sweepRowsPerSecond = previous + (measured - previous) * Math.min(1, elapsed / 500);
	}
	return (app._sweepRowsPerSecond ?? 0) > 22;
}

/** Hand the chosen colours to the renderer. The high-resolution one recolours what is already on screen. */
export function applyWaterfallPalette(app: AppInstance) {
	const engine = app._waterfallEngine;
	if (!engine) return;
	engine.setPalette(waterfallPalette(app.display.waterfallPalette).colours);
	if (engine instanceof HighResolutionWaterfall) engine.render();
}

/** Hand the smoothing setting to a renderer that applies it to its whole history, and redraw. */
export function applyWaterfallSmoothing(app: AppInstance) {
	const engine = app._waterfallEngine;
	if (!(engine instanceof HighResolutionWaterfall)) return;
	const { time, frequency } = smoothingAmounts(app);
	engine.setSmoothing(time, frequency);
	engine.render();
}

/** How much to smooth over time and across frequency, from the Smooth amount and its direction. */
export function smoothingAmounts(app: AppInstance) {
	const amount = Math.max(0, Math.min(0.95, app.display.waterfallSmoothing || 0));
	const axes = app.display.smoothingAxes;
	return { time: axes === 'frequency' ? 0 : amount, frequency: axes === 'time' ? 0 : amount };
}

/**
 * Smoothing for the standard renderer, which keeps only colours and so smooths new rows only:
 * an exponential average over time and a short weighted average across neighbouring bins, in dB.
 * Returns the input untouched when smoothing is off.
 */
export function smoothWaterfallRow(app: AppInstance, row: Float32Array<ArrayBufferLike>): Float32Array<ArrayBufferLike> {
	// The high-resolution renderer smooths the whole history itself.
	const amounts = app._waterfallEngine instanceof HighResolutionWaterfall ? { time: 0, frequency: 0 } : smoothingAmounts(app);
	const smoothed = amounts.frequency > 0 ? smoothAcross(row, Math.min(0.7, amounts.frequency)) : row;
	if (!(amounts.time > 0)) {
		app._waterfallSmoothed = undefined;
		return smoothed;
	}
	const average = app._waterfallSmoothed;
	if (!average || average.length !== smoothed.length) {
		app._waterfallSmoothed = smoothed.slice();
		return app._waterfallSmoothed;
	}
	const take = 1 - amounts.time;
	for (let i = 0; i < smoothed.length; i++) average[i] = average[i] * amounts.time + smoothed[i] * take;
	return average;
}

function smoothAcross(row: Float32Array<ArrayBufferLike>, keep: number) {
	const out = new Float32Array(row.length);
	for (let i = 0; i < row.length; i++) {
		let total = row[i];
		let weight = 1;
		let w = keep;
		for (let d = 1; d <= 4 && w >= 0.05; d++, w *= keep) {
			if (i - d >= 0) {
				total += w * row[i - d];
				weight += w;
			}
			if (i + d < row.length) {
				total += w * row[i + d];
				weight += w;
			}
		}
		out[i] = total / weight;
	}
	return out;
}

/** A bright tick at both edges of the waterfall row where auto gain changed the gain. */
export function withGainMarker(row: Float32Array<ArrayBufferLike>, maxDB: number) {
	const width = Math.max(2, Math.round(row.length * 0.008));
	row.fill(maxDB + 20, 0, width);
	row.fill(maxDB + 20, row.length - width);
	return row;
}

export function mountCanvas(this: AppInstance) {
	const resumeAudio = () => {
		if (this.audioCtx && this.audioCtx.state === 'suspended') {
			this.audioCtx.resume().catch(() => {});
		}
	};
	document.body.addEventListener('click', resumeAudio, { passive: true });
	document.body.addEventListener('touchstart', resumeAudio, { passive: true });

	// Event listeners for tuning on canvas
	const selection = createSweepSelection(this);
	const { handleMouseMove, leaveListener, handleMouseDown, handleMouseUp, handleContextMenu, updateHover } = createMouseHandlers.call(
		this,
		selection,
	);

	const { handleTouchStart, handleTouchMove, handleTouchEnd } = createTouchHandlers.call(this, selection);

	const attachCanvasEvents = (canvas: HTMLElement) => {
		canvas.addEventListener('mousemove', handleMouseMove as EventListener);
		canvas.addEventListener('mouseleave', leaveListener);
		canvas.addEventListener('mousedown', handleMouseDown as EventListener);
		canvas.addEventListener('mouseup', handleMouseUp as EventListener);
		canvas.addEventListener('contextmenu', handleContextMenu);
		canvas.addEventListener(
			'wheel',
			(e: Event) => {
				const we = e as WheelEvent;
				this.handleWheelZoom(we, (we.currentTarget as HTMLElement).getBoundingClientRect());
				updateHover(we);
			},
			{ passive: false },
		);

		// Touch events for mobile
		canvas.addEventListener('touchstart', handleTouchStart as EventListener, { passive: false });
		canvas.addEventListener('touchmove', handleTouchMove as EventListener, { passive: false });
		canvas.addEventListener('touchend', handleTouchEnd as EventListener);
	};

	attachCanvasEvents(this.$refs.fft);
	attachCanvasEvents(this.$refs.waterfall);

	// Resize FFT canvas when browser window is resized
	let resizeTimer: ReturnType<typeof setTimeout>;
	const resize = () => {
		clearTimeout(resizeTimer);
		resizeTimer = setTimeout(() => {
			if (this._fftCtx) this.resizeFftCanvas();
		}, 150);
	};
	window.addEventListener('resize', resize);
	// The plot also changes size when the sidebar folds or the splitter moves.
	const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(resize);
	observer?.observe(this.$refs.fftContainer);
	this._canvasCleanup = () => {
		clearTimeout(resizeTimer);
		observer?.disconnect();
		window.removeEventListener('resize', resize);
		document.body.removeEventListener('click', resumeAudio);
		document.body.removeEventListener('touchstart', resumeAudio);
	};

	// Initial application of zoom bounds
	this.applyZoomToEngine();

	// Check for remote connection link in URL
	if (this.workspace) return; // Workspace opens shared receivers once for the entire page.
	const urlParams = new URLSearchParams(window.location.search);
	const connectId = urlParams.get('connect');
	if (connectId) {
		// Use connectToRemoteId to also add to recents
		setTimeout(() => {
			Promise.resolve((() => this.connectToRemoteId(connectId))()).catch((error: unknown) => console.error(error));
		}, 500);
		// Show overlay so the user provides a click gesture to unlock AudioContext.
		this.audioUnlockPendingId = connectId;
	}
}

function createMouseHandlers(this: AppInstance, selection: SweepSelection) {
	let isDraggingVFO = false;
	let isPanning = false;
	let lastPanX = 0;
	let dragPrevFreq = 0;
	const getFreqFromEvent = (e: MouseEvent) => {
		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const p = (e.clientX - rect.left) / rect.width;
		return this.minFreq + p * (this.maxFreq - this.minFreq);
	};

	const updateHover = (e: MouseEvent) => {
		const hoverFreq = getFreqFromEvent(e);
		this.hoverFreqText = hoverFreq.toFixed(3) + ' MHz';

		const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const p = (e.clientX - rect.left) / rect.width;
		const ht = this.$refs.hoverTick;
		ht.style.display = 'block';
		ht.style.left = p * 100 + '%';
	};

	const handleMouseMove = (e: MouseEvent) => {
		if (selection.mouseMove(e)) updateHover(e);
		else if (isDraggingVFO && !this.view.locked) {
			const f = getFreqFromEvent(e);
			const idx = this.activeVfoIndex;
			if (idx >= 0 && idx < this.vfos.length) {
				this.vfos[idx].freq = parseFloat(f.toFixed(3));
				this.updateBackendVfoParams(idx);
			}
		} else if (isPanning) {
			const dx = e.clientX - lastPanX;
			lastPanX = e.clientX;
			const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();

			// convert pixel delta to normalized view delta
			const pDelta = dx / rect.width;
			// adjust offset
			let newOffset = this.view.zoomOffset - pDelta / this.view.zoomScale;

			const maxOffset = 1.0 - 1.0 / this.view.zoomScale;
			if (newOffset < 0) newOffset = 0;
			if (newOffset > maxOffset) newOffset = maxOffset;

			this.view.zoomOffset = newOffset;
			this.applyZoomToEngine();
			updateHover(e);
		} else {
			updateHover(e);
		}
	};

	const leaveListener = () => {
		this.$refs.hoverTick.style.display = 'none';
		if (isDraggingVFO) {
			const idx = this.activeVfoIndex;
			if (idx >= 0 && idx < this.vfos.length) {
				const finalFreq = this.vfos[idx].freq;
				this.vfos[idx].freq = dragPrevFreq;
				this.validateAndApplyVfoFreq(idx, finalFreq);
			}
		}
		selection.cancel();
		isDraggingVFO = false;
		isPanning = false;
	};

	const handleMouseDown = (e: MouseEvent) => {
		if (selection.mouseDown(e)) return;
		if (e.button === 0 && !this.view.locked && this.showVfos && !this.sweep.active) {
			// Left click: set active VFO frequency
			isDraggingVFO = true;
			const f = getFreqFromEvent(e);
			const idx = this.activeVfoIndex;
			if (idx >= 0 && idx < this.vfos.length) {
				dragPrevFreq = this.vfos[idx].freq;
				this.vfos[idx].freq = parseFloat(f.toFixed(3));
				this.updateBackendVfoParams(idx);
			}
		} else if (e.button === 1 || e.button === 2) {
			// Middle/right click: pan without triggering browser autoscroll.
			e.preventDefault();
			isPanning = true;
			lastPanX = e.clientX;
		}
	};

	const handleMouseUp = (e: MouseEvent) => {
		selection.mouseUp(e);
		if (isDraggingVFO) {
			const idx = this.activeVfoIndex;
			if (idx >= 0 && idx < this.vfos.length) {
				const finalFreq = this.vfos[idx].freq;
				// Revert to pre-drag freq, then validate the final position
				this.vfos[idx].freq = dragPrevFreq;
				this.validateAndApplyVfoFreq(idx, finalFreq);
			}
		}
		isDraggingVFO = false;
		isPanning = false;
	};

	// Prevent context menu on right click for panning
	const handleContextMenu = (e: Event) => e.preventDefault();
	return { handleMouseMove, leaveListener, handleMouseDown, handleMouseUp, handleContextMenu, updateHover };
}

function createTouchHandlers(this: AppInstance, selection: SweepSelection) {
	let touchStartDist = 0;
	let touchStartScale = 1;
	let touchStartOffset = 0;
	let touchStartCenter = 0;
	let touchIsPanning = false;
	let touchLastX = 0;
	let touchStartX = 0;
	let touchStartY = 0;
	let touchStartTime = 0;
	const TAP_THRESHOLD = 10; // pixels
	const TAP_TIME = 300; // ms

	const getTouchDist = (t1: Touch, t2: Touch) => Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

	const handleTouchStart = (e: TouchEvent) => {
		if (e.touches.length === 2) {
			// Pinch start
			e.preventDefault();
			selection.cancel();
			touchIsPanning = false;
			touchStartDist = getTouchDist(e.touches[0], e.touches[1]);
			touchStartScale = this.view.zoomScale;
			touchStartOffset = this.view.zoomOffset;
			const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
			touchStartCenter = ((e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left) / rect.width;
		} else if (e.touches.length === 1) {
			// Single finger — could be pan or tap
			touchIsPanning = false;
			touchLastX = e.touches[0].clientX;
			touchStartX = e.touches[0].clientX;
			touchStartY = e.touches[0].clientY;
			touchStartTime = Date.now();
		}
	};

	const handleTouchMove = (e: TouchEvent) => {
		if (e.touches.length === 2) {
			// Pinch-to-zoom
			e.preventDefault();
			const dist = getTouchDist(e.touches[0], e.touches[1]);
			const scaleFactor = dist / touchStartDist;
			const newScale = Math.max(1.0, Math.min(100.0, touchStartScale * scaleFactor));

			// Keep the pinch center point fixed
			const absTarget = touchStartOffset + touchStartCenter / touchStartScale;
			let newOffset = absTarget - touchStartCenter / newScale;
			const maxOffset = 1.0 - 1.0 / newScale;
			newOffset = Math.max(0, Math.min(maxOffset, newOffset));

			this.view.zoomScale = newScale;
			this.view.zoomOffset = newOffset;
			this.applyZoomToEngine();
		} else if (selection.touchMove(e, touchStartX, touchStartY)) {
			return;
		} else if (e.touches.length === 1) {
			// Single finger pan (only when zoomed in)
			const dx = e.touches[0].clientX - touchStartX;
			const dy = e.touches[0].clientY - touchStartY;

			// If we haven't started panning yet, check if we've moved enough
			if (!touchIsPanning) {
				if (Math.abs(dx) > TAP_THRESHOLD || Math.abs(dy) > TAP_THRESHOLD) {
					touchIsPanning = true;
				} else {
					return;
				}
			}

			if (this.view.zoomScale > 1.0) {
				e.preventDefault();
				const pixDx = e.touches[0].clientX - touchLastX;
				touchLastX = e.touches[0].clientX;
				const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
				const pDelta = pixDx / rect.width;
				let newOffset = this.view.zoomOffset - pDelta / this.view.zoomScale;
				const maxOffset = 1.0 - 1.0 / this.view.zoomScale;
				newOffset = Math.max(0, Math.min(maxOffset, newOffset));
				this.view.zoomOffset = newOffset;
				this.applyZoomToEngine();
			}
		}
	};

	const handleTouchEnd = (e: TouchEvent) => {
		if (selection.touchEnd(e)) return;
		if (e.touches.length === 0 && !touchIsPanning && !this.view.locked && this.showVfos && !this.sweep.active) {
			// Tap-to-tune: only if it was a quick, short-distance touch
			const elapsed = Date.now() - touchStartTime;
			if (elapsed < TAP_TIME) {
				const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
				const p = (touchStartX - rect.left) / rect.width;
				const f = this.minFreq + p * (this.maxFreq - this.minFreq);
				const idx = this.activeVfoIndex;
				if (idx >= 0 && idx < this.vfos.length) {
					this.validateAndApplyVfoFreq(idx, parseFloat(f.toFixed(3)));
				}
			}
		}
		touchIsPanning = false;
	};
	return { handleTouchStart, handleTouchMove, handleTouchEnd };
}
