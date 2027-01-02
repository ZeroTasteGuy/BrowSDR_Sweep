import { afterEach, describe, expect, it, vi } from 'vitest';
import { BirriaBridgeDevice, birriaBridgeUrl } from '@/devices/birria/device';
import { BirriaSweepAssembler, planDeviceSweep } from '@/devices/birria/sweep';
import { detectViewer, isViewer, SharedLines } from '@/devices/birria/viewer';

afterEach(() => vi.unstubAllGlobals());

const view = { id: 3, startMHz: 5600, stopMHz: 5640, binWidthHz: 1_250_000, group: 6 };
const line = (id, ...values) => {
	const data = new Uint8Array(4 + values.length);
	new DataView(data.buffer).setUint32(0, id, true);
	data.set(values, 4);
	return data.buffer;
};

async function connected(viewer) {
	let socket;
	vi.stubGlobal(
		'WebSocket',
		class {
			send = vi.fn();
			close = vi.fn();
			constructor() {
				socket = this;
				setTimeout(() => this.onopen());
			}
		},
	);
	const device = new BirriaBridgeDevice('ws://x', viewer);
	await device.open();
	const tell = (message) => socket.onmessage({ data: message instanceof ArrayBuffer ? message : JSON.stringify(message) });
	return { device, socket, tell };
}

describe('sharing on the local network', () => {
	it('turns the short lines back into one level per bin of the host sweep', () => {
		const lines = new SharedLines(view);
		const plan = planDeviceSweep('birria', view);
		const shown = [];
		const assembler = new BirriaSweepAssembler(plan, (row) => shown.push([...row]));
		assembler.push(lines.expand(line(3, 50, 100, 150, 200, 250, 0)));
		assembler.push(lines.expand(line(3, 0, 0, 0, 0, 0, 0)));
		const levels = [-120, -90, -60, -30, 0, -150].flatMap((db) => Array(6).fill(db)).slice(0, 32);
		expect(shown).toHaveLength(1);
		shown[0].forEach((db, bin) => expect(db).toBeCloseTo(levels[bin], 4));
		expect(lines.expand(line(2, 1, 1, 1, 1, 1, 1))).toBeNull();
	});

	it('switches sharing on at the bridge and passes its status on', async () => {
		const { device, socket, tell } = await connected(false);
		const status = { on: true, urls: ['http://192.168.1.5:8075/'], problem: '', viewers: 2 };
		device.onShare = vi.fn();
		await device.setSharing(true);
		expect(JSON.parse(socket.send.mock.lastCall[0])).toEqual({ cmd: 'share', on: true });
		tell({ type: 'share', ...status });
		expect(device.onShare).toHaveBeenCalledWith(status);
	});

	it('lets a viewer follow the host without ever sending a command', async () => {
		const { device, socket, tell } = await connected(true);
		device.onView = vi.fn();
		const rows = vi.fn();
		tell({ type: 'view', ...view });
		expect(device.onView).toHaveBeenLastCalledWith(view);
		await device.setGains({ LNA: 3 });
		await device.setFrequency(5.8e9);
		await device.startSweep(view, rows);
		tell(line(3, 1, 2, 3, 4, 5, 6));
		tell(line(9, 1, 2, 3, 4, 5, 6));
		expect(rows).toHaveBeenCalledTimes(1);
		tell({ type: 'view', id: null });
		expect(device.onView).toHaveBeenLastCalledWith(null);
		await device.stopRx();
		expect(socket.send).not.toHaveBeenCalled();
		expect(device.gainControls).toEqual([]);
	});

	it('only asks for the viewer role away from this computer, and then connects to the same server', async () => {
		const fetch = vi.fn(() => Promise.resolve({ json: () => Promise.resolve({ viewer: true }) }));
		vi.stubGlobal('fetch', fetch);
		await detectViewer({ protocol: 'http:', hostname: '127.0.0.1' });
		await detectViewer({ protocol: 'https:', hostname: 'example.org' });
		expect(fetch).not.toHaveBeenCalled();
		await detectViewer({ protocol: 'http:', hostname: '192.168.1.5' });
		expect(isViewer()).toBe(true);
		vi.stubGlobal('location', { search: '', host: '192.168.1.5:8075', protocol: 'http:', hostname: '192.168.1.5' });
		expect(birriaBridgeUrl()).toBe('ws://192.168.1.5:8075');
	});
});
