import * as Comlink from 'comlink';
import { FFT } from '@/worker/runtime/wasm-init';
import type { Backend } from '@/worker/runtime/backend';
import type { SweepRowsCallback } from '@/worker/runtime/callbacks.types';
import { SweepAssembler, sweepWindow } from '@/devices/hackrf/sweep';
import type { SweepPlan } from '@/devices/hackrf/types';
import { BirriaSweepAssembler, planDeviceSweep } from '@/devices/birria/sweep';
import { SweepRowBatcher } from '@/display/sweep-rows';
import type { SweepStreamOpts } from './types';
import { configureReceiveGains } from './usb-diagnostic';

/**
 * Firmware sweep: the HackRF retunes itself; each USB block is FFT'd with the existing WASM FFT
 * and stitched into one line covering the whole range. Every completed sweep reaches the page, several per message when they
 * come faster than it draws.
 */
export async function startSweepStream(
	backend: Backend,
	opts: SweepStreamOpts,
	rowsCallback: SweepRowsCallback,
	rateCallback: (sweepsPerSecond: number) => void,
): Promise<SweepPlan> {
	const { device } = backend;
	if (!device) throw new Error('No device connected');
	if (!device.startSweep) throw new Error('This device does not support sweep mode');
	const plan = planDeviceSweep(device.deviceType, opts);
	const generation = ++backend._streamGeneration;
	backend._tuningOffsetHz = 0;

	backend._disposeSpectrum?.();
	// The BirriaSDR bridge sends finished spectra; only the HackRF needs the WASM FFT.
	const birria = device.deviceType === 'birria';
	const fft = birria ? null : new FFT(plan.fftSize, sweepWindow(plan.fftSize));
	backend._disposeSpectrum = () => fft?.free();

	let rateStart = performance.now();
	let rateSweeps = 0;
	let deviceCounts = false;
	device.onSweepRate = (sweepsPerSecond) => {
		deviceCounts = true;
		if (backend._streamGeneration === generation) rateCallback(sweepsPerSecond);
	};
	const batcher = new SweepRowBatcher(
		plan.binCount,
		(trace, rows, count) => rowsCallback(Comlink.transfer(trace, [trace.buffer]), Comlink.transfer(rows, [rows.buffer]), count),
		() => backend._spectrumFps,
	);
	const onSweep = (line: Float32Array) => {
		const now = performance.now();
		rateSweeps++;
		if (now - rateStart >= 1000) {
			if (!deviceCounts) rateCallback((rateSweeps * 1000) / (now - rateStart));
			rateStart = now;
			rateSweeps = 0;
		}
		batcher.push(line, now);
	};
	const assembler = fft ? new SweepAssembler(plan, fft, onSweep) : new BirriaSweepAssembler(plan, onSweep);

	await configureReceiveGains(device, opts.gains);
	await device.startSweep(plan, (data) => {
		if (backend._streamGeneration === generation) assembler.push(data);
	});
	return plan;
}
