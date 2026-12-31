import type { AutoGainPreference, RxLevel, StickGains } from './types';
import { gainAdjustmentReason, gainTargets, receiverOverloaded } from './auto-gain-level';

/**
 * The Wi-Fi stick's gains are codes; what each does in dB is not documented. So auto gain climbs a ladder on
 * which every rung changes one code by one: whatever the steps are, up is always more gain. The filter stage
 * moves first; the LNA goes down for strong signals near the antenna and up only when there is little to hear.
 */
const LADDER: Array<[lna: number, filter: number]> = [
	...[0, 1, 2, 3].map((filter): [number, number] => [0, filter]),
	[0, 4],
	[1, 4],
	[1, 5],
	[1, 6],
	[2, 6],
	[3, 6],
	[3, 7],
	[3, 8],
];

/** Raise only with this much room, more than one rung can add: otherwise it would step up and down for ever. */
const RAISE_ROOM_DB = { LNA: 18, Filter: 8 };
/** A level this far over the target steps down. */
const LOWER_OVER_DB = 3;
/** With this share of samples clipped the signal is far too strong: go down several rungs at once. */
const HEAVY_CLIPPING = 0.01;

/** Position on the ladder; gains set by hand may lie between two rungs. */
export function stickGainTotal(gains: StickGains): number {
	const below = LADDER.findLastIndex(([lna, filter]) => lna <= gains.LNA && filter <= gains.Filter);
	const [lna, filter] = LADDER[below];
	return below + (lna === gains.LNA && filter === gains.Filter ? 0 : 0.5) + gains.Digital / 100;
}

/** The next gains for a level. The digital stage adds nothing to reception, so it goes back to 0. */
export function nextStickGain(gains: StickGains, level: RxLevel, preference: AutoGainPreference = 'balanced') {
	if (![level.rmsDbfs, level.peakDbfs, level.clippedFraction].every(Number.isFinite)) throw new Error('Invalid receiver level measurement');
	const overloaded = receiverOverloaded(level);
	const target = gainTargets(preference);
	const room = Math.min(target.rms - level.rmsDbfs, target.peak - level.peakDbfs);
	const at = stickGainTotal(gains);
	const rung = (index: number) => {
		const [LNA, Filter] = LADDER[Math.max(0, Math.min(LADDER.length - 1, index))];
		return { LNA, Filter, Digital: 0 };
	};
	let next = gains;
	let change = 0;
	if (overloaded || room < -LOWER_OVER_DB) {
		change = -1;
		next = gains.Digital > 0 ? { ...gains, Digital: 0 } : rung(Math.ceil(at) - (level.clippedFraction > HEAVY_CLIPPING ? 3 : 1));
	} else {
		// The first rung with no code lower than now, so that more gain is certain.
		const above = LADDER.findIndex(([lna, filter]) => lna >= gains.LNA && filter >= gains.Filter);
		const higher = rung(LADDER[above][0] === gains.LNA && LADDER[above][1] === gains.Filter ? above + 1 : above);
		if (room > (higher.LNA > gains.LNA ? RAISE_ROOM_DB.LNA : RAISE_ROOM_DB.Filter)) {
			change = 1;
			next = higher;
		}
	}
	const done = stickGainTotal(next) === at;
	return { gains: next, done, reason: gainAdjustmentReason(change, done, level) };
}
