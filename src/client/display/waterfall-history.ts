import type { WaterfallLevel } from './types';

export const WATERFALL_DB_MIN = -192;
export const WATERFALL_DB_SPAN = 256;

/** Full FFT followed by peak-preserving levels, each four times smaller. */
export function createWaterfallLayout(bins: number, maxTextureSize: number, requestedHistory: number) {
	const levels: WaterfallLevel[] = [];
	let count = bins;
	let offset = 0;
	let scale = 1;
	while (true) {
		levels.push({ offset, bins: count, scale });
		offset += count;
		if (count === 1) break;
		count = Math.ceil(count / 4);
		scale *= 4;
	}
	const width = Math.min(bins, maxTextureSize);
	const tiles = Math.ceil(offset / width);
	// Bound storage to 104 MiB, and reserve one slot for the fractional preview.
	const slots = Math.min(Math.floor(maxTextureSize / tiles), Math.floor((104 * 1024 * 1024) / (width * tiles * 2)));
	if (slots < 2) throw new Error('FFT history exceeds the GPU texture limits');
	const history = Math.min(requestedHistory, slots - 1);
	return { levels, width, tiles, history, height: (history + 1) * tiles };
}

export function encodeWaterfallLine(
	input: Float32Array | number[],
	levels: ReturnType<typeof createWaterfallLayout>['levels'],
	values: Float32Array,
	bytes: Uint8Array,
) {
	values.set(input);
	for (let level = 1; level < levels.length; level++) {
		const { offset: from, bins: available } = levels[level - 1];
		const { offset: to, bins } = levels[level];
		for (let bin = 0; bin < bins; bin++) {
			const end = from + Math.min(bin * 4 + 4, available);
			let peak = -Infinity;
			for (let child = from + bin * 4; child < end; child++) if (values[child] > peak) peak = values[child];
			values[to + bin] = peak;
		}
	}
	const scale = 65535 / WATERFALL_DB_SPAN;
	for (let i = 0; i < values.length; i++) {
		const value = values[i];
		// Also false for NaN; infinities and gaps read as the lowest level.
		const encoded = value > WATERFALL_DB_MIN && value < Infinity ? Math.min(65535, ((value - WATERFALL_DB_MIN) * scale + 0.5) | 0) : 0;
		bytes[i * 2] = encoded >> 8;
		bytes[i * 2 + 1] = encoded & 255;
	}
}
