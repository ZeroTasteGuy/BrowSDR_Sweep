import { reduceBins } from './fpv';
import { SpectrumFrameLimiter } from './spectrum-rate';

/** The most bins a waterfall row holds; finer sweeps are reduced to it, keeping peaks. The trace keeps every bin. */
const MAX_ROW_BINS = 65536;
/** Rows waiting for the page are bounded by this many bins, so a stalled page can't pile up memory. */
const MAX_PENDING_BINS = 2 ** 21;
/** Enough for 1,600 sweeps a second and a frame that takes 150 ms. */
const MAX_PENDING_ROWS = 256;

/** How many sweep bins share one waterfall bin. */
export function sweepRowFactor(bins: number) {
	return Math.ceil(bins / MAX_ROW_BINS);
}

/**
 * Collects sweeps between two drawn frames and hands them over together: the peak of them all at full
 * resolution for the trace, and each one as a waterfall row. One batch at a time: the next waits until the
 * page has drawn the last one, so a page that can't keep up draws less often instead of falling behind.
 * Only when the buffer is full do sweeps share rows, keeping each bin's peak, so a short burst is never
 * dropped. All rows then share equally: the peak of many sweeps in one row would show as a bright line.
 */
export class SweepRowBatcher {
	private readonly rows: Float32Array;
	private readonly rowBins: number;
	private readonly maxRows: number;
	private readonly factor: number;
	private readonly limiter = new SpectrumFrameLimiter();
	private trace: Float32Array<ArrayBuffer> | undefined;
	private count = 0;
	/** Sweeps that share a row, and how many the newest row holds. */
	private perRow = 1;
	private inRow = 0;
	private busy = false;

	constructor(
		bins: number,
		private readonly emit: (trace: Float32Array<ArrayBuffer>, rows: Float32Array<ArrayBuffer>, count: number) => Promise<void> | void,
		private readonly fps: () => number,
	) {
		this.factor = sweepRowFactor(bins);
		this.rowBins = Math.ceil(bins / this.factor);
		this.maxRows = Math.max(2, Math.min(MAX_PENDING_ROWS, Math.floor(MAX_PENDING_BINS / this.rowBins)));
		this.rows = new Float32Array(this.maxRows * this.rowBins);
	}

	push(line: Float32Array, now: number) {
		if (this.trace) keepPeaks(this.trace, line);
		else this.trace = new Float32Array(line);
		const row = reduceBins(line, this.factor);
		if (this.count > 0 && this.inRow < this.perRow) {
			keepPeaks(this.row(this.count - 1), row);
			this.inRow++;
		} else {
			if (this.count === this.maxRows) this.joinRows();
			this.rows.set(row, this.count++ * this.rowBins);
			this.inRow = 1;
		}
		this.flush(now);
	}

	private row(index: number) {
		return this.rows.subarray(index * this.rowBins, (index + 1) * this.rowBins);
	}

	/** Make room by joining each two neighbouring rows into one. */
	private joinRows() {
		for (let i = 0; i < this.count; i += 2) {
			if (i > 0) this.row(i / 2).set(this.row(i));
			if (i + 1 < this.count) keepPeaks(this.row(i / 2), this.row(i + 1));
		}
		this.count = Math.ceil(this.count / 2);
		this.perRow *= 2;
	}

	private flush(now: number) {
		if (this.busy || !this.trace || !this.limiter.shouldDraw(now, this.fps())) return;
		const { count, trace } = this;
		this.count = 0;
		this.perRow = 1;
		this.trace = undefined;
		this.busy = true;
		const done = () => {
			this.busy = false;
		};
		Promise.resolve(this.emit(trace, this.rows.slice(0, count * this.rowBins), count)).then(done, done);
	}
}

/** Raise each bin of `target` to `line` where that is stronger. */
export function keepPeaks(target: Float32Array, line: Float32Array) {
	for (let i = 0; i < line.length; i++) if (line[i] > target[i]) target[i] = line[i];
	return target;
}
