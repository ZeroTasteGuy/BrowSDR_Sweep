import { planSweep, SWEEP_MAX_MHZ, SWEEP_TUNE_STEP_HZ } from '@/devices/hackrf/sweep';
import type { SweepPlan, SweepRequest } from '@/devices/hackrf/types';

/** The bridge cuts its tunings to the requested range, so the stick isn't tied to whole 20 MHz steps. */
export const BIRRIA_SWEEP_STEP_HZ = 5_000_000;
/** What the MT7921AU can tune to, in MHz. */
const BIRRIA_RANGES_MHZ = [
	[2156, 2610],
	[4000, 8000],
];

export function birriaCanTune(startMHz: number, stopMHz = startMHz): boolean {
	return BIRRIA_RANGES_MHZ.some(([low, high]) => startMHz >= low && stopMHz <= high);
}

/** The span of live receive. The bridge covers it with a single tuning, so it repeats without gaps. */
const BIRRIA_LIVE_SPAN_MHZ = 40;

/** The range live receive shows around a centre frequency, 40 MHz unless told otherwise, moved inward at the edges of what the stick receives. */
export function birriaLiveRange(centerMHz: number, spanMHz = BIRRIA_LIVE_SPAN_MHZ): { startMHz: number; stopMHz: number } {
	const band = BIRRIA_RANGES_MHZ.find(([low, high]) => centerMHz >= low && centerMHz <= high);
	let startMHz = Math.round(centerMHz) - spanMHz / 2;
	if (band) startMHz = Math.max(band[0], Math.min(Math.min(band[1], SWEEP_MAX_MHZ) - spanMHz, startMHz));
	return { startMHz, stopMHz: startMHz + spanMHz };
}

/** Where reception was checked with real signals. The stick tunes further, but nobody has tested what it hears there. */
const BIRRIA_TESTED_5GHZ = [5080, 6185];

/** A warning for a 5 GHz range that goes past what was tested, or an empty string. */
export function birriaRangeNote(startMHz: number, stopMHz: number): string {
	const [low, high] = BIRRIA_TESTED_5GHZ;
	if (startMHz < BIRRIA_RANGES_MHZ[1][0] || (startMHz >= low && stopMHz <= high)) return '';
	return `Untested below ${low} and above ${high} MHz: weak or missing signals there may be the stick, not the air.`;
}

/** What a range is rounded to on this device. Unknown devices get the finer step, so a saved range survives a reload. */
export function sweepStepHz(deviceType: string | undefined): number {
	return deviceType === 'hackrf' ? SWEEP_TUNE_STEP_HZ : BIRRIA_SWEEP_STEP_HZ;
}

export function planDeviceSweep(deviceType: string | undefined, request: SweepRequest): SweepPlan {
	const plan = planSweep(request, sweepStepHz(deviceType));
	if (deviceType !== 'birria') return plan;
	const band = BIRRIA_RANGES_MHZ.find(([low, high]) => plan.startMHz >= low && Math.ceil(request.stopMHz) <= high);
	if (!band) throw new Error('The Wi-Fi stick receives 2156–2610 MHz and 4000–7250 MHz. Pick a range inside one of these.');
	const stepMHz = BIRRIA_SWEEP_STEP_HZ / 1e6;
	if (plan.stopMHz > band[1] && plan.stopMHz - plan.startMHz > stepMHz) {
		// Rounding up went past what the stick receives: leave out the last, partial step.
		plan.stopMHz -= stepMHz;
		plan.binCount -= (stepMHz * 1e6) / plan.binWidthHz;
	}
	return plan;
}

/**
 * Stitches the BirriaSDR bridge's sweep steps into one line over the plan's range. Each message is
 * a little-endian uint64 frequency of its first bin in Hz, then float32 dB bins at the plan's bin
 * width; the bridge already did the FFT. onSweep fires each time the steps wrap back to the start
 * (or repeat, for a range the bridge covers with a single tuning).
 */
export class BirriaSweepAssembler {
	readonly line: Float32Array;
	sweepCount = 0;
	private lastHz = Infinity;
	private started = false;
	private readonly startHz: number;

	constructor(
		private readonly plan: SweepPlan,
		private readonly onSweep: (line: Float32Array) => void,
	) {
		this.line = new Float32Array(plan.binCount).fill(-200);
		this.startHz = plan.startMHz * 1e6;
	}

	push(data: ArrayBufferView): void {
		if (data.byteLength < 12) return;
		const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
		const firstHz = view.getUint32(0, true) + view.getUint32(4, true) * 2 ** 32;
		// A step at or before the previous one starts a new sweep. A range that fits in one tuning
		// repeats the same step, so every message is a whole sweep.
		if (firstHz <= this.lastHz) {
			if (this.started) {
				this.sweepCount++;
				this.onSweep(this.line);
			}
			this.started = true;
		}
		this.lastHz = firstHz;
		const count = Math.floor((data.byteLength - 8) / 4);
		const offset = data.byteOffset + 8;
		const bins =
			offset % 4 === 0 ? new Float32Array(data.buffer, offset, count) : new Float32Array(data.buffer.slice(offset, offset + count * 4));
		const position = Math.round((firstHz - this.startHz) / this.plan.binWidthHz);
		const skip = Math.max(0, -position);
		const n = Math.min(bins.length, this.line.length - position) - skip;
		if (n > 0) this.line.set(bins.subarray(skip, skip + n), position + skip);
	}
}
