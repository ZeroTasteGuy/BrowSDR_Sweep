import * as Comlink from 'comlink';
import type { AppInstance } from '@/app/core/receiver.types';
import { SWEEP_BIN_WIDTHS_HZ } from '@/devices/hackrf/sweep';
import { birriaCanTune, birriaLiveRange, birriaRangeNote, planDeviceSweep } from '@/devices/birria/sweep';
import { errorMessage } from '@/platform/errors';
import type { SweepPreset } from '@/display/types';
import { resetSweepTraces } from '@/app/display/sweep-overlay';
import { theme } from '@/app/core/theme';
import { LIGHT_PLOTS, plotLook } from '@/app/display/plot-look';
import { TRACE_STYLES } from '@/app/display/spectrum-trace';
import { WATERFALL_PALETTES } from '@/display/palettes';
import { CHANNEL_SPAN_MHZ, channelLabel, channelPresets, FPV_BANDS, PEAK_FADE_OPTIONS, STICK_PRESETS, SWEEP_PRESETS } from '@/display/fpv';

export const sweepMethods = {
	waterfallPalettes() {
		return WATERFALL_PALETTES;
	},
	traceStyles() {
		return TRACE_STYLES;
	},
	/** The choices for the plot in light mode; none in dark mode. */
	lightPlots() {
		return theme.value === 'light' ? LIGHT_PLOTS : [];
	},
	plotLook(this: AppInstance) {
		return plotLook(this.display);
	},
	peakFadeOptions() {
		return PEAK_FADE_OPTIONS;
	},
	sweepPresets(this: AppInstance) {
		if (this.deviceCapabilities?.deviceType !== 'birria') return SWEEP_PRESETS;
		return [...SWEEP_PRESETS.filter((preset) => birriaCanTune(preset.startMHz, preset.stopMHz)), ...STICK_PRESETS];
	},
	/** The presets by band, so all ranges of one band stand together in the menu. */
	sweepPresetGroups(this: AppInstance) {
		const presets = this.sweepPresets();
		return [
			{ label: '5 GHz', presets: presets.filter((preset) => preset.startMHz >= 4000) },
			{ label: '2.4 GHz', presets: presets.filter((preset) => preset.startMHz >= 2000 && preset.startMHz < 4000) },
			{ label: 'Below 1 GHz', presets: presets.filter((preset) => preset.startMHz < 2000) },
		].filter((group) => group.presets.length);
	},
	fpvBands() {
		return FPV_BANDS;
	},
	/** The set picked under Channels. */
	channelSet(this: AppInstance) {
		return FPV_BANDS.find((band) => band.id === this.sweep.channelBand);
	},
	/** One preset per channel of the set picked under Channels. */
	channelPresets(this: AppInstance) {
		const band = this.channelSet();
		return band ? channelPresets(band) : [];
	},
	/** The preset matching the current range, or '' when the range was entered by hand. */
	sweepPresetId(this: AppInstance) {
		const { startMHz, stopMHz } = this.sweep;
		return (
			[...ALL_PRESETS, ...this.channelPresets()].find((preset) => preset.startMHz === startMHz && preset.stopMHz === stopMHz)?.id ?? ''
		);
	},
	applySweepPreset(this: AppInstance, id: string) {
		const preset = [...ALL_PRESETS, ...this.channelPresets()].find((candidate) => candidate.id === id);
		if (preset) Object.assign(this.sweep, { startMHz: preset.startMHz, stopMHz: preset.stopMHz });
	},
	/** The channel picked in normal mode, or ''. Without a pick on the Wi-Fi stick, the menu stays on the free centre. */
	liveChannelId(this: AppInstance) {
		const { centerFreq } = this.radio;
		if (this.fastLiveView() && this.sweep.liveChannelMHz !== centerFreq) return '';
		return this.channelPresets().find((preset) => preset.id === `channel-${centerFreq}`)?.id ?? '';
	},
	/** The channel shown on its own, in sweep or normal mode, or ''. */
	channelId(this: AppInstance) {
		const id = this.sweep.enabled ? this.sweepPresetId() : this.liveChannelId();
		return id.startsWith('channel-') ? id : '';
	},
	applyChannel(this: AppInstance, id: string) {
		if (this.sweep.enabled) this.applySweepPreset(id);
		else this.applyLiveChannel(id);
	},
	/** The Preset menu has one entry for all channels, 'channel'; which one is picked in a menu of its own. */
	presetMenuId(this: AppInstance) {
		if (this.channelId()) return 'channel';
		return this.sweep.enabled ? this.sweepPresetId() : '';
	},
	applyPresetMenu(this: AppInstance, id: string) {
		if (id !== 'channel') {
			this.applyChannel(id);
			// A band is wider than normal mode shows.
			if (id && !this.sweep.enabled) {
				this.applySweepPreset(id);
				this.sweep.enabled = true;
			}
			return;
		}
		const { startMHz, stopMHz } = this.sweep;
		const centre = this.sweep.enabled ? (startMHz + stopMHz) / 2 : this.radio.centerFreq;
		const distance = (preset: SweepPreset) => Math.abs((preset.startMHz + preset.stopMHz) / 2 - centre);
		const [nearest] = this.channelPresets().sort((a, b) => distance(a) - distance(b));
		if (nearest) this.applyChannel(nearest.id);
	},
	/** Tune normal mode to one channel; '' goes back to a free centre. */
	applyLiveChannel(this: AppInstance, id: string) {
		const preset = this.channelPresets().find((candidate) => candidate.id === id);
		const channel = preset ? preset.startMHz + CHANNEL_SPAN_MHZ / 2 : 0;
		this.sweep.liveChannelMHz = channel;
		this.saveSetting();
		// The centre's watcher tunes to it.
		if (channel) this.radio.centerFreq = channel;
	},
	/** Start peak hold and the averaged peaks over, e.g. after moving a transmitter. */
	clearSweepPeaks(this: AppInstance) {
		resetSweepTraces(this);
	},
	/** Zoom the display in on the part of the spectrum dragged across, without changing what is swept. */
	zoomToSweepRange(this: AppInstance, fromMHz: number, toMHz: number) {
		const plan = this.sweep.plan;
		if (!plan) return;
		const spanMHz = plan.stopMHz - plan.startMHz;
		const from = (Math.min(fromMHz, toMHz) - plan.startMHz) / spanMHz;
		const to = (Math.max(fromMHz, toMHz) - plan.startMHz) / spanMHz;
		const zoomScale = Math.min(MAX_ZOOM, 1 / Math.max(to - from, 1e-9));
		const zoomOffset = Math.max(0, Math.min(1 - 1 / zoomScale, (from + to) / 2 - 0.5 / zoomScale));
		const history = this.sweep.zoomHistory;
		history.push({ zoomScale: this.view.zoomScale, zoomOffset: this.view.zoomOffset });
		if (history.length > ZOOM_HISTORY_LIMIT) history.shift();
		Object.assign(this.view, { zoomScale, zoomOffset });
		this.applyZoomToEngine();
	},
	previousSweepZoom(this: AppInstance) {
		const previous = this.sweep.zoomHistory.pop();
		if (!previous) return;
		Object.assign(this.view, previous);
		this.applyZoomToEngine();
	},
	/** "R5" when a peak sits within 3 MHz of a channel of the selected band. */
	peakChannel(this: AppInstance, freqMHz: number) {
		const band = this.channelSet();
		const index = band?.channels.findIndex((channel) => Math.abs(channel - freqMHz) <= 3) ?? -1;
		return band && index >= 0 ? channelLabel(band, index) : '';
	},
	/** Zoom out to everything received. "Previous zoom" goes back. */
	showWholeRange(this: AppInstance) {
		const { zoomScale, zoomOffset } = this.view;
		this.sweep.zoomHistory.push({ zoomScale, zoomOffset });
		if (this.sweep.zoomHistory.length > ZOOM_HISTORY_LIMIT) this.sweep.zoomHistory.shift();
		Object.assign(this.view, { zoomScale: 1, zoomOffset: 0 });
		this.applyZoomToEngine();
	},
	/** One line under the mode buttons: what this mode shows and what it is good for. */
	viewHint(this: AppInstance) {
		if (this.sweep.enabled) return 'Scans the whole range over and over. Best for seeing all pilots at once.';
		if (this.deviceCapabilities?.deviceType === 'birria' && !this.fastLiveView()) return `Slower picture, because ${slowReason(this)}.`;
		return `Stays on ${this.radio.sampleRate / 1e6} MHz around one frequency. Best for watching one signal closely.`;
	},
	/** Normal mode on the stick doesn't sweep; it delivers waterfall lines. */
	sweepRateText(this: AppInstance) {
		if (this.receptionStalled) return 'no data';
		return `${this.sweep.rate.toFixed(this.sweep.rate < 100 ? 1 : 0)} ${this.sweep.enabled ? 'sweeps/s' : 'lines/s'}`;
	},
	/** Bin width choices for the dropdown, in kHz. */
	sweepBinWidthOptions() {
		return SWEEP_BIN_WIDTHS_HZ.map((hz) => ({ value: hz / 1e3, label: `${formatKHz(hz / 1e3)} kHz` }));
	},
	/** Why the entered range can't be swept, or an empty string. Shown under the fields as you type. */
	sweepError(this: AppInstance) {
		try {
			planDeviceSweep(this.deviceCapabilities?.deviceType, sweepRequest(this));
			return '';
		} catch (error) {
			return errorMessage(error);
		}
	},
	/** What to know about the range on show, or an empty string. */
	sweepRangeNote(this: AppInstance) {
		const { plan } = this.sweep;
		return plan && this.deviceCapabilities?.deviceType === 'birria' ? birriaRangeNote(plan.startMHz, plan.stopMHz) : '';
	},
	/** Sweep runs the HackRF's own firmware sweep, or the BirriaSDR bridge's emulation of it. */
	sweepAvailable(this: AppInstance) {
		return this.connected && ['hackrf', 'birria'].includes(this.deviceCapabilities?.deviceType ?? '') && this.remoteMode !== 'client';
	},
	/** Sweep only takes effect on a HackRF or the Wi-Fi stick; other devices stream as usual. */
	sweepMode(this: AppInstance) {
		return this.sweep.enabled && this.sweepAvailable();
	},
	/**
	 * Normal mode on the Wi-Fi stick uses the sweep path on its one tuning: the bridge then delivers every line instead of a
	 * few dozen snapshots a second. Sharing, VFOs, a frequency shift and signal discovery need the ordinary stream.
	 */
	fastLiveView(this: AppInstance) {
		return (
			this.deviceCapabilities?.deviceType === 'birria' &&
			this.sweepAvailable() &&
			!this.sweep.enabled &&
			this.remoteMode === 'none' &&
			!this.showVfos &&
			!this.discovery.enabled &&
			!this.radio.frequencyShift
		);
	},
	/** Tune live receive to the current centre frequency. */
	async retune(this: AppInstance) {
		const { centerFreq, frequencyShift } = this.radio;
		if (this.fastLiveView() && !birriaCanTune(centerFreq)) {
			// The picture stays where it was, so the number has to go back to it.
			this.radio.centerFreq = this._liveCentreMHz ?? 5800;
			this.showMsg(`The Wi-Fi stick can't receive ${centerFreq || 0} MHz, only 2156–2610 and 4000–7250 MHz.`);
			return;
		}
		if (!this.running || !this.backend) return;
		if (this.fastLiveView()) await this.restartReception();
		else await this.backend.setFrequency(centerFreq, frequencyShift);
	},
	/** Stop and start again with the current settings. Requests wait for each other, so the last settings always apply. */
	restartReception(this: AppInstance) {
		this._restarting = (this._restarting ?? Promise.resolve())
			.then(async () => {
				if (!this.running) return;
				await this.togglePlay();
				await this.togglePlay(true);
			})
			.catch((error: unknown) => console.error(error));
		return this._restarting;
	},
	async startSweep(this: AppInstance) {
		if (this.running) return;
		if (this.remoteMode !== 'none') {
			this.showMsg('Sweep is unavailable while sharing or viewing a remote receiver.');
			return;
		}
		const request = this.fastLiveView() ? liveRequest(this) : sweepRequest(this);
		if (this.fastLiveView()) this._liveCentreMHz = this.radio.centerFreq;
		try {
			this.sweep.plan = planDeviceSweep(this.deviceCapabilities?.deviceType, request);
		} catch (error) {
			this.showMsg(errorMessage(error));
			return;
		}
		// Read back, so it is the same reactive object drawing compares it with.
		const { plan } = this.sweep;
		this.sweep.active = true;
		this.sweep.rate = 0;
		resetSweepTraces(this);
		this.sweep.zoomHistory = [];
		this.view.zoomScale = 1.0;
		this.view.zoomOffset = 0.0;
		this.initCanvas();
		this.running = true;
		try {
			await this.backend.startSweepStream(
				{ ...request, gains: { ...this.gains } },
				Comlink.proxy((trace: Float32Array, rows: Float32Array, count: number) => this.drawSweepRows(trace, rows, count, plan)),
				Comlink.proxy((sweepsPerSecond: number) => {
					this.sweep.rate = sweepsPerSecond;
				}),
			);
		} catch (error) {
			console.error('Error starting sweep:', error);
			try {
				await this.backend.stopRx();
			} catch {
				/* Best-effort cleanup; the original error is the one worth showing. */
			}
			// A lost connection has already said why.
			if (!this.connectProblem) this.showMsg('Error starting sweep: ' + errorMessage(error));
			this.running = false;
		}
	},
};

