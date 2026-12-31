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

	it('holds the default with the recorded VTX and leaves room before raising', () => {
		expect(nextStickGain(gains(1, 4), level(-12), 0.2).done).toBe(true);
		expect(nextStickGain(gains(1, 4), level(-30), 0.2).gains).toEqual(gains(1, 5));
		expect(nextStickGain(gains(1, 4, 6), level(-1), 0.2).gains).toEqual(gains(1, 4));
	});

	// The real steps in dB are unknown, so it must settle whatever they are.
	it.each([
		[4, 1],
		[8, 2.5],
		[15, 3],
		[17, 6],
	])('settles without hunting with LNA steps of %d dB and filter steps of %d dB', (lnaStep, filterStep) => {
		for (const signal of [-60, -40, -12, 5, 25]) {
			let now = gains(1, 4);
			const governor = createGainGovernor(10);
			let late = 0;
			for (let i = 0; i < 480; i++) {
				const peak = Math.min(0, signal + (now.LNA - 1) * lnaStep + (now.Filter - 4) * filterStep);
				const reading = level(peak, Math.min(-3, peak - 12), peak >= 0 ? 0.02 : 0);
				const next = nextStickGain(now, reading, 0.2);
				if (next.done) continue;
				const act = governor.decide(stickGainTotal(now), stickGainTotal(next.gains), receiverOverloaded(reading), i * 250).act;
				if (!act) continue;
				now = next.gains;
				// Up to 75 s: after an overload one more step up is held back for a minute.
				if (i > 300) late++;
			}
			expect(late).toBe(0);
		}
	});
});
