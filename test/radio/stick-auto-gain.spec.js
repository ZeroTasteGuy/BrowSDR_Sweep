import { describe, expect, it } from 'vitest';
import { StickAutoGain, stickGainTotal } from '@/radio/stick-auto-gain';
import { createGainGovernor } from '@/radio/auto-gain-governor';

const gains = (LNA, Filter, Digital = 0) => ({ LNA, Filter, Digital });
const level = (peakDbfs, rmsDbfs = peakDbfs - 12, clippedFraction = 0) => ({ peakDbfs, rmsDbfs, clippedFraction, samples: 1000 });

/** What a steady level leads to: twelve seconds of the same reading. */
function nextStickGain(now, reading, preference) {
	const auto = new StickAutoGain();
	let next;
	for (let t = 0; t <= 12_000; t += 250) next = auto.next(now, { ...reading, timestamp: t }, preference);
	return next;
}

/** Run the loop as the page does, a reading every 250 ms. `peakAt(t)` is the strongest sample at LNA 1, unclipped. */
function simulate(peakAt, seconds, lna, gain = gains(1, 4)) {
	const auto = new StickAutoGain();
	const governor = createGainGovernor(1);
	const changes = [];
	for (let t = 0; t < seconds * 1000; t += 250) {
		const wanted = peakAt(t) + lna[gain.LNA] - lna[1];
		const peak = Math.min(0, wanted);
		const reading = { ...level(peak, Math.min(-3, wanted - 14), wanted >= 0 ? 0.002 * (1 + wanted) : 0), timestamp: t };
		const next = auto.next(gain, reading, 0.2);
		if (next.done) governor.settled();
		else if (governor.decide(stickGainTotal(gain), stickGainTotal(next.gains), next.overloaded, t).act) {
			gain = next.gains;
			auto.reset();
			changes.push({ t, LNA: gain.LNA });
		}
	}
	return { gain, changes };
}
const LNA_2G4 = [0, 6, 12, 20];
let seed = 7;
const random = () => ((seed = (seed * 48271) % 2147483647), seed / 2147483647);

describe('auto gain on the Wi-Fi stick', () => {
	it('never lowers a code to get more gain, or raises one to get less', () => {
		for (let lna = 0; lna <= 3; lna++)
			for (let filter = 0; filter <= 8; filter++) {
				const now = gains(lna, filter);
				const up = nextStickGain(now, level(-60), 0.2).gains;
				const down = nextStickGain(now, level(0, -10, 0.001), 0.2).gains;
				expect(up.LNA >= lna && up.Filter >= filter).toBe(true);
				expect(down.LNA <= lna && down.Filter <= filter).toBe(true);
			}
	});

	it('uses the LNA only, and takes back gain set by hand in the later stages first', () => {
		expect(nextStickGain(gains(1, 4), level(-51, -63), 0.2).gains).toEqual(gains(2, 4));
		expect(nextStickGain(gains(2, 4), level(-12), 0.2).done).toBe(true);
		expect(nextStickGain(gains(1, 8, 6), level(-1), 0.2).gains).toEqual(gains(1, 4));
		expect(nextStickGain(gains(1, 4), level(-1), 0.2).gains).toEqual(gains(0, 4));
		expect(nextStickGain(gains(0, 4), level(-1), 0.2).done).toBe(true);
	});

	it('takes two steps at full scale, although the stick never reports a clipped sample', () => {
		expect(nextStickGain(gains(3, 4), level(0, -8, 0), 0.2).gains).toEqual(gains(1, 4));
		expect(nextStickGain(gains(3, 4), level(-2, -10, 0), 0.2).gains).toEqual(gains(2, 4));
	});

	// Measured: 6, 6 and 8 dB at 2.4 GHz, about 7, 5 and 2 dB at 5.5 GHz.
	it.each([
		['2.4 GHz', [0, 6, 12, 20]],
		['5.5 GHz', [0, 7, 12, 14]],
	])('settles without hunting at %s, whatever the signal', (_band, lna) => {
		for (let signal = -60; signal <= 30; signal += 3) {
			const { changes } = simulate(() => signal, 180, lna);
			expect(changes.length).toBeLessThanOrEqual(5);
			// After an overload one more step up is held back for a minute.
			expect(changes.filter(({ t }) => t > 90_000)).toEqual([]);
		}
	});

	it('leaves the gain alone when Wi-Fi and ExpressLRS packets jump by 40 dB', () => {
		// Each quarter second the strongest packet differs; every tenth clips.
		const { gain, changes } = simulate(() => (random() < 0.1 ? 4 : -45 + 35 * random()), 300, LNA_2G4);
		expect(changes).toEqual([]);
		expect(gain).toEqual(gains(1, 4));
	});

	it('goes up after ten calm seconds only, and does not go back for a passing packet', () => {
		const { changes } = simulate((t) => (t === 40_000 ? 10 : -50), 60, LNA_2G4);
		expect(changes.map(({ LNA }) => LNA)).toEqual([2, 3]);
		expect(changes[0].t).toBeGreaterThanOrEqual(9000);
		expect(changes[1].t - changes[0].t).toBeGreaterThanOrEqual(9000);
	});

	it('still reacts within two seconds to a transmitter that stays too strong', () => {
		const { gain, changes } = simulate((t) => (t < 30_000 ? -20 : 12), 60, LNA_2G4);
		expect(changes[0].t).toBeLessThanOrEqual(32_000);
		expect(gain.LNA).toBe(0);
	});
});
