/** FPV band presets, the standard 5.8 GHz video channel tables, and peak finding on a sweep line. */

import type { FpvBand, SweepAxis, SweepPeak, SweepPreset } from './types';

/** Ranges are whole 20 MHz sweep steps, so they sweep exactly as entered. */
export const SWEEP_PRESETS: SweepPreset[] = [
	{ id: 'fpv-5g8', label: '5.8 GHz FPV (5540–5960)', startMHz: 5540, stopMHz: 5960 },
	{ id: 'wide-5g8', label: '5.8 GHz wide (5300–6000)', startMHz: 5300, stopMHz: 6000 },
	{ id: '2g4', label: '2.4 GHz (2400–2500)', startMHz: 2400, stopMHz: 2500 },
	{ id: 'sub-ghz', label: '868 / 915 MHz control (860–940)', startMHz: 860, stopMHz: 940 },
];

/** Only for the Wi-Fi stick: all it receives in each band. 1440 MHz is the most its own fast sweep takes, 32 steps of 45 MHz. */
export const STICK_PRESETS: SweepPreset[] = [
	{ id: 'stick-full', label: 'Full 5 GHz (5000–6440)', startMHz: 5000, stopMHz: 6440 },
	{ id: 'stick-full-2g4', label: 'Full 2.4 GHz (2360–2540)', startMHz: 2360, stopMHz: 2540 },
];

/** Peak hold fade speeds in dB per second; 0 holds peaks until cleared. */
export const PEAK_FADE_OPTIONS = [
	{ value: 0, label: 'Off (hold)' },
	{ value: 3, label: 'Slow (3 dB/s)' },
	{ value: 10, label: 'Medium (10 dB/s)' },
	{ value: 30, label: 'Fast (30 dB/s)' },
];

export const FPV_BANDS: FpvBand[] = [
	{ id: 'R', name: 'Raceband', channels: [5658, 5695, 5732, 5769, 5806, 5843, 5880, 5917] },
	{ id: 'F', name: 'Fatshark', channels: [5740, 5760, 5780, 5800, 5820, 5840, 5860, 5880] },
	{ id: 'A', name: 'Band A', channels: [5865, 5845, 5825, 5805, 5785, 5765, 5745, 5725] },
	{ id: 'B', name: 'Band B', channels: [5733, 5752, 5771, 5790, 5809, 5828, 5847, 5866] },
	{ id: 'E', name: 'Band E', channels: [5705, 5685, 5665, 5645, 5885, 5905, 5925, 5945] },
	// Race sets spaced to keep intermodulation off each other's channels.
	{ id: 'IMD6C', name: 'IMD6C', channels: [5658, 5695, 5760, 5800, 5880, 5917], labels: ['R1', 'R2', 'F2', 'F4', 'R7', 'R8'] },
	{
		id: 'IMD8C',
		name: 'IMD8C (IMD6C + L6, L7)',
		channels: [5547, 5584, 5658, 5695, 5760, 5800, 5880, 5917],
		labels: ['L6', 'L7', 'R1', 'R2', 'F2', 'F4', 'R7', 'R8'],
	},
];

/** A channel's display name: "R5" for band channels, or its own name in mixed sets. */
export function channelLabel(band: FpvBand, index: number): string {
	return band.labels?.[index] ?? `${band.id}${index + 1}`;
}

/**
 * How much of the band one channel's own view shows: a whole digital video signal (HDZero measures 24 MHz) with noise
 * floor on both sides, but no Raceband neighbour, 37 MHz away. Two HackRF steps, or a single tuning of the Wi-Fi stick.
 */
export const CHANNEL_SPAN_MHZ = 40;

/** A preset for each channel of a set, lowest frequency first. */
export function channelPresets(band: FpvBand): SweepPreset[] {
	return band.channels
		.map((channel, index) => ({
			id: `channel-${channel}`,
			label: `${channelLabel(band, index)} (${channel})`,
			startMHz: channel - CHANNEL_SPAN_MHZ / 2,
			stopMHz: channel + CHANNEL_SPAN_MHZ / 2,
		}))
		.sort((a, b) => a.startMHz - b.startMHz);
}

const binMHz = (axis: SweepAxis) => axis.binWidthHz / 1e6;

