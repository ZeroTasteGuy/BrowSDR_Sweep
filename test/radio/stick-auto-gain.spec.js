import { describe, expect, it } from 'vitest';
import { nextStickGain, stickGainTotal } from '@/radio/stick-auto-gain';
import { createGainGovernor } from '@/radio/auto-gain-governor';
import { receiverOverloaded } from '@/radio/auto-gain-level';

const gains = (LNA, Filter, Digital = 0) => ({ LNA, Filter, Digital });
const level = (peakDbfs, rmsDbfs = peakDbfs - 12, clippedFraction = 0) => ({ peakDbfs, rmsDbfs, clippedFraction, samples: 1000 });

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

	// Measured: 6, 6 and 8 dB at 2.4 GHz, about 7, 5 and 2 dB at 5.5 GHz.
	it.each([
		['2.4 GHz', [0, 6, 12, 20]],
		['5.5 GHz', [0, 7, 12, 14]],
	])('settles without hunting at %s, whatever the signal', (_band, lna) => {
		for (let signal = -60; signal <= 30; signal += 3) {
			let now = gains(1, 4);
			const governor = createGainGovernor(10);
			let late = 0;
			for (let i = 0; i < 480; i++) {
				const peak = Math.min(0, signal + lna[now.LNA] - lna[1]);
				const reading = level(peak, Math.min(-3, peak - 12), peak >= 0 ? 0.02 : 0);
				const next = nextStickGain(now, reading, 0.2);
				if (next.done) continue;
				if (!governor.decide(stickGainTotal(now), stickGainTotal(next.gains), receiverOverloaded(reading), i * 250).act) continue;
				now = next.gains;
				// Up to 75 s: after an overload one more step up is held back for a minute.
				if (i > 300) late++;
			}
			expect(late).toBe(0);
		}
	});
});
