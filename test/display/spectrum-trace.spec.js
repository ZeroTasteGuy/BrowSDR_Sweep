import { afterEach, describe, expect, it, vi } from 'vitest';
import { theme } from '@/app/core/theme';
import { COLOURS_VERSION, DEFAULT_COLOURS, drawTrace } from '@/app/display/spectrum-trace';
import { settingsMethods } from '@/app/radio/settings';

function draw(traceStyle, waterfallPalette = 'inferno') {
	const fills = [];
	const gradients = [];
	const ctx = {
		save() {},
		restore() {},
		beginPath() {},
		stroke() {},
		lineTo: vi.fn(),
		fill: vi.fn(),
		createLinearGradient() {
			const stops = [];
			gradients.push(stops);
			return { addColorStop: (at, colour) => stops.push([at, colour]) };
		},
		fillRect(...box) {
			fills.push([this.fillStyle, ...box]);
		},
	};
	drawTrace(ctx, 20, 100, [0, 1], { traceStyle, waterfallPalette });
	return { ctx, fills, gradients };
}

it('puts the strongest waterfall colour at the top and the weakest at the floor', () => {
	const stops = new Map(draw('height').gradients[0]);
	expect(stops.get(0)).toBe('rgba(252, 255, 164, 0.9)');
	expect(stops.get(1)).toBe('rgba(0, 0, 4, 0.9)');
});

it('fills each column with the waterfall colour of its own level', () => {
	const { ctx, fills } = draw('columns');
	expect(fills.map(([colour, x, y]) => [colour, x, y])).toEqual([
		['rgba(0, 0, 4, 1)', 0, 100],
		['rgba(252, 255, 164, 1)', 10, 0],
	]);
	expect(ctx.fill).not.toHaveBeenCalled();
});

it('keeps the waterfall colours on the white background of light mode', () => {
	const dark = draw('columns').fills;
	theme.value = 'light';
	expect(draw('columns').fills).toEqual(dark);
	theme.value = 'dark';
});

it('follows the palette with one colour, and can leave out the fill', () => {
	const tone = draw('tone', 'blue');
	expect(tone.gradients[0][1][1]).toBe('rgba(30, 144, 255, 0.75)');
	expect(tone.ctx.fill).toHaveBeenCalledOnce();
	expect(draw('line').ctx.fill).not.toHaveBeenCalled();
});

describe('saved colours', () => {
	afterEach(() => vi.unstubAllGlobals());

	function load(saved) {
		vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(saved) });
		const app = { radio: { fftSize: 65536 }, display: { ...DEFAULT_COLOURS, minDB: -90, maxDB: -30 }, sweep: undefined };
		settingsMethods.loadSetting.call(app);
		return app.display;
	}
	const display = { waterfallPalette: 'blue', traceStyle: 'tone' };

	it('gives way to the new defaults once', () => {
		expect(load({ display })).toMatchObject({ waterfallPalette: 'inferno', traceStyle: 'columns' });
	});

	it('keeps choices made since, except those that are gone', () => {
		expect(load({ display, coloursVersion: COLOURS_VERSION })).toMatchObject(display);
		const gone = { ...display, waterfallPalette: 'fire', traceStyle: 'red' };
		expect(load({ display: gone, coloursVersion: COLOURS_VERSION })).toMatchObject({ waterfallPalette: 'inferno', traceStyle: 'columns' });
	});
});
