import { DEFAULT_COLOURS } from '@/app/display/spectrum-trace';
import type { BleDevice, BleStatus } from '@/worker/decoders/ble/types';
import type { AisStatus, Vessel } from '@/worker/decoders/ais/types';
import type { RadiosondeStatus, Radiosonde } from '@/worker/decoders/radiosonde/types';
import type { AcarsStatus, AcarsRecord } from '@/worker/decoders/acars/types';
import type { AdsbStatus, Aircraft } from '@/worker/decoders/adsb/types';
import type { POCSAGStatus } from '@/worker/decoders/types';
import type { RdsLogEntry, Rtl433LogEntry, PocsagLogEntry, RdsStations } from '@/app/decoders/types';
import type { WhisperLogEntry } from '@/app/decoders/whisper.types';
import type { VfoConflictSubsetOption, VfoConflictOption, VfoActivityStats } from '@/app/core/types';
import type { PairedDevices } from '@/app/radio/types';
import type { DspStats } from '@/worker/runtime/types';
import type { SharedView, ShareStatus } from '@/devices/birria/types';
import { isViewer } from '@/devices/birria/viewer';
import type { Remote } from 'comlink';
import type { Backend } from '@/worker/runtime/backend';
import type { DeviceCapabilities, RxLevel, AutoGainMode, SdrDeviceInfo, StickStatus } from '@/radio/types';
import type { Bookmark } from '@/app/workspace/types';
import type { Vfo } from './types';
import { makeDefaultVfo, BOOKMARK_CATEGORIES, SHOW_VFOS } from './constants';
import type { DSDStatus } from '@/worker/decoders/dsd/types';
import type { CapabilityIssue } from '@/platform/types';
import type { Rtl433Status, Rtl433Protocol } from '@/worker/decoders/types';
import { DEFAULT_FFT_SIZE, DEFAULT_SPECTRUM_RANGE } from '@/display/spectrum-range';
import type { SweepPlan } from '@/devices/hackrf/types';
import type { SweepPeak } from '@/display/types';
import type { SmoothingAxes } from '@/app/display/types';

export function createAppData() {
	return {
		backend: null as Remote<Backend> | null,
		usbCapabilityIssue: null as CapabilityIssue | null,
		connected: false,
		running: false,
		/** Reception is on, but the device delivers nothing, for example because the bridge lost the stick. */
		receptionStalled: false,
		showVfos: SHOW_VFOS,
		isOnline: navigator.onLine,
		/** This page belongs to another device on the local network: it shows that computer's picture and changes nothing there. */
		viewer: isViewer(),
		/** Sharing as the bridge last reported it; null without a bridge that can share. */
		share: null as ShareStatus | null,
		/** Only for viewers: what the computer with the stick shows, or null while it receives nothing. */
		sharedView: null as SharedView | null,
		...createDeviceState(),
		radio: {
			centerFreq: 100.0,
			frequencyShift: 0.0,
			sampleRate: 20000000,
			fftSize: DEFAULT_FFT_SIZE,
		},
		// HackRF firmware sweep. `enabled` is the user's mode choice; `active` means the display shows sweep data.
		sweep: createSweepState(),
		display: {
			spectrumFps: 60,
			highResolutionWaterfall: true,
			sharedChannelization: true,
			/** 0 shows each waterfall line as measured; up to 0.95 averages it with the lines before. */
			waterfallSmoothing: 0.4,
			...DEFAULT_COLOURS,
			smoothingAxes: 'frequency' as SmoothingAxes,
			/** Share of the plot height the spectrum takes, in percent. */
			spectrumSplit: 45,
			...DEFAULT_SPECTRUM_RANGE,
			autoLevels: true,
		},
		gains: {} as Record<string, number>,
		gainDeviceType: '',
		autoGain: createAutoGainState(),
		/** Last gains used in each band, keyed by device type and band. */
		gainsByBand: {} as Record<string, Record<string, number>>,
		deviceCapabilities: null as DeviceCapabilities | null,
		vfos: [makeDefaultVfo(100.0)],
		activeVfoIndex: 0,
		soloAudioVfo: null as Vfo | null,
		info: { boardName: '', device: null as SdrDeviceInfo | null },
		deviceInfoCollapsed: true,
		hoverFreqText: '',
		dspStats: null as DspStats | null,
		audioGapCount: 0,
		audioGapMs: 0,
		audioTargetMs: 20,
		audioPlaybackRate: 1,
		audioDroppedFrames: 0,
		audioPlaybackEngine: 'scheduled',
		queuedAudioSched: '0',
		showStats: false,
		showStatsDetails: false,
		radioAdvanced: false,
		displayAdvanced: false,
		fps: 0,
		vfoSquelchOpen: [] as boolean[],
		vfoSquelchHangUntil: [] as number[],
		vfoActivityStats: [] as VfoActivityStats,
		autoSquelchSamples: [] as number[][],
		autoSquelchActive: [] as boolean[],
		activityNow: 0,
		showActivity: false,
		discovery: { panelOpen: false, enabled: false, thresholdDb: 10, minWidthHz: 0, excludeDc: true },
		view: {
			zoomScale: 1.0,
			zoomOffset: 0.0,
			locked: false,
			autoLockDisabled: false,
		},
		...createDecoderAndBookmarkState(),
		devicePicker: {
			show: false,
			devices: [] as PairedDevices,
		},
		sidebarOpen: false,
		showAbout: false,
		collapsedPanels: { bookmarks: true, sweepDetails: true, stick: false } as Record<string, boolean>,
		vfoConflictDialog: {
			show: false,
			vfoIndex: -1,
			requestedFreq: 0,
			previousFreq: 0,
			optionA: null as VfoConflictOption,
			optionB: null as VfoConflictSubsetOption,
		},
	};
}

