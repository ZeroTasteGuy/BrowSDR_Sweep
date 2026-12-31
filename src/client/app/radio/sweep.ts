import * as Comlink from 'comlink';
import type { AppInstance } from '@/app/core/receiver.types';
import { SWEEP_BIN_WIDTHS_HZ } from '@/devices/hackrf/sweep';
import { birriaCanTune, planDeviceSweep } from '@/devices/birria/sweep';
import { errorMessage } from '@/platform/errors';
import { resetSweepTraces } from '@/app/display/sweep-overlay';
import { channelLabel, FPV_BANDS, PEAK_FADE_OPTIONS, STICK_PRESETS, SWEEP_PRESETS } from '@/display/fpv';

export const sweepMethods = {
	peakFadeOptions() {
		return PEAK_FADE_OPTIONS;
	},
	sweepPresets(this: AppInstance) {
		if (this.deviceCapabilities?.deviceType !== 'birria') return SWEEP_PRESETS;
		return [...STICK_PRESETS, ...SWEEP_PRESETS.filter((preset) => birriaCanTune(preset.startMHz, preset.stopMHz))];
	},
	fpvBands() {
		return FPV_BANDS;
	},
	/** The preset matching the current range, or '' when the range was entered by hand. */
	sweepPresetId(this: AppInstance) {
		return ALL_PRESETS.find((preset) => preset.startMHz === this.sweep.startMHz && preset.stopMHz === this.sweep.stopMHz)?.id ?? '';
	},
	applySweepPreset(this: AppInstance, id: string) {
		const preset = ALL_PRESETS.find((candidate) => candidate.id === id);
		if (preset) Object.assign(this.sweep, { startMHz: preset.startMHz, stopMHz: preset.stopMHz });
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
		const band = FPV_BANDS.find((candidate) => candidate.id === this.sweep.channelBand);
		const index = band?.channels.findIndex((channel) => Math.abs(channel - freqMHz) <= 3) ?? -1;
		return band && index >= 0 ? channelLabel(band, index) : '';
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
	/** Sweep runs the HackRF's own firmware sweep, or the BirriaSDR bridge's emulation of it. */
	sweepAvailable(this: AppInstance) {
		return this.connected && ['hackrf', 'birria'].includes(this.deviceCapabilities?.deviceType ?? '') && this.remoteMode !== 'client';
	},
	/** Sweep only takes effect on a HackRF or the Wi-Fi stick; other devices stream as usual. */
	sweepMode(this: AppInstance) {
		return this.sweep.enabled && this.sweepAvailable();
	},
	async startSweep(this: AppInstance) {
		if (this.running) return;
		if (this.remoteMode !== 'none') {
			this.showMsg('Sweep is unavailable while sharing or viewing a remote receiver.');
			return;
		}
		const request = sweepRequest(this);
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
			this.showMsg('Error starting sweep: ' + errorMessage(error));
			this.running = false;
		}
	},
};

const ALL_PRESETS = [...SWEEP_PRESETS, ...STICK_PRESETS];
const ZOOM_HISTORY_LIMIT = 20;
/** Same limit as the mouse wheel. */
const MAX_ZOOM = 100;

function sweepRequest(app: AppInstance) {
	return { startMHz: app.sweep.startMHz, stopMHz: app.sweep.stopMHz, binWidthHz: app.sweep.binWidthKHz * 1e3 };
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
