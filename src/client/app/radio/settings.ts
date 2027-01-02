import type { AppInstance } from '@/app/core/receiver.types';
import { makeDefaultVfo, quietVfos } from '@/app/core/constants';
import { normalizeSpectrumFps } from '@/display/spectrum-rate';
import { DEFAULT_FFT_SIZE, normalizedSpectrumRange, SPECTRUM_RANGE_VERSION } from '@/display/spectrum-range';
import { isRecord, restoreFields, primitiveMap } from '@/platform/data';
import { COLOURS_VERSION, DEFAULT_COLOURS, TRACE_STYLES } from '@/app/display/spectrum-trace';
import { waterfallPalette } from '@/display/palettes';
import { validContrastRange } from '@/display/contrast';
import { normalizedSweepRange } from './sweep';
import { FPV_BANDS, PEAK_FADE_OPTIONS } from '@/display/fpv';

export const settingsMethods = {
	saveSetting(this: AppInstance) {
		const obj = {
			spectrumRangeVersion: SPECTRUM_RANGE_VERSION,
			coloursVersion: COLOURS_VERSION,
			radio: this.radio,
			display: this.display,
			gains: Object.fromEntries(Object.entries(this.gains || {}).filter(([name]) => name !== 'Receive Mode')),
			gainDeviceType: this.gainDeviceType,
			locks: this.locks,
			vfos: this.vfos,
			view: this.view,
			collapsedPanels: this.collapsedPanels,
			recentRemoteIds: this.recentRemoteIds,
			// Sweep mode itself is not restored: it only applies once a HackRF is connected.
			sweep: savedSweepSettings(this.sweep),
			autoGain: this.autoGain && { enabled: this.autoGain.enabled, target: this.autoGain.target, allowAmp: this.autoGain.allowAmp },
			gainsByBand: this.gainsByBand,
			stickRate: this.stickRate,
		};
		const json = JSON.stringify(obj);
		localStorage.setItem(this.settingsKey || 'SDRSetting', json);
		// Startup displays the first local receiver before hardware is connected.
		// Keep that copy current without allowing other SDRs or remote sessions
		// to replace the configuration shown on the next page load.
		const first = this.workspace?.receivers[0];
		if (first && this.workspace?.mode !== 'client' && first.id === this.receiverId && !first.remote) {
			localStorage.setItem('SDRSetting', json);
		}
	},
	loadSetting(this: AppInstance, useLegacy = false) {
		try {
			const json = localStorage.getItem(this.settingsKey || 'SDRSetting') || (useLegacy ? localStorage.getItem('SDRSetting') : null);
			if (json) {
				const setting: unknown = JSON.parse(json);
				if (!isRecord(setting)) return;
				if (setting.radio) {
					restoreFields(this.radio, setting.radio);
					// Migrate: enforce minimum fftSize (old saves may have used 2048)
					if (!this.radio.fftSize || this.radio.fftSize < 8192) {
						this.radio.fftSize = DEFAULT_FFT_SIZE;
					}
				}
				restoreDisplaySettings.call(this, setting);
				if (typeof setting.gainDeviceType === 'string') this.gainDeviceType = setting.gainDeviceType;
				if (primitiveMap<number>(setting.gains, 'number')) {
					Object.assign(this.gains, setting.gains);
					// Diagnostic reception is temporary and must never survive a reload.
					delete this.gains['Receive Mode'];
				}
				if (primitiveMap<boolean>(setting.locks, 'boolean')) Object.assign(this.locks, setting.locks);
				// Handle new format (vfos array) or legacy format (audio/audio2)
				restoreVfoSettings.call(this, setting);
				if (typeof setting.activeVfoIndex === 'number') this.activeVfoIndex = setting.activeVfoIndex;
				else if (typeof setting.activeVfo === 'number') this.activeVfoIndex = setting.activeVfo - 1;
				if (!this.showVfos) {
					// Saved VFOs may have audio or decoders on; nothing in the UI could turn them off.
					this.vfos = quietVfos(this.vfos);
					this.activeVfoIndex = 0;
				}
				if (setting.view) restoreFields(this.view, setting.view);
				restoreSweepSettings.call(this, setting.sweep);
				restoreAutoGainSettings.call(this, setting);
				restoreStickRate.call(this, setting.stickRate);
				if (primitiveMap<boolean>(setting.collapsedPanels, 'boolean')) Object.assign(this.collapsedPanels, setting.collapsedPanels);
				if (Array.isArray(setting.recentRemoteIds))
					this.recentRemoteIds = setting.recentRemoteIds.filter((id: unknown): id is string => typeof id === 'string');
			}
		} catch (_e) {
			/* Best-effort cleanup or optional capability; retain the current state if unavailable. */
		}
	},
	requestOrApplyChange(this: AppInstance, target: string, property: string, value: number) {
		if (this.remoteMode === 'client') {
			this._webrtc?.sendCommand({ type: 'requestChange', target, property, value });
		} else {
			if (
				target === 'radio' &&
				(property === 'centerFreq' || property === 'frequencyShift' || property === 'sampleRate' || property === 'fftSize')
			) {
				this.radio[property] = value;
			} else if (target === 'gains') {
				this.gains[property] = value;
			}
		}
	},
};

