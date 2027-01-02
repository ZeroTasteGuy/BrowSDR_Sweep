import { servedLocally } from '@/platform/service-worker';
import type { SdrDevice, SdrDeviceInfo, GainControl, RxLevel, StickStatus } from '@/radio/types';
import type { BridgeMessage, SharedView, ShareStatus } from './types';
import { isViewer, SharedLines } from './viewer';

/** Where the BirriaSDR bridge listens by default. */
export const BIRRIA_BRIDGE_URL = 'ws://127.0.0.1:8075';

/** No data for this long counts as stopped. The first data may take longer, because the bridge can calibrate first. */
const STALL_MS = 2000;
const FIRST_DATA_MS = 5000;

/**
 * The bridge to connect to, for the page to pass on, because the worker doesn't see the page's address: `?bridge=ws://host:port` if given; the page's own server when the
 * bridge serves this page (plain http on this computer, or shared on the local network); otherwise the default port.
 */
export function birriaBridgeUrl(): string {
	const param = new URLSearchParams(location.search).get('bridge');
	if (param) return param;
	if (servedLocally() || isViewer()) return `ws://${location.host}`;
	return BIRRIA_BRIDGE_URL;
}

const GAIN_CONTROLS: GainControl[] = [
	{ name: 'LNA', min: 0, max: 3, step: 1, default: 1, type: 'slider' },
	{ name: 'Filter', min: 0, max: 8, step: 1, default: 4, type: 'slider' },
	{ name: 'Digital', min: 0, max: 12, step: 1, default: 0, type: 'slider' },
];

function receiverLevel(msg: BridgeMessage, now: number): RxLevel {
	const { peakDbfs = NaN, rmsDbfs = NaN, clippedFraction = NaN, samples = 0, ms = 0 } = msg;
	return { timestamp: now, started: now - ms, samples, rmsDbfs, peakDbfs, clippedFraction };
}

function stickStatus(msg: BridgeMessage): StickStatus {
	const { rate = 0, rates = [], usbMbps = null, hub = null, receivedMbps = null, restarts = 0 } = msg;
	return { rate, rates, usbMbps, hub, receivedMbps, restarts };
}

/**
 * MT7921AU/MT7961 Wi-Fi stick through the local BirriaSDR bridge. Windows needs libusbK for
 * this stick, which WebUSB can't use, so the bridge opens it natively and streams over a
 * localhost WebSocket. Sweep steps arrive already FFT'd (BirriaSweepAssembler). Live receive gets 16384-sample snapshots, not a gap-free
 * stream: good for spectrum and waterfall, not for demodulation.
 */
export class BirriaBridgeDevice implements SdrDevice {
	readonly deviceType = 'birria';
	readonly sampleRates = [40000000];
	readonly sampleFormat = 'int16' as const;
	readonly gainControls: GainControl[];

	onSweepRate: ((sweepsPerSecond: number) => void) | null = null;
	onNotice: ((message: string, lost: boolean) => void) | null = null;
	onReceiving: ((receiving: boolean) => void) | null = null;
	/** Sharing on the local network changed. A bridge that can't share never calls it. */
	onShare: ((status: ShareStatus) => void) | null = null;
	/** Only for viewers: what the computer with the stick shows now, or null while it receives nothing. */
	onView: ((view: SharedView | null) => void) | null = null;
	share: ShareStatus | null = null;
	/** Undefined until the bridge has told. */
	view: SharedView | null | undefined;
	onStick: ((status: StickStatus) => void) | null = null;

	private ws: WebSocket | null = null;
	private level: RxLevel | null = null;
	private gains = { lna: 1, lpf: 4, digital: 0 };
	private onData: ((data: ArrayBufferView) => void) | null = null;
	private receiving = true;
	private lastData = 0;
	private stallTimer: ReturnType<typeof setInterval> | undefined;

	private lines: SharedLines | null = null;

	/** A viewer watches what another computer's stick receives and can't change anything there. */
	constructor(
		private readonly url = BIRRIA_BRIDGE_URL,
		private readonly viewer = false,
	) {
		this.gainControls = viewer ? [] : GAIN_CONTROLS;
	}

	async open(_device?: USBDevice): Promise<void> {
		const ws = new WebSocket(this.url);
		ws.binaryType = 'arraybuffer';
		await new Promise<void>((resolve, reject) => {
			ws.onopen = () => resolve();
			ws.onerror = () =>
				reject(
					new Error(
						this.viewer
							? 'The computer with the stick is not sharing right now.'
							: 'BirriaSweep is not running, so the Wi-Fi stick is out of reach. Start it on this computer, then try again.',
					),
				);
		});
		ws.onmessage = (event) => {
			if (typeof event.data === 'string') {
				const msg = JSON.parse(event.data) as BridgeMessage;
				if (msg.type === 'error') this.onNotice?.(`Wi-Fi stick: ${msg.message ?? 'unknown error'}`, false);
				else if (msg.type === 'share') this.setShareStatus(msg);
				else if (msg.type === 'view') this.setView(msg);
				else if (msg.type === 'level') this.level = receiverLevel(msg, Date.now());
				else if (msg.type === 'stick') this.onStick?.(stickStatus(msg));
				else if (msg.type === 'rate' && Number.isFinite(msg.sweepsPerSecond)) this.onSweepRate?.(Number(msg.sweepsPerSecond));
			} else if (this.onData) {
				const data = this.viewer ? this.lines?.expand(event.data as ArrayBuffer) : new Int8Array(event.data);
				if (!data) return;
				this.lastData = Date.now();
				this.setReceiving(true);
				this.onData(data);
			}
		};
		ws.onclose = () => {
			// close() clears this.ws first, so only a bridge that went away gets here with it set.
			if (this.ws !== ws) return;
			this.ws = null;
			this.onNotice?.(
				this.viewer
					? 'The computer with the stick stopped sharing.'
					: 'Lost the connection to BirriaSweep. Check that it is still running and that no other tab uses the stick, then connect again.',
				true,
			);
		};
		this.ws = ws;
	}

