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

	it('brings peak and noise floor back to the same place when the VTX gets 25 dB weaker or 10 dB stronger', () => {
		const state = start();
		run(state, () => ({ trace: line(vtx) }), 100);
		for (const change of [0, -10, -25, 10, 0]) {
			const result = run(state, () => ({ trace: line(vtx, change) }), 18_000);
			// Of about 1,100 frames: the top gets there in about half a second.
			expect(result.cut).toBeLessThan(35);
			expect(result.moved).toBeLessThan(4);
			if (change > -20) expect(result.peak).toBeGreaterThan(0.86);
			expect(result.floor).toBeGreaterThan(0.02);
			expect(result.floor).toBeLessThan(0.12);
		}
	});

	it('follows a gain change of the receiver', () => {
		const state = start();
		const before = run(state, () => ({ trace: line(vtx) }), 4000);
		state.levels.gainChanged(state.now);
		const after = run(state, () => ({ trace: line(vtx, 0, -12) }), 16_000);
		expect(Math.abs(after.peak - before.peak)).toBeLessThan(0.1);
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

it('leaves bare noise near the bottom instead of stretching it over the picture', () => {
	const state = start();
	const vtx = spectra.run1;
	const result = run(state, () => ({ trace: line({ off: vtx.off, on: vtx.off }) }), 15_000);
	expect(result.floor).toBeGreaterThan(0.03);
	expect(result.floor).toBeLessThan(0.1);
	expect(result.peak).toBeLessThan(0.3);
	expect(state.shown.maxDB - state.shown.minDB).toBeGreaterThanOrEqual(29);
});

it('ignores a lone spike, but not a signal that lasts', () => {
	const state = start();
	const noise = () => line({ off: spectra.run1.off, on: spectra.run1.off });
	run(state, () => ({ trace: noise() }), 6000);
	const { maxDB } = state.shown;
	run(state, (t) => ({ trace: noise().fill(t === 2000 ? -10 : -64, 100, 101) }), 6000);
	expect(Math.abs(state.shown.maxDB - maxDB)).toBeLessThan(2);
	run(state, () => ({ trace: noise().fill(-10, 100, 101) }), 1500);
	expect(state.shown.maxDB).toBeGreaterThan(-10);
});

it('stays put while Wi-Fi and ExpressLRS packets jump by 40 dB', () => {
	const state = start();
	const frame = () => {
		const trace = Float32Array.from({ length: 2048 }, () => -112 + 3 * random());
		if (random() < 0.3) {
			const strength = -100 + 45 * random();
			const at = Math.floor(random() * 3) * 600;
			for (let i = at; i < at + 500; i++) trace[i] = strength + 3 * random();
		}
		trace[Math.floor(random() * 2000)] = -85 + 25 * random();
		return { trace };
	};
	run(state, frame, 10_000);
	const before = state.shown;
	const tops = [];
	for (let i = 0; i < 60; i++) {
		expect(run(state, frame, 1000).moved).toBeLessThan(1);
		tops.push(state.shown.maxDB);
		expect(Math.abs(state.shown.minDB - before.minDB)).toBeLessThan(2);
	}
	expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(4);
});

it('comes down within seconds after a strong signal leaves, although stray strong packets go on', () => {
	const state = start();
	const frame = (signal) => () => {
		const trace = Float32Array.from({ length: 2048 }, () => -112 + 3 * random());
		trace.fill(signal, 1200, 1300);
		// As seen on the real stick: every second or so a frame with a packet as strong as the transmitter was.
		if (random() < 0.015) trace.fill(-52, 0, 400);
		return { trace };
	};
	run(state, frame(-52), 10_000);
	const before = state.shown.maxDB;
	const { moved } = run(state, frame(-77), 11_000);
	expect(before - state.shown.maxDB).toBeGreaterThan(20);
	expect(moved).toBeLessThan(1);
	expect(state.shown.maxDB).toBeGreaterThan(-77);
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
