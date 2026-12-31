import { SpectrumFrameLimiter } from './spectrum-rate';

/** Rows waiting for the page are bounded by this many bins, so a stalled page can't pile up memory. */
const MAX_PENDING_BINS = 2 ** 20;
const MAX_PENDING_ROWS = 64;

/**
 * Collects sweep lines between two drawn frames and hands them over together, one batch at a time: the
 * next batch waits until the page has drawn the last one. A page that can't keep up therefore draws less
 * often instead of falling behind. Only when the buffer is full are further sweeps folded into the newest
 * row, keeping each bin's peak, so a short burst is never dropped.
 */
export class SweepRowBatcher {
	private readonly rows: Float32Array;
	private readonly maxRows: number;
	private readonly limiter = new SpectrumFrameLimiter();
	private count = 0;
	private busy = false;

	constructor(
		private readonly bins: number,
		private readonly emit: (rows: Float32Array<ArrayBuffer>, count: number) => Promise<void> | void,
		private readonly fps: () => number,
	) {
		this.maxRows = Math.max(1, Math.min(MAX_PENDING_ROWS, Math.floor(MAX_PENDING_BINS / bins)));
		this.rows = new Float32Array(this.maxRows * bins);
	}

	push(line: Float32Array, now: number) {
		if (this.count < this.maxRows) this.rows.set(line, this.count++ * this.bins);
		else keepPeaks(this.rows.subarray((this.count - 1) * this.bins), line);
		this.flush(now);
	}

	private flush(now: number) {
		if (this.busy || !this.count || !this.limiter.shouldDraw(now, this.fps())) return;
		const { count } = this;
		this.count = 0;
		this.busy = true;
		const done = () => {
			this.busy = false;
		};
		Promise.resolve(this.emit(this.rows.slice(0, count * this.bins), count)).then(done, done);
	}
}

/** Raise each bin of `target` to `line` where that is stronger. */
export function keepPeaks(target: Float32Array, line: Float32Array) {
	for (let i = 0; i < line.length; i++) if (line[i] > target[i]) target[i] = line[i];
	return target;
}