function createDeviceState() {
	return {
		snackbar: { show: false, message: '' },
		/** Why the last connection failed or ended; the start screen shows it until the next attempt. */
		connectProblem: '',
		/** The device's last message, shown over the picture while it delivers nothing. */
		deviceMessage: '',
		/** The Wi-Fi stick's rate and USB connection, once its bridge has reported them. */
		stick: null as StickStatus | null,
		/** The stick's rate picked here, in samples per second; 0 leaves it as the bridge started it. */
		stickRate: 0,
	};
}

function createSweepState() {
	return {
		enabled: false,
		active: false,
		startMHz: 5540,
		stopMHz: 5960,
		binWidthKHz: 4.8828125,
		peakHold: false,
		/** How fast held peaks fall back toward the live trace, in dB per second; 0 holds forever. */
		peakFadeDbPerSecond: 0,
		/** Number the strongest peaks on the spectrum. */
		peakMarkers: true,
		/** FPV band whose channel centres are drawn; '' for none. */
		channelBand: 'IMD6C',
		/** The channel picked for normal mode, in MHz; 0 for a free centre. */
		liveChannelMHz: 0,
		/** 'every': one waterfall line per sweep. 'slow': 20 lines a second, each the peak of its sweeps. */
		waterfallSpeed: 'every' as 'every' | 'slow',
		rate: 0,
		plan: null as SweepPlan | null,
		peaks: [] as SweepPeak[],
		/** Zoom levels replaced by drag-selecting on the spectrum, newest last, for "Previous zoom". Not saved. */
		zoomHistory: [] as Array<{ zoomScale: number; zoomOffset: number }>,
	};
}

function createDecoderAndBookmarkState() {
	return {
		whisper: {
			benchmarkAvailable: false,
			benchmarkRunning: false,
			benchmarkMessage: '',
			benchmarkResult: null as unknown,
			panelOpen: false,
			active: false,
			status: 'idle' as string,
			device: '' as '' | 'webgpu' | 'wasm',
			backendReason: '',
			loadProgress: 0,
			loadPhase: 'downloading' as string,
			loadFile: '',
			loadFilesDone: 0,
			loadFilesTotal: 0,
			model: 'onnx-community/whisper-small',
			chunkSeconds: 10,
			log: [] as WhisperLogEntry[],
			statusMsg: '',
			recording: false,
			transcribing: false,
			recordStart: null as Date | null,
			recordDuration: 0,
			pendingChunks: 0,
		},
		pocsag: {
			panelOpen: false,
			log: [] as PocsagLogEntry[],
			status: [] as Array<POCSAGStatus | null>,
		},
		dsdStatus: [] as Array<DSDStatus | null>,
		ble: {
			panelOpen: false,
			tuning: false,
			scanning: false,
			scanVfo: null as Vfo | null,
			status: [] as Array<BleStatus | null>,
			devices: [] as BleDevice[],
			message: '',
		},
		acars: {
			panelOpen: false,
			status: [] as Array<AcarsStatus | null>,
			sources: [] as Array<{ freq: number; messages: AcarsRecord[] } | null>,
		},
		ais: { panelOpen: false, status: [] as Array<AisStatus | null>, sources: [] as Vessel[][] },
		radiosonde: { panelOpen: false, status: [] as Array<RadiosondeStatus | null>, sources: [] as Radiosonde[][] },
		adsb: { panelOpen: false, status: [] as Array<AdsbStatus | null>, sources: [] as Aircraft[][] },
		rtl433: {
			panelOpen: false,
			status: [] as Array<Rtl433Status | null>,
			protocols: [] as Rtl433Protocol[],
			log: [] as Rtl433LogEntry[],
			filter: '',
			showProtocols: false,
		},
		rds: {
			panelOpen: false,
			stations: {} as RdsStations,
			log: [] as RdsLogEntry[],
		},
		...createBookmarkState(),
	};
}

function createBookmarkState() {
	return {
		bookmarkCategories: BOOKMARK_CATEGORIES,
		bookmarkCategoryFilter: '',
		bookmarkSearch: '',
		bookmarks: [] as Bookmark[],
		bookmarkModal: { show: false, type: 'individual', name: '', category: '' },
		bookmarkImportModal: { show: false },
		bookmarkEdit: {
			show: false,
			index: -1,
			type: 'individual',
			name: '',
			category: '',
			// individual fields
			freq: 100.0,
			mode: 'nfm',
			bandwidth: 12500,
			snapInterval: 2500,
			deEmphasis: 'none',
			squelchEnabled: false,
			squelchLevel: -100,
			noiseReduction: false,
			stereo: false,
			lowPass: true,
			highPass: false,
			rds: false,
			rdsRegion: 'eu',
			volume: 50,
			// group fields
			centerFreq: 100.0,
			sampleRate: 8000000,
			vfos: [] as Vfo[],
			activeVfoIndex: 0,
		},
	};
}

function createAutoGainState() {
	return {
		mode: 'balanced' as AutoGainMode,
		active: false,
		cancelled: false,
		status: '',
		level: null as RxLevel | null,
		/** Keep adjusting in the background while reception runs. */
		enabled: true,
		/** 0 = weak signals (more gain), 100 = strong signals (more headroom). */
		target: 20,
		/** Let auto gain switch the HackRF RF amp on. Off near transmitters. */
		allowAmp: false,
		overload: false,
	};
}