function restoreDisplaySettings(this: AppInstance, setting: Record<string, unknown>) {
	if (setting.display) restoreFields(this.display, setting.display);
	if (setting.spectrumRangeVersion !== SPECTRUM_RANGE_VERSION && isRecord(setting.display)) {
		// Legacy bounds used FFT power that was N times too high. Move only
		// saved bounds, retaining any defaults for missing/invalid fields.
		const fftSize = this.radio?.fftSize || DEFAULT_FFT_SIZE;
		const range = normalizedSpectrumRange(fftSize, this.display.minDB, this.display.maxDB);
		for (const key of ['minDB', 'maxDB'] as const) {
			if (typeof setting.display[key] === 'number' && Number.isFinite(setting.display[key])) this.display[key] = range[key];
		}
	}
	this.display.spectrumFps = normalizeSpectrumFps(this.display.spectrumFps);
	if (!['time', 'both', 'frequency'].includes(this.display.smoothingAxes)) this.display.smoothingAxes = 'time';
	if (setting.coloursVersion !== COLOURS_VERSION) Object.assign(this.display, DEFAULT_COLOURS);
	if (!TRACE_STYLES.some((style) => style.value === this.display.traceStyle)) this.display.traceStyle = TRACE_STYLES[0].value;
	this.display.waterfallPalette = waterfallPalette(this.display.waterfallPalette).id;
	Object.assign(this.display, validContrastRange(this.display.minDB, this.display.maxDB));
}

function restoreVfoSettings(this: AppInstance, setting: Record<string, unknown>) {
	if (setting.vfos && Array.isArray(setting.vfos)) {
		this.vfos = setting.vfos.map((v: unknown) => {
			const result = makeDefaultVfo();
			restoreFields(result, v);
			return result;
		});
	} else {
		if (isRecord(setting.audio)) {
			restoreFields(this.vfos[0], setting.audio);
			Object.assign(this.vfos[0], {
				enabled: false,
				displayFreq: this.formatFreq(this.vfos[0].freq),
				focused: false,
			});
		}
		if (isRecord(setting.audio2)) {
			const vfo2 = {
				...makeDefaultVfo(),
				enabled: false,
				displayFreq: this.formatFreq(typeof setting.audio2.freq === 'number' ? setting.audio2.freq : 100),
				focused: false,
			};
			restoreFields(vfo2, setting.audio2);
			vfo2.enabled = false;
			vfo2.focused = false;
			this.vfos.push(vfo2);
		}
	}
}

/** Bumped when the default range or channel set changes, so older saved choices give way to the new defaults once. */
const SWEEP_DEFAULTS_VERSION = 2;

function savedSweepSettings(sweep: AppInstance['sweep'] | undefined) {
	return (
		sweep && {
			defaultsVersion: SWEEP_DEFAULTS_VERSION,
			startMHz: sweep.startMHz,
			stopMHz: sweep.stopMHz,
			binWidthKHz: sweep.binWidthKHz,
			peakHold: sweep.peakHold,
			peakFadeDbPerSecond: sweep.peakFadeDbPerSecond,
			peakMarkers: sweep.peakMarkers,
			channelBand: sweep.channelBand,
			waterfallSpeed: sweep.waterfallSpeed,
			liveChannelMHz: sweep.liveChannelMHz,
		}
	);
}

function restoreSweepSettings(this: AppInstance, saved: unknown) {
	const fields = savedSweepSettings(this.sweep);
	if (!fields) return;
	const defaults = { startMHz: fields.startMHz, stopMHz: fields.stopMHz, channelBand: fields.channelBand };
	fields.defaultsVersion = 0;
	restoreFields(fields, saved);
	if (fields.defaultsVersion !== SWEEP_DEFAULTS_VERSION) Object.assign(fields, defaults);
	if (fields.channelBand && !FPV_BANDS.some((band) => band.id === fields.channelBand)) fields.channelBand = this.sweep.channelBand;
	if (!PEAK_FADE_OPTIONS.some((option) => option.value === fields.peakFadeDbPerSecond))
		fields.peakFadeDbPerSecond = this.sweep.peakFadeDbPerSecond;
	if (fields.waterfallSpeed !== 'slow') fields.waterfallSpeed = 'every';
	const { defaultsVersion: _version, ...restored } = fields;
	Object.assign(this.sweep, restored, normalizedSweepRange(restored, undefined));
}

function restoreStickRate(this: AppInstance, saved: unknown) {
	if (typeof saved === 'number') this.stickRate = saved;
}

function restoreAutoGainSettings(this: AppInstance, setting: Record<string, unknown>) {
	const saved = setting.autoGain;
	if (isRecord(saved)) {
		if (typeof saved.enabled === 'boolean') this.autoGain.enabled = saved.enabled;
		if (typeof saved.allowAmp === 'boolean') this.autoGain.allowAmp = saved.allowAmp;
		if (typeof saved.target === 'number' && saved.target >= -50 && saved.target <= 150) this.autoGain.target = saved.target;
	}
	if (isRecord(setting.gainsByBand)) {
		for (const [key, gains] of Object.entries(setting.gainsByBand)) {
			if (primitiveMap<number>(gains, 'number')) this.gainsByBand[key] = { ...gains };
		}
	}
}
