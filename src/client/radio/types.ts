export interface GainControl {
	name: string;
	min: number;
	max: number;
	step: number;
	default: number;
	options?: number[];
	labels?: string[];
	type: 'slider' | 'checkbox' | 'select';
}

export interface SdrDeviceInfo {
	name: string;
	serial?: string;
	firmware?: string;
	hardware?: string;
	protocol?: string;
	expansion?: string;
	gateware?: string;
	gatewareTarget?: string;
	gatewareHardware?: string;
	usbSerial?: string;
	boardId?: number;
	partId?: string;
	apiVersion?: string;
	manufacturer?: string;
	product?: string;
	tuner?: string;
}

export interface RxLevel {
	timestamp: number;
	started: number;
	samples: number;
	rmsDbfs: number;
	peakDbfs: number;
	/** RMS including the DC offset, when the meter removes it from `rmsDbfs`. */
	rawRmsDbfs?: number;
	clippedFraction: number;
}

/** The Wi-Fi stick's state, as its bridge reports it once a second and after every change. */
export interface StickStatus {
	/** Samples per second, and the choices. */
	rate: number;
	rates: number[];
	/** Speed of the USB connection: 480 is USB 2, 5000 and more USB 3. Null when it can't be told. */
	usbMbps: number | null;
	hub: boolean | null;
	/** Sample data that really arrived; null right after a change. */
	receivedMbps: number | null;
	/** Restarts after dropouts since the rate was set. */
	restarts: number;
}

export interface SdrDevice {
	readonly deviceType: string;
	readonly sampleRates: number[];
	readonly gainControls: GainControl[];
	readonly sampleFormat: 'int8' | 'uint8' | 'int16' | 'float32';

	open(device: USBDevice): Promise<void>;
	close(): Promise<void>;
	getInfo(): Promise<SdrDeviceInfo>;

	setSampleRate(rate: number): Promise<void>;
	setFrequency(freqHz: number): Promise<void>;
	/** How far above the requested centre to tune, so the DC spike sits off it. */
	tuningOffsetHz?(sampleRate: number): number;
	setGain(name: string, value: number): Promise<void>;
	setGains?(gains: Record<string, number>): Promise<void>;
	setBandwidth?(bwHz: number): Promise<void>;
	getRxLevel?(): RxLevel | null;
	getRxStreamStats?(): RxStreamStats;

	startRx(callback: (data: ArrayBufferView) => void): Promise<void>;
	/** Receive-only firmware sweep over startMHz..stopMHz; callback gets raw 16 KiB sweep blocks. */
	startSweep?(range: { startMHz: number; stopMHz: number }, callback: (data: ArrayBufferView) => void): Promise<void>;
	stopRx(): Promise<void>;
	/** Set while sweeping: the device's own count of sweeps per second, when it combines sweeps before sending them. */
	onSweepRate?: ((sweepsPerSecond: number) => void) | null;
	/** Messages for the user from the device; `lost` when the connection is gone. */
	onNotice?: ((message: string, lost: boolean) => void) | null;
	/** Called with false when a running reception delivers nothing any more, and with true when it does again. */
	onReceiving?: ((receiving: boolean) => void) | null;
	onStick?: ((status: StickStatus) => void) | null;
	setStickRate?(rate: number): Promise<void>;
}

export interface RxStreamStats {
	sourceGapCount: number;
	sourceMissingSamples: number;
	sourceDiscontinuities: number;
	sourceGapWithinTransfer?: number;
	sourceGapBetweenTransfers?: number;
	sourceLargestGapSamples?: number;
	sourceLastGapArrivalMs?: number;
	sourceLastGapPreviousServiceMs?: number;
	usbArrivalMaxMs?: number;
	usbServiceAvgMs?: number;
	usbServiceMaxMs?: number;
	usbOutOfOrderTransfers?: number;
	usbLinkBits?: number;
	usbTransferBytes?: number;
	usbDiagnosticMode?: number;
	usbTransferCount?: number;
	usbReceivedBytes?: number;
	usbReceivedSamples?: number;
	usbElapsedMs?: number;
	usbLastTransferBytes?: number;
}

export interface DeviceCapabilities {
	deviceType: string;
	sampleRates: number[];
	gainControls: GainControl[];
	sampleFormat: 'int8' | 'uint8' | 'int16' | 'float32';
}

export interface SdrDriverEntry {
	type: string;
	name: string;
	filters: USBDeviceFilter[];
	create: () => SdrDevice;
}

export interface DeviceCatalogEntry {
	type: string;
	name: string;
	filters: USBDeviceFilter[];
}

export type HackRFGains = { LNA: number; VGA: number; 'Amp (14dB)'?: number };

export type LimeGains = { LNA: number; TIA: number; PGA: number };

/** Codes of the Wi-Fi stick, not dB. */
export type StickGains = { LNA: number; Filter: number; Digital: number };

export type AutoGainMode = 'balanced' | 'sensitivity' | 'strong';
/** A named mode, or a slider position from 0 (weak signals) to 1 (strong signals). */
export type AutoGainPreference = AutoGainMode | number;

export interface GainDecision {
	act: boolean;
	/** Why the change was held back, if it was. */
	held?: string;
}
