import { describe, expect, it, vi } from 'vitest';
import { SweepRowBatcher } from '@/display/sweep-rows';
import { canvasMethods, sweepRenderSize } from '@/app/display/canvas';

/** A batcher whose page answers only when told to. */
function setup(bins) {
	const batches = [];
	let drawn;
	const batcher = new SweepRowBatcher(
		bins,
		(rows, count) => {
			batches.push({ rows: [...rows.slice(0, 256)], count });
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
		expect(batches).toEqual([{ rows: [1, 2], count: 1 }]);
		await draw();
		batcher.push(new Float32Array([7, 8]), 60);
		expect(batches[1]).toEqual({ rows: [3, 4, 5, 6, 7, 8], count: 3 });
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
	it('shows the peak of the batch as the trace and hands over each line', async () => {
		vi.stubGlobal('requestAnimationFrame', (draw) => draw());
		const plan = { binCount: 2 };
		const app = { running: true, sweep: { active: true, plan }, drawSpectrum: vi.fn() };
		await canvasMethods.drawSweepRows.call(app, new Float32Array([-90, -40, -50, -90]), 2, plan);
		const [trace, lines] = app.drawSpectrum.mock.calls[0];
		expect([...trace]).toEqual([-50, -40]);
		expect(lines.map((line) => [...line])).toEqual([
			[-90, -40],
			[-50, -90],
		]);
		await canvasMethods.drawSweepRows.call(app, new Float32Array(4), 2, { binCount: 2 });
		expect(app.drawSpectrum).toHaveBeenCalledTimes(1);
		vi.unstubAllGlobals();
	});

	it('gives the waterfall whole groups of bins', () => {
		expect(sweepRenderSize(6144)).toBe(6144);
		expect(sweepRenderSize(226304)).toBe(56576);
	});
});