	private setShareStatus({ on = false, urls = [], problem = '', viewers = 0 }: BridgeMessage) {
		this.share = { on, urls, problem, viewers };
		this.onShare?.(this.share);
	}

	private setView({ id, startMHz = 0, stopMHz = 0, binWidthHz = 1, group = 1 }: BridgeMessage) {
		this.view = typeof id === 'number' ? { id, startMHz, stopMHz, binWidthHz, group } : null;
		this.lines = this.view && new SharedLines(this.view);
		this.onView?.(this.view);
	}

	/** Open the page to everyone on the local network, or keep it on this computer. */
	setSharing(on: boolean): Promise<void> {
		return this.send({ cmd: 'share', on });
	}

	/** Notice when the data stops while the bridge stays connected, for example when it lost the stick, and when it comes back. */
	private watchData() {
		clearInterval(this.stallTimer);
		this.setReceiving(true);
		this.lastData = Date.now() + FIRST_DATA_MS - STALL_MS;
		this.stallTimer = setInterval(() => {
			if (Date.now() - this.lastData > STALL_MS) this.setReceiving(false);
		}, 500);
	}

	private setReceiving(receiving: boolean) {
		if (receiving === this.receiving) return;
		this.receiving = receiving;
		if (!receiving) this.level = null;
		this.onReceiving?.(receiving);
	}

	/** How far the raw samples fill the stick's range. Older bridges don't report it. */
	getRxLevel(): RxLevel | null {
		return this.level;
	}

	private send(msg: Record<string, unknown>): Promise<void> {
		if (!this.ws) return Promise.reject(new Error('BirriaSweep disconnected'));
		if (this.viewer) return Promise.resolve();
		this.ws.send(JSON.stringify(msg));
		return Promise.resolve();
	}

	close(): Promise<void> {
		const { ws } = this;
		this.ws = null;
		clearInterval(this.stallTimer);
		ws?.close();
		return Promise.resolve();
	}

	getInfo(): Promise<SdrDeviceInfo> {
		return Promise.resolve({ name: this.viewer ? 'Shared view' : 'Wi-Fi stick (MT7921AU)', protocol: this.url });
	}

	/** The page's live receive always gets 40 MS/s, whatever the stick runs at; see setStickRate. */
	setSampleRate(_rate: number): Promise<void> {
		return Promise.resolve();
	}

	/** The stick's own rate. The bridge restarts it and goes on with what was running. */
	setStickRate(rate: number): Promise<void> {
		return this.send({ cmd: 'rate', rate });
	}

	setFrequency(freqHz: number): Promise<void> {
		return this.send({ cmd: 'freq', hz: Math.round(freqHz) });
	}

	setGain(name: string, value: number): Promise<void> {
		return this.setGains({ [name]: value });
	}

	/** One command for all codes: the sweep pauses for each. */
	setGains(gains: Record<string, number>): Promise<void> {
		const { LNA = this.gains.lna, Filter = this.gains.lpf, Digital = this.gains.digital } = gains;
		this.gains = { lna: LNA, lpf: Filter, digital: Digital };
		return this.send({ cmd: 'gain', ...this.gains });
	}

	/**
	 * Live snapshots arrive as int16 I/Q (14-bit samples), but the receive pipeline reads
	 * int8 I/Q. Scale with a slow AGC so weak signals keep their resolution without
	 * clipping: a fixed shift would round most of the stick's low-level samples to zero.
	 */
	startRx(callback: (data: ArrayBufferView) => void): Promise<void> {
		this.liveScale = 0;
		this.onData = (data) => callback(this.toInt8(new Int16Array(data.buffer, data.byteOffset, data.byteLength >> 1)));
		this.watchData();
		return this.send({ cmd: 'rx' });
	}

	private liveScale = 0;

	private toInt8(samples: Int16Array): Int8Array {
		let peak = 1;
		for (const value of samples) peak = Math.max(peak, Math.abs(value));
		const target = 100 / peak;
		// Drop at once when the snapshot would clip, otherwise follow slowly.
		this.liveScale = this.liveScale === 0 || target < this.liveScale ? target : this.liveScale * 0.95 + target * 0.05;
		const out = new Int8Array(samples.length);
		for (let i = 0; i < samples.length; i++) out[i] = Math.max(-127, Math.min(127, Math.round(samples[i] * this.liveScale)));
		return out;
	}

	/** The bridge FFTs each step itself at the plan's bin width; see BirriaSweepAssembler. */
	startSweep(range: { startMHz: number; stopMHz: number; fftSize?: number }, callback: (data: ArrayBufferView) => void): Promise<void> {
		this.onData = callback;
		this.watchData();
		return this.send({ cmd: 'sweep', startMHz: range.startMHz, stopMHz: range.stopMHz, fftSize: range.fftSize ?? 1024 });
	}

	stopRx(): Promise<void> {
		this.level = null;
		this.onData = null;
		this.onSweepRate = null;
		clearInterval(this.stallTimer);
		this.setReceiving(true);
		return this.ws ? this.send({ cmd: 'stop' }) : Promise.resolve();
	}
}
