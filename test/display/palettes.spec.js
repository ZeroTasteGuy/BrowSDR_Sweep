import { afterEach, describe, expect, it } from 'vitest';
import { theme } from '@/app/core/theme';
import { plotLook } from '@/app/display/plot-look';
import { DEFAULT_PALETTE, WATERFALL_PALETTES, waterfallPalette } from '@/display/palettes';
import { convertDecibelToRGB } from '@/display/utils';

describe('waterfall palettes', () => {
	it('finds a palette by id and falls back to the default', () => {
		expect(waterfallPalette('blue').label).toBe('Blue');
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

const brightness = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

describe('plot look', () => {
	afterEach(() => (theme.value = 'dark'));

	it('ignores the light choice in dark mode', () => {
		const look = plotLook({ waterfallPalette: 'inferno', lightPlot: 'white' });
		expect(look).toMatchObject({ curveLight: false, waterfallLight: false, waterfall: WATERFALL_PALETTES[0].colours });
	});

	it('can lighten only the curve, or nothing', () => {
		theme.value = 'light';
		expect(plotLook({ waterfallPalette: 'inferno', lightPlot: 'curve' })).toMatchObject({ curveLight: true, waterfallLight: false });
		expect(plotLook({ waterfallPalette: 'inferno', lightPlot: 'dark' })).toMatchObject({ curveLight: false, waterfallLight: false });
	});

	it.each(WATERFALL_PALETTES)('$id colours the curve like the dark waterfall below it', ({ id, colours }) => {
		theme.value = 'light';
		const look = plotLook({ waterfallPalette: id, lightPlot: 'curve' });
		expect([look.curve, look.waterfall]).toEqual([colours, colours]);
	});

	it.each(WATERFALL_PALETTES)('$id shows noise as white, and its strongest signals never do', ({ id }) => {
		theme.value = 'light';
		for (const lightPlot of ['white', 'reversed']) {
			const { waterfall } = plotLook({ waterfallPalette: id, lightPlot });
			expect(waterfall[0]).toEqual([255, 255, 255]);
			expect(brightness(waterfall.at(-1))).toBeLessThan(235);
		}
	});

	it.each(WATERFALL_PALETTES)('$id reversed only gets darker', ({ reversed }) => {
		const levels = reversed.map(brightness);
		expect(levels).toEqual([...levels].sort((a, b) => b - a));
	});
});
