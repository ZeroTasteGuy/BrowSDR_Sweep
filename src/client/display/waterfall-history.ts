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

/** Quantize a line to 16 bits per bin and fill the coarser levels after it. NaN and -Infinity read as the lowest level. */
export function encodeWaterfallLine(
	input: Float32Array | number[],
	levels: ReturnType<typeof createWaterfallLayout>['levels'],
	texels: Uint16Array,
) {
	const scale = 65535 / WATERFALL_DB_SPAN;
	const { bins } = levels[0];
	for (let i = 0; i < bins; i++) {
		const value = (input[i] - WATERFALL_DB_MIN) * scale + 0.5;
		texels[i] = value > 0 ? (value < 65535 ? value : 65535) : 0;
	}
	for (let level = 1; level < levels.length; level++) {
		const { offset: from, bins: available } = levels[level - 1];
		const { offset: to, bins: count } = levels[level];
		const end = from + available;
		for (let bin = 0, child = from; bin < count; bin++) {
			let peak = 0;
			for (const last = Math.min(child + 4, end); child < last; child++) if (texels[child] > peak) peak = texels[child];
			texels[to + bin] = peak;
		}
	}
}
