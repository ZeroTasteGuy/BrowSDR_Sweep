import { afterEach, describe, expect, it, vi } from 'vitest';
import { BirriaBridgeDevice, birriaBridgeUrl } from '@/devices/birria/device';
import { BirriaSweepAssembler, birriaLiveRange, birriaRangeNote, planDeviceSweep } from '@/devices/birria/sweep';
import { STICK_PRESETS } from '@/display/fpv';
import { normalizedSweepRange, sweepMethods } from '@/app/radio/sweep';

const request = (startMHz, stopMHz) => ({ startMHz, stopMHz, binWidthHz: 78_125 });

describe('Wi-Fi stick sweep planning', () => {
	it('sweeps the whole range and a single channel exactly as entered', () => {
		expect(planDeviceSweep('birria', request(5080, 6185))).toMatchObject({ stopMHz: 6185, binCount: 1105 / 0.078125 });
		expect(planDeviceSweep('birria', request(5790, 5810))).toMatchObject({ stopMHz: 5810, binCount: 256 });
		expect(planDeviceSweep('hackrf', request(5080, 6185)).stopMHz).toBe(6200);
	});

	it('covers its 2.4 GHz range without rounding past the end', () => {
		expect(planDeviceSweep('birria', request(2156, 2610))).toMatchObject({ startMHz: 2156, stopMHz: 2606, binCount: 450 / 0.078125 });
	});

	it('shows 40 MHz around the centre in live receive, moved inward at the band edges', () => {
		expect(birriaLiveRange(5800)).toEqual({ startMHz: 5780, stopMHz: 5820 });
		expect(birriaLiveRange(5732.4)).toEqual({ startMHz: 5712, stopMHz: 5752 });
		for (const center of [2156, 2610, 4000, 7250]) {
			const range = birriaLiveRange(center);
			expect(planDeviceSweep('birria', { ...range, binWidthHz: 78_125 })).toMatchObject(range);
		}
	});

	it('refuses ranges the stick cannot tune to, but only for the stick', () => {
		expect(() => planDeviceSweep('birria', request(860, 940))).toThrow(/2156/);
		expect(() => planDeviceSweep('birria', request(2600, 4100))).toThrow(/2156/);
		expect(planDeviceSweep('hackrf', request(860, 940)).binCount).toBe(1024);
	});

	it('keeps a saved range as it was while no device is connected', () => {
		expect(normalizedSweepRange({ startMHz: 5080, stopMHz: 6185, binWidthKHz: 78.125 }, undefined).stopMHz).toBe(6185);
	});

	it('sweeps its full-range presets exactly and marks what is untested', () => {
		for (const { startMHz, stopMHz } of STICK_PRESETS)
			expect(planDeviceSweep('birria', request(startMHz, stopMHz))).toMatchObject({ startMHz, stopMHz });
		expect(birriaRangeNote(5000, 6440)).toMatch(/Untested/);
		expect([birriaRangeNote(5080, 6185), birriaRangeNote(2360, 2540)]).toEqual(['', '']);
	});

	it('offers presets the connected device can sweep', () => {
		const ids = (deviceType) => sweepMethods.sweepPresets.call({ deviceCapabilities: { deviceType } }).map((preset) => preset.id);
		expect(ids('birria')).toEqual(['fpv-5g8', 'wide-5g8', '2g4', 'stick-full', 'stick-full-2g4']);
		expect(ids('hackrf')).toEqual(['fpv-5g8', 'wide-5g8', '2g4', 'sub-ghz']);
	});
});

