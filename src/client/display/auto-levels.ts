import type { ContrastRange } from './contrast.types';

/** Where the noise floor and the strongest signal sit in the picture: 0 is its bottom edge, 1 its top. */
const FLOOR_AT = 0.06;
const PEAK_AT = 0.95;
/** Without a signal, the noise is not stretched further than this. */
const MIN_SPAN_DB = 20;
/** The top goes by the strongest signal of the last one to two such periods, and comes down at this rate. */
const PEAK_HOLD_MS = 2000;
const PEAK_FALL_DB_PER_S = 20;
/** How fast the picture glides to new levels, and how far they must move before it does. */
const GLIDE_MS = 250;
const FLOOR_MS = 400;
const DEADBAND_DB = 1;
/** After a gain change every level is new: follow at once for this long. */
const FAST_MS = 600;

const BLOCKS = 64;
const PER_BLOCK = 15;
/** Values this low mean "not received", not noise. */
const EMPTY_DB = -190;

/**
 * The noise floor of a spectrum: the median of each of 64 parts of it, and of those a low one. A part under a
 * signal doesn't count that way, so the floor stays put with up to 85 % of the view occupied.
 */
export function noiseFloor(data: Float32Array): number | null {
	const medians: number[] = [];
	const width = data.length / BLOCKS;
	const step = Math.max(1, width / PER_BLOCK);
	const values: number[] = [];
	for (let block = 0; block < BLOCKS; block++) {
		values.length = 0;
		for (let at = block * width; at < (block + 1) * width; at += step) {
			const value = data[Math.floor(at)];
			if (value > EMPTY_DB && value < Infinity) values.push(value);
		}
		if (values.length) medians.push(values.sort((a, b) => a - b)[values.length >> 1]);
	}
	if (!medians.length) return null;
	return medians.sort((a, b) => a - b)[Math.floor(medians.length * 0.1)];
}

function strongest(data: Float32Array): number {
	let peak = -Infinity;
	for (let i = 0; i < data.length; i++) if (data[i] > peak && data[i] < Infinity) peak = data[i];
	return peak;
}

/** The range that puts `floor` and `peak` at their places in the picture. */
export function levelRange(floor: number, peak: number): ContrastRange {
	const span = Math.max(MIN_SPAN_DB, (peak - floor) / (PEAK_AT - FLOOR_AT));
	const minDB = Math.max(-200, floor - FLOOR_AT * span);
	return { minDB, maxDB: Math.max(minDB + 1, minDB + span) };
}

/**
 * Keeps the strongest signal just below the top of the picture and the noise floor just above its bottom,
 * whatever the transmitter power or the gain. The top rises at once, so nothing is ever cut off, and comes
 * down slowly, so a signal sent in bursts doesn't make the picture pump.
 */
export class AutoLevels {
	private floor: number | undefined;
	private peak = -Infinity;
	/** The strongest in this period and in the one before. */
	private recent = [-Infinity, -Infinity];
	private periodAt = 0;
	private at = 0;
	private fastUntil = 0;
	private gliding = false;

	/** The gain changed: levels from before mean nothing any more. */
	gainChanged(now: number) {
		this.fastUntil = now + FAST_MS;
	}

	/**
	 * `trace` is the drawn spectrum, `rows` the waterfall lines behind it (its noise is lower, as the trace holds their
	 * peaks). Returns the range to show from now on, or null to leave it.
	 */
	update(trace: Float32Array, rows: Float32Array[] | undefined, shown: ContrastRange, now: number): ContrastRange | null {
		const elapsed = Math.min(1000, Math.max(0, now - this.at));
		this.at = now;
		const fast = now < this.fastUntil;
		const first = this.floor === undefined;
		if (!this.follow(trace, rows, now, elapsed, fast)) return null;

		const target = levelRange(this.floor ?? 0, this.peak);
		if (first || fast) return target;
		const span = shown.maxDB - shown.minDB;
		// Nothing may be cut off: make room now, not gradually.
		const maxDB = this.peak > shown.maxDB - span * 0.01 ? target.maxDB : shown.maxDB;
		const off = Math.max(Math.abs(target.minDB - shown.minDB), Math.abs(target.maxDB - maxDB));
		if (off > DEADBAND_DB) this.gliding = true;
		else if (off < 0.1) this.gliding = false;
		if (!this.gliding) return maxDB === shown.maxDB ? null : { minDB: shown.minDB, maxDB };
		const part = 1 - Math.exp(-elapsed / GLIDE_MS);
		return { minDB: shown.minDB + (target.minDB - shown.minDB) * part, maxDB: maxDB + (target.maxDB - maxDB) * part };
	}

	/** Follow the noise floor and the strongest signal. False if there is nothing to go by. */
	private follow(trace: Float32Array, rows: Float32Array[] | undefined, now: number, elapsed: number, fast: boolean) {
		// Bursts fill some lines and not others: the quietest of a few shows the noise.
		const lines = rows?.length ? [0, 1, 2, 3].map((i) => rows[Math.floor((i * (rows.length - 1)) / 3)]) : [trace];
		const floors = [...new Set(lines)].map(noiseFloor).filter((value) => value !== null);
		const peak = strongest(trace);
		if (!floors.length || !(peak > EMPTY_DB)) return false;
		const floor = Math.min(...floors);
		this.floor = this.floor === undefined || fast ? floor : this.floor + (floor - this.floor) * (1 - Math.exp(-elapsed / FLOOR_MS));
		if (fast) this.recent = [peak, peak];
		if (now - this.periodAt > PEAK_HOLD_MS) {
			this.recent = [peak, this.recent[0]];
			this.periodAt = now;
		}
		this.recent[0] = Math.max(this.recent[0], peak);
		const held = Math.max(...this.recent);
		this.peak = fast ? peak : Math.max(held, this.peak - (PEAK_FALL_DB_PER_S * elapsed) / 1000);
		return true;
	}
}