const ALL_PRESETS = [...SWEEP_PRESETS, ...STICK_PRESETS];
const ZOOM_HISTORY_LIMIT = 20;
/** Same limit as the mouse wheel. */
const MAX_ZOOM = 100;

/** What keeps the stick from its fast view, and where to change it. */
function slowReason(app: AppInstance) {
	if (app.discovery.enabled) return 'Signal Discovery is on (Tools, top right)';
	if (app.radio.frequencyShift) return 'a frequency shift is set (under Gain and radio)';
	return 'the receiver is shared';
}

function sweepRequest(app: AppInstance) {
	return { startMHz: app.sweep.startMHz, stopMHz: app.sweep.stopMHz, binWidthHz: app.sweep.binWidthKHz * 1e3 };
}

/** The fast view of normal mode: all the stick receives around the centre in one tuning. */
function liveRequest(app: AppInstance) {
	return { ...sweepRequest(app), ...birriaLiveRange(app.radio.centerFreq) };
}

function formatKHz(kHz: number) {
	return kHz >= 100 ? String(Math.round(kHz * 100) / 100) : kHz.toFixed(kHz >= 10 ? 1 : 2);
}

/**
 * Move a restored or typed range onto what the device will sweep: whole MHz, and a stop rounded up to
 * whole tuning steps of the device. Returns null when the range is invalid, so the inline error can explain it.
 */
export function normalizedSweepRange(sweep: { startMHz: number; stopMHz: number; binWidthKHz: number }, deviceType: string | undefined) {
	try {
		const request = { startMHz: sweep.startMHz, stopMHz: sweep.stopMHz, binWidthHz: sweep.binWidthKHz * 1e3 };
		const plan = planDeviceSweep(deviceType, request);
		return { startMHz: plan.startMHz, stopMHz: plan.stopMHz, binWidthKHz: plan.binWidthHz / 1e3 };
	} catch {
		return null;
	}
}
