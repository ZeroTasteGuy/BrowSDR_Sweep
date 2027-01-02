import { expect, it, vi } from 'vitest';
import { drawTrace } from '@/app/display/spectrum-trace';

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

it('follows the palette with one colour, unless red is picked', () => {
	const middle = (style, palette) => draw(style, palette).gradients[0][1][1];
	expect(middle('tone', 'blue')).toBe('rgba(30, 144, 255, 0.75)');
	expect(middle('red', 'blue')).toBe('rgba(239, 91, 91, 0.75)');
});