/** Median level of the line, as an estimate of the noise floor. An even sample of the bins is enough. */
export function noiseFloor(line: Float32Array): number {
	const stride = Math.ceil(line.length / 4096);
	const sample = new Float32Array(Math.ceil(line.length / stride));
	for (let i = 0; i < sample.length; i++) sample[i] = line[i * stride];
	const valid = sample.filter((value) => value > -200).sort();
	return valid.length ? valid[Math.floor(valid.length / 2)] : -200;
}

/**
 * The strongest peaks at least `minSeparationMHz` apart and `minAboveFloorDb` above the noise floor,
 * strongest first. Greedy: take the highest bin, blank its neighbourhood, repeat. With `maxWidthMHz`, wide
 * signals count once and report the centre of their power, because the highest bin of a flat-topped
 * digital video signal is anywhere in its width.
 */
export function findPeaks(
	line: Float32Array,
	axis: SweepAxis,
	count: number,
	minSeparationMHz: number,
	minAboveFloorDb = 10,
	maxWidthMHz = 0,
): SweepPeak[] {
	const threshold = noiseFloor(line) + minAboveFloorDb;
	const guard = Math.max(1, Math.round(minSeparationMHz / binMHz(axis)));
	const rest = line.slice();
	const peaks: SweepPeak[] = [];
	while (peaks.length < count) {
		let bin = 0;
		for (let i = 1; i < rest.length; i++) if (rest[i] > rest[bin]) bin = i;
		if (!(rest[bin] >= threshold)) break;
		const signal = maxWidthMHz ? signalAround(rest, bin, axis, maxWidthMHz) : { from: bin, to: bin, centre: bin };
		peaks.push({ freqMHz: axis.startMHz + signal.centre * binMHz(axis), db: line[bin] });
		rest.fill(-Infinity, Math.max(0, signal.from - guard + 1), signal.to + guard);
	}
	return peaks;
}

/** A signal's flat top may dip this far, for this many MHz, before it counts as two signals. */
const TOP_DB = 10;
const DIP_MHZ = 0.5;

/** The run of bins near the level of the peak at `bin`, and the centre of its power. */
function signalAround(line: Float32Array, bin: number, axis: SweepAxis, maxWidthMHz: number) {
	const level = line[bin] - TOP_DB;
	const reach = Math.round(maxWidthMHz / binMHz(axis));
	const dip = Math.max(1, Math.round(DIP_MHZ / binMHz(axis)));
	const edge = (step: 1 | -1) => {
		let last = bin;
		for (let i = bin + step; line[i] !== undefined && Math.abs(i - bin) <= reach && Math.abs(i - last) <= dip; i += step)
			if (line[i] >= level) last = i;
		return last;
	};
	const from = edge(-1);
	const to = edge(1);
	let total = 0;
	let moment = 0;
	for (let i = from; i <= to; i++) {
		const power = dbToPower(line[i]);
		total += power;
		moment += power * i;
	}
	return { from, to, centre: moment / total };
}

/** 1/16 dB steps from -200 to +56 dB: averaging runs on every drawn frame, and a table is far cheaper than pow. */
const POWER_TABLE = Float64Array.from({ length: 4096 }, (_, i) => 10 ** ((i / 16 - 200) / 10));

function dbToPower(db: number) {
	return POWER_TABLE[Math.max(0, Math.min(4095, Math.round((db + 200) * 16)))];
}

/** Exponential average across sweeps in linear power, so the analysis isn't thrown by single-sweep noise. */
export function averagePower(previous: Float32Array | undefined, line: Float32Array, weight = 0.3): Float32Array {
	const fresh = !previous || previous.length !== line.length;
	const average = fresh ? new Float32Array(line.length) : previous;
	const take = fresh ? 1 : weight;
	for (let i = 0; i < line.length; i++) average[i] += (dbToPower(line[i]) - average[i]) * take;
	return average;
}

/** Average power back in dB. */
export function powerToDb(power: Float32Array): Float32Array {
	return power.map((value) => (value > 0 ? 10 * Math.log10(value) : -200));
}

/** Combine each `factor` neighbouring bins into one, keeping the peak. */
export function reduceBins(line: Float32Array, factor: number): Float32Array {
	if (factor <= 1) return line;
	const out = new Float32Array(Math.ceil(line.length / factor));
	for (let i = 0, from = 0; i < out.length; i++, from += factor) {
		const end = Math.min(line.length, from + factor);
		let peak = -Infinity;
		for (let j = from; j < end; j++) if (line[j] > peak) peak = line[j];
		out[i] = peak;
	}
	return out;
}
