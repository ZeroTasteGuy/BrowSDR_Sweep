import type { AutoGainPreference, RxLevel, StickGains } from './types';
import { gainTargets, receiverOverloaded } from './auto-gain-level';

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
/** At full scale the signal is far too strong: go down two steps at once. The stick stops just short of the highest
 * sample value, so the count of clipped samples stays 0 even then. */
const FULL_SCALE_DBFS = -0.5;

/** Roughly in dB, for comparing settings. */
export function stickGainTotal(gains: StickGains): number {
	return gains.LNA * LNA_STEP_DB + Math.max(0, gains.Filter - FILTER_WITHOUT_EFFECT) * 1.5 + gains.Digital;
}

const windowMs = { raise: 10_000, lower: 5_000, overload: 2_000 };
/** This share of the readings must ask for less gain: packets that come and go don't, a transmitter that stays does. */
const LOWER_SHARE = 0.8;
const OVERLOAD_SHARE = 0.5;
const FEWEST_READINGS = 4;

/**
 * Decides on the stick's gain from the last seconds instead of the last reading. At 2.4 GHz Wi-Fi and ExpressLRS
 * packets jump by tens of dB from one reading to the next; following them would move the gain all the time, and
 * each change interrupts the sweep. A packet that clips now and then is accepted for that.
 */
export class StickAutoGain {
	private readings: RxLevel[] = [];

	/** Readings from before a gain change or a retune don't count any more. */
	reset() {
		this.readings = [];
	}

	next(gains: StickGains, level: RxLevel, preference: AutoGainPreference = 'balanced') {
		if (![level.rmsDbfs, level.peakDbfs, level.clippedFraction].every(Number.isFinite))
			throw new Error('Invalid receiver level measurement');
		const now = level.timestamp;
		if (this.readings.at(-1)?.timestamp !== now) this.readings.push(level);
		this.readings = this.readings.filter((reading) => now - reading.timestamp <= windowMs.raise);

		const target = gainTargets(preference);
		const room = (reading: RxLevel) => Math.min(target.rms - reading.rmsDbfs, target.peak - reading.peakDbfs);
		const recent = (ms: number) => this.readings.filter((reading) => now - reading.timestamp <= ms);
		const covered = (ms: number) => now - this.readings[0].timestamp >= ms * 0.9;
		const share = (readings: RxLevel[], test: (reading: RxLevel) => boolean) => readings.filter(test).length / readings.length;

		const latest = recent(windowMs.overload);
		const overloaded = latest.length >= FEWEST_READINGS && share(latest, receiverOverloaded) >= OVERLOAD_SHARE;
		const tooStrong = covered(windowMs.lower) && share(recent(windowMs.lower), (reading) => room(reading) < -LOWER_OVER_DB) >= LOWER_SHARE;
		let next = gains;
		let change = 0;
		if (overloaded || tooStrong) {
			change = -1;
			// Gain set by hand in the later stages goes first.
			const rested = { LNA: gains.LNA, Filter: Math.min(gains.Filter, FILTER_AT_REST), Digital: 0 };
			const heavy = overloaded && share(latest, (reading) => reading.peakDbfs >= FULL_SCALE_DBFS) >= OVERLOAD_SHARE;
			next = stickGainTotal(rested) < stickGainTotal(gains) ? rested : { ...gains, LNA: Math.max(0, gains.LNA - (heavy ? 2 : 1)) };
		} else if (covered(windowMs.raise) && this.readings.every((reading) => room(reading) > RAISE_ROOM_DB)) {
			// Even the strongest packet of the whole time leaves room.
			change = 1;
			next = { ...gains, LNA: Math.min(LNA_MAX, gains.LNA + 1) };
		}
		const done = stickGainTotal(next) === stickGainTotal(gains);
		return { gains: next, done, overloaded, reason: change ? stepReason(change, done, overloaded) : 'Levels settled' };
	}
}

function stepReason(change: number, done: boolean, overloaded: boolean) {
	if (done) return 'Gain limit reached';
	return change > 0 ? 'Increasing gain' : overloaded ? 'Reducing gain: ADC overload' : 'Reducing gain for headroom';
}
