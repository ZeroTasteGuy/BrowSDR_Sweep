import type { AutoGainPreference, RxLevel, StickGains } from './types';
import { gainAdjustmentReason, gainTargets, receiverOverloaded } from './auto-gain-level';

/**
 * The Wi-Fi stick's gains are codes. Measured on 31 Dec 2026: an LNA step is 2 to 8 dB depending on the band, the
 * filter stage does nothing up to code 6 and adds 1.5 dB with 7 and with 8, a digital step is 1 dB of noise and
 * signal alike. Up to LNA 1 most of the noise comes after the LNA, so only the LNA makes weak signals clearer:
 * auto gain works with it alone and leaves the others at rest.
 */
const LNA_MAX = 3;
const LNA_STEP_DB = 7;
const FILTER_AT_REST = 4;
const FILTER_WITHOUT_EFFECT = 6;

/** Raise only with this much room, more than one LNA step adds: otherwise it would step up and down for ever. */
const RAISE_ROOM_DB = 10;
/** A level this far over the target steps down. */
const LOWER_OVER_DB = 3;
/** With this share of samples clipped the signal is far too strong: go down two steps at once. */
const HEAVY_CLIPPING = 0.01;

/** Roughly in dB, for comparing settings. */
export function stickGainTotal(gains: StickGains): number {
	return gains.LNA * LNA_STEP_DB + Math.max(0, gains.Filter - FILTER_WITHOUT_EFFECT) * 1.5 + gains.Digital;
}

/** The next gains for a level. */
export function nextStickGain(gains: StickGains, level: RxLevel, preference: AutoGainPreference = 'balanced') {
	if (![level.rmsDbfs, level.peakDbfs, level.clippedFraction].every(Number.isFinite)) throw new Error('Invalid receiver level measurement');
	const target = gainTargets(preference);
	const room = Math.min(target.rms - level.rmsDbfs, target.peak - level.peakDbfs);
	const rested = { LNA: gains.LNA, Filter: Math.min(gains.Filter, FILTER_AT_REST), Digital: 0 };
	let next = gains;
	let change = 0;
	if (receiverOverloaded(level) || room < -LOWER_OVER_DB) {
		change = -1;
		// Gain set by hand in the later stages goes first.
		const steps = level.clippedFraction > HEAVY_CLIPPING ? 2 : 1;
		next = stickGainTotal(rested) < stickGainTotal(gains) ? rested : { ...gains, LNA: Math.max(0, gains.LNA - steps) };
	} else if (room > RAISE_ROOM_DB) {
		change = 1;
		next = { ...gains, LNA: Math.min(LNA_MAX, gains.LNA + 1) };
	}
	const done = stickGainTotal(next) === stickGainTotal(gains);
	return { gains: next, done, reason: gainAdjustmentReason(change, done, level) };
}
