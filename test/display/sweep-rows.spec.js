import { describe, expect, it, vi } from 'vitest';
import { SweepRowBatcher, sweepRowFactor } from '@/display/sweep-rows';
import { canvasMethods } from '@/app/display/canvas';

/** A batcher whose page answers only when told to. */
function setup(bins) {
	const batches = [];
	let drawn;
	const batcher = new SweepRowBatcher(
		bins,
		(trace, rows, count) => {
			batches.push({ trace: [...trace], rows: [...rows], count });
			return new Promise((resolve) => (drawn = resolve));
		},
		() => 60,
	);
	return { batcher, batches, draw: async () => (drawn(), await new Promise((resolve) => setTimeout(resolve))) };
}

describe('sweep rows for the page', () => {
	it('sends every sweep as its own row and waits for the page to draw', async () => {
		const { batcher, batches, draw } = setup(2);
		batcher.push(new Float32Array([1, 2]), 0);
		batcher.push(new Float32Array([3, 4]), 20);
		batcher.push(new Float32Array([5, 6]), 40);
		expect(batches).toEqual([{ trace: [1, 2], rows: [1, 2], count: 1 }]);
		await draw();
		batcher.push(new Float32Array([7, 8]), 60);
		expect(batches[1]).toEqual({ trace: [7, 8], rows: [3, 4, 5, 6, 7, 8], count: 3 });
	});

	it('sends no more often than the display draws', async () => {
		const { batcher, batches, draw } = setup(1);
		for (let ms = 0; ms < 1000; ms++) {
			batcher.push(new Float32Array([ms]), ms);
			if (batches.length) await draw();
		}
		expect(batches.length).toBeGreaterThanOrEqual(58);
		expect(batches.length).toBeLessThanOrEqual(61);
	});

	it('keeps a burst in the newest row when a stalled page fills the buffer', async () => {
		const { batcher, batches, draw } = setup(1);
		batcher.push(new Float32Array([-90]), 0);
		for (let i = 1; i <= 200; i++) batcher.push(new Float32Array([i === 150 ? -20 : -90]), i * 20);
		await draw();
		batcher.push(new Float32Array([-90]), 5000);
		expect(batches[1].count).toBe(64);
		expect(batches[1].rows.at(-1)).toBe(-20);
	});
});

describe('drawing sweep rows', () => {
	it('draws the trace and each row, and drops a batch from an earlier range', async () => {
		vi.stubGlobal('requestAnimationFrame', (draw) => draw());
		const plan = { binCount: 2 };
		const app = { running: true, sweep: { active: true, plan }, drawSpectrum: vi.fn() };
		const trace = new Float32Array([-50, -40]);
		await canvasMethods.drawSweepRows.call(app, trace, new Float32Array([-90, -40, -50, -90]), 2, plan);
		expect(app.drawSpectrum.mock.calls[0][0]).toBe(trace);
		expect(app.drawSpectrum.mock.calls[0][1].map((line) => [...line])).toEqual([
			[-90, -40],
			[-50, -90],
		]);
		await canvasMethods.drawSweepRows.call(app, trace, new Float32Array(4), 2, { binCount: 2 });
		expect(app.drawSpectrum).toHaveBeenCalledTimes(1);
		vi.unstubAllGlobals();
	});

	it('reduces wide sweeps to waterfall rows but keeps every bin in the trace', () => {
		expect(sweepRowFactor(6144)).toBe(1);
		const { batcher, batches } = setup(226304);
		const line = new Float32Array(226304).fill(-90);
		line[4001] = -20;
		batcher.push(line, 0);
		expect(batches[0].trace).toHaveLength(226304);
		expect(batches[0].rows).toHaveLength(56576);
		expect(batches[0].rows[1000]).toBe(-20);
	});
});
