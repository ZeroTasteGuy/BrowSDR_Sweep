import { describe, expect, it } from 'vitest';
import { DEFAULT_PALETTE, WATERFALL_PALETTES, waterfallPalette } from '@/display/palettes';
import { convertDecibelToRGB } from '@/display/utils';

describe('waterfall palettes', () => {
	it('finds a palette by id and falls back to the default', () => {
		expect(waterfallPalette('blue').label).toBe('Blue (original)');
		expect(waterfallPalette('gone')).toBe(DEFAULT_PALETTE);
	});

	it.each(WATERFALL_PALETTES)('$id has valid colours that reach from dark to its last one', ({ colours }) => {
		expect(colours.length).toBeGreaterThan(1);
		for (const value of colours.flat()) expect(value >= 0 && value <= 255).toBe(true);
		const rgb = (level) => Object.values(convertDecibelToRGB(level, 0, 1, colours));
		expect(rgb(0)).toEqual(colours[0]);
		expect(rgb(1)).toEqual(colours.at(-1));
	});
});