describe('Wi-Fi stick sweep stitching', () => {
	it('places steps by frequency and gives one line per sweep, whatever the alignment', () => {
		const plan = planDeviceSweep('birria', { startMHz: 5780, stopMHz: 5790, binWidthHz: 1_250_000 });
		const lines = [];
		const assembler = new BirriaSweepAssembler(plan, (line) => lines.push([...line]));
		const step = (mhz, db, pad) => {
			const bytes = new Uint8Array(pad + 8 + 16);
			const view = new DataView(bytes.buffer, pad);
			view.setUint32(0, (mhz * 1e6) % 2 ** 32, true);
			view.setUint32(4, Math.floor((mhz * 1e6) / 2 ** 32), true);
			for (let i = 0; i < 4; i++) view.setFloat32(8 + i * 4, db, true);
			return bytes.subarray(pad);
		};
		assembler.push(step(5780, -50, 0));
		assembler.push(step(5785, -60, 1));
		assembler.push(step(5780, -70, 0));
		expect(lines).toEqual([[-50, -50, -50, -50, -60, -60, -60, -60]]);
	});
});

describe('BirriaSDR bridge messages', () => {
	afterEach(() => vi.unstubAllGlobals());

	async function connected() {
		let socket;
		vi.stubGlobal('location', { search: '', protocol: 'https:', hostname: 'example.org' });
		vi.stubGlobal(
			'WebSocket',
			class {
				constructor() {
					socket = this;
					queueMicrotask(() => this.onopen());
				}
				send() {}
				close() {
					this.onclose();
				}
			},
		);
		const device = new BirriaBridgeDevice();
		await device.open();
		device.onNotice = vi.fn();
		return { device, socket };
	}

	it('passes on errors, the real sweep rate and a lost connection', async () => {
		const { device, socket } = await connected();
		device.onSweepRate = vi.fn();
		socket.onmessage({ data: '{"type":"error","message":"no stick"}' });
		expect(device.onNotice).toHaveBeenCalledWith('Wi-Fi stick: no stick', false);
		socket.onmessage({ data: '{"type":"rate","sweepsPerSecond":65.2}' });
		expect(device.onSweepRate).toHaveBeenCalledWith(65.2);
		socket.onclose();
		expect(device.onNotice).toHaveBeenLastCalledWith(expect.stringContaining('Lost the connection'), true);
	});

	it("passes on the stick's speed and USB connection", async () => {
		const { device, socket } = await connected();
		device.onStick = vi.fn();
		socket.onmessage({ data: '{"type":"stick","rate":80000000,"rates":[40000000,80000000],"usbMbps":5000,"hub":false,"restarts":1}' });
		const status = { rate: 80e6, rates: [40e6, 80e6], usbMbps: 5000, hub: false, receivedMbps: null, restarts: 1 };
		expect(device.onStick).toHaveBeenCalledWith(status);
	});

	it('notices when the data stops and when it comes back', async () => {
		vi.useFakeTimers();
		try {
			const { device, socket } = await connected();
			device.onReceiving = vi.fn();
			const data = { data: new ArrayBuffer(12) };
			await device.startSweep({ startMHz: 5780, stopMHz: 5820 }, () => {});
			vi.advanceTimersByTime(4000);
			socket.onmessage(data);
			vi.advanceTimersByTime(1500);
			expect(device.onReceiving).not.toHaveBeenCalled();
			vi.advanceTimersByTime(1500);
			expect(device.onReceiving.mock.calls).toEqual([[false]]);
			socket.onmessage(data);
			expect(device.onReceiving.mock.calls).toEqual([[false], [true]]);
			await device.stopRx();
			vi.advanceTimersByTime(60_000);
			expect(device.onReceiving).toHaveBeenCalledTimes(2);
		} finally {
			vi.useRealTimers();
		}
	});

	it('takes the bridge from the page address', () => {
		vi.stubGlobal('location', {
			search: '?bridge=ws://192.168.1.20:8075',
			protocol: 'http:',
			hostname: '127.0.0.1',
			host: '127.0.0.1:8090',
		});
		expect(birriaBridgeUrl()).toBe('ws://192.168.1.20:8075');
	});

	it('says nothing when the page itself disconnects', async () => {
		const { device } = await connected();
		await device.close();
		expect(device.onNotice).not.toHaveBeenCalled();
	});
});
