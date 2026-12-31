import type { ContrastRange } from './contrast.types';

/** Where the noise floor and the strongest signal sit in the picture: 0 is its bottom edge, 1 its top. */
const FLOOR_AT = 0.06;
const PEAK_AT = 0.95;
/** Without a signal the picture still spans this much, so bare noise stays near the bottom. */
const MIN_SPAN_DB = 30;
/**
 * The top goes by the level that this share of the frames of the last seconds reach. Wi-Fi and ExpressLRS packets
 * differ by tens of dB from one moment to the next, but over seconds this hardly changes. A few stray frames don't
 * count: on the real stick, going by them held the top up long after a transmitter had moved away.
 */
const PEAK_WINDOW_MS = 5000;
const SIGNAL_SHARE = 0.025;
const SIGNAL_FRAMES = 3;
/** It comes down quickly while far too high and slowly near the end, so small ups and downs even out. */
const PEAK_FALL_MS = 2500;
/** The picture glides to new levels, faster when a signal that stays on air would be cut off. */
const GLIDE_MS = 600;
const RISE_MS = 150;
const STAYS_MS = 250;
const FLOOR_MS = 800;
/** How far the levels must move before the picture does. Room above the signal is less urgent than none. */
const DEADBAND_DB = 1.5;
const TOO_HIGH_DB = 4;
/** After a gain change the noise floor is new: follow at once for this long. */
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
 * whatever the transmitter power or the gain. The top rises within a few tenths of a second and comes down
 * slowly, so signals sent in bursts don't make the picture pump.
 */
export class AutoLevels {
	private floor: number | undefined;
	private peak = -Infinity;
	/** The strongest level of each frame in the window, oldest first. */
	private recent: Array<{ at: number; peak: number }> = [];
	private at = 0;
	private fastUntil = 0;
	private gliding = false;

	/** The gain changed, and with it the noise floor. The strongest signal still follows in its own time. */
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
		if (first) return target;
		const above = target.maxDB - shown.maxDB;
		const below = Math.abs(target.minDB - shown.minDB);
		if (above > DEADBAND_DB || above < -TOO_HIGH_DB || below > DEADBAND_DB) this.gliding = true;
		else if (Math.max(Math.abs(above), below) < 0.1) this.gliding = false;
		if (!this.gliding) return null;
		// Packets raise the picture gently, a transmitter that stays on air quickly.
		const latest = this.recent.filter((frame) => now - frame.at <= STAYS_MS);
		const cutOff = latest.filter((frame) => frame.peak > shown.maxDB).length * 2 > latest.length;
		const part = 1 - Math.exp(-elapsed / (cutOff || fast ? RISE_MS : GLIDE_MS));
		return { minDB: shown.minDB + (target.minDB - shown.minDB) * part, maxDB: shown.maxDB + above * part };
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
		this.recent.push({ at: now, peak });
		while (now - this.recent[0].at > PEAK_WINDOW_MS) this.recent.shift();
		const sorted = this.recent.map((frame) => frame.peak).sort((a, b) => b - a);
		const enough = Math.max(SIGNAL_FRAMES, Math.ceil(sorted.length * SIGNAL_SHARE));
		const held = sorted[Math.min(enough, sorted.length) - 1];
		this.peak = held > this.peak ? held : this.peak + (held - this.peak) * (1 - Math.exp(-elapsed / PEAK_FALL_MS));
		return true;
	}
}
