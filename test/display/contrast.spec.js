import { describe, expect, it } from 'vitest';
import { displayRange, validContrastRange } from '@/display/contrast';

describe('waterfall contrast', () => {
	it('retains manual bounds when automatic contrast is disabled', () => {
		const display = { minDB: -110, maxDB: -55 };
		expect(displayRange(display)).toEqual({ minDB: -110, maxDB: -55 });
		expect(display).toEqual({ minDB: -110, maxDB: -55 });
	});
	it('keeps invalid or crossing ranges finite and ordered', () => {
		for (const pair of [
			[-50, -100],
			[NaN, Infinity],
			[0, 0],
		]) {
			const range = validContrastRange(...pair);
			expect(Number.isFinite(range.minDB + range.maxDB)).toBe(true);
			expect(range.maxDB).toBeGreaterThan(range.minDB);
		}
	});
});
