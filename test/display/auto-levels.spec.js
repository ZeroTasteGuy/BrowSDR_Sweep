import { describe, expect, it } from 'vitest';
import { AutoLevels, noiseFloor } from '@/display/auto-levels';
import spectra from '../fixtures/vtx-spectra.json';

let seed = 1;
const random = () => ((seed = (seed * 48271) % 2147483647), seed / 2147483647);
const db = (power) => 10 * Math.log10(power);
const power = (level) => 10 ** (level / 10);

/** One line as the stick would send it: the recorded VTX, `change` dB stronger, over the recorded noise. */
function line({ off, on }, change = 0, gain = 0, from = 0, to = off.length) {
	const out = new Float32Array(to - from);
	for (let i = from; i < to; i++) {
		const signal = Math.max(0, power(on[i]) - power(off[i]));
		// Like an average of about eight FFTs: 1.5 dB of grain.
		const grain = (random() + random() + random() - 1.5) * 3;
		out[i - from] = db(power(off[i]) + signal * power(change)) + grain + gain;
	}
	return out;
}

/** Feed `ms` of frames; returns where floor and peak ended up in the picture, and how often a peak was cut off. */
function run(state, frame, ms) {
	let cut = 0;
	let moved = 0;
	for (let t = 0; t < ms; t += 16) {
		state.now += 16;
		const { trace, rows } = frame(t);
		const range = state.levels.update(trace, rows, state.shown, state.now);
		if (range) {
			moved = Math.max(moved, Math.abs(range.maxDB - state.shown.maxDB));
			state.shown = range;
		}
		if (Math.max(...trace) > state.shown.maxDB) cut++;
		state.trace = trace;
	}
	const place = (level) => (level - state.shown.minDB) / (state.shown.maxDB - state.shown.minDB);
	return { cut, moved, peak: place(Math.max(...state.trace)), floor: place(noiseFloor(state.trace)) };
}
const start = () => ({ levels: new AutoLevels(), shown: { minDB: -90, maxDB: -74 }, now: 1000 });

describe.each(['run1', 'run2'])('auto levels on the recorded VTX, %s', (name) => {
	const vtx = spectra[name];

	it('keeps peak and noise floor in the same place while the VTX gets 25 dB weaker or 10 dB stronger', () => {
		const state = start();
		for (const change of [0, -10, -25, 10, 0]) {
			const result = run(state, () => ({ trace: line(vtx, change) }), 6000);
			expect(result.cut).toBe(0);
			if (change > -20) expect(result.peak).toBeGreaterThan(0.86);
			expect(result.floor).toBeGreaterThan(0.02);
			expect(result.floor).toBeLessThan(0.12);
		}
	});

	it('follows a gain change of the receiver at once', () => {
		const state = start();
		const before = run(state, () => ({ trace: line(vtx) }), 4000);
		state.levels.gainChanged(state.now);
		const after = run(state, () => ({ trace: line(vtx, 0, -12) }), 700);
		expect(after.peak).toBeCloseTo(before.peak, 1);
		expect(after.floor).toBeCloseTo(before.floor, 1);
	});

	it('does not pump on a signal sent in bursts, nor stretch bare noise', () => {
		const state = start();
		run(state, (t) => ({ trace: line(vtx, t % 500 < 30 ? 0 : -60) }), 3000);
		expect(run(state, (t) => ({ trace: line(vtx, t % 500 < 30 ? 0 : -60) }), 5000)).toMatchObject({ cut: 0 });
		const { minDB, maxDB } = state.shown;
		run(state, (t) => ({ trace: line(vtx, t % 500 < 30 ? 0 : -60) }), 1000);
		expect(Math.abs(state.shown.minDB - minDB)).toBeLessThan(1.5);
		expect(Math.abs(state.shown.maxDB - maxDB)).toBeLessThan(1.5);
	});
});

it('goes by the quietest lines when the signal fills the view in bursts', () => {
	const rows = [true, false, true, true, false, true].map((on) => new Float32Array(4096).fill(on ? -75 : -112));
	const trace = new Float32Array(4096).fill(-75);
	const state = start();
	const range = state.levels.update(trace, rows, state.shown, 1000);
	expect(range.minDB).toBeLessThan(-112);
	expect(range.maxDB).toBeGreaterThan(-75);
});

it('ignores bins without a value and frames without any', () => {
	expect(noiseFloor(new Float32Array(1024).fill(-200))).toBeNull();
	expect(new AutoLevels().update(new Float32Array([NaN, -200, -Infinity]), undefined, { minDB: -90, maxDB: -74 }, 0)).toBeNull();
	const half = new Float32Array(1024).fill(-200).fill(-110, 512);
	expect(noiseFloor(half)).toBeCloseTo(-110);
});
