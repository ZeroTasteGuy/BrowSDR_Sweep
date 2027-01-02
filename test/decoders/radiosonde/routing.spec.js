import { afterEach, describe, expect, it, vi } from 'vitest';
import { routeLocalWorkerMessage } from '@/worker/streams/vfo-workers';
import { planSharedBands } from '@/worker/streams/channel-plan';

afterEach(() => vi.unstubAllGlobals());
const params = { freq: 403, mode: 'nfm', bandwidth: 12500, enabled: false, radiosonde: true };
const message = {
	type: 'radiosonde',
	freq: 403,
	status: { state: 'receiving', message: 'Listening', samples: 1000, frames: 1, syncs: 10, crcErrors: 0 },
	sondes: [
		{ id: 'V1234567', model: 'RS41', frame: 42, frequency: 403, lastSeen: 1000, messages: 1, latitude: -36, longitude: 174, trail: [] },
	],
};
describe('Radiosonde routing', () => {
	it('routes local telemetry and rejects old frequencies and removed workers', () => {
		const worker = {};
		const callback = vi.fn();
		const backend = { dspWorkers: [worker], vfoParams: [params] };
		const send = () => routeLocalWorkerMessage(backend, worker, message, null, null, null, null, null, null, null, callback);
		send();
		expect(callback).toHaveBeenCalledWith(0, 403, message);
		backend.vfoParams[0] = { ...params, freq: 404 };
		send();
		backend.dspWorkers = [];
		send();
		expect(callback).toHaveBeenCalledOnce();
	});

	it('retains muted channels in shared plans', () => {
		const plan = planSharedBands(10000000, 403, [params, { ...params, freq: 403.1 }, { ...params, freq: 403.2 }], true);
		expect(plan.bands.flatMap((band) => band.vfos)).toEqual([0, 1, 2]);
	});
});
