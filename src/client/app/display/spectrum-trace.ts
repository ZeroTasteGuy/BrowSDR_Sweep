import { DEFAULT_PALETTE, waterfallPalette } from '@/display/palettes';
import type { Colour, WaterfallPalette } from '@/display/types';
import { convertDecibelToRGB } from '@/display/utils';
import type { TracePaint, TraceStyle } from './types';

/** How the spectrum curve can be coloured; the first is the default. */
export const TRACE_STYLES: Array<{ value: TraceStyle; label: string }> = [
	{ value: 'tone', label: 'One colour' },
	{ value: 'height', label: 'By level' },
	{ value: 'columns', label: 'Like waterfall' },
	{ value: 'red', label: 'Red' },
];

/** The colours the page starts with. */
export const DEFAULT_COLOURS = { waterfallPalette: DEFAULT_PALETTE.id, traceStyle: TRACE_STYLES[0].value };

const STEPS = 64;
const RED: Colour = [239, 91, 91];

let cache: { ctx: CanvasRenderingContext2D; key: string; paint: TracePaint } | undefined;

const css = ([r, g, b]: Colour, alpha: number) => `rgba(${r}, ${g}, ${b}, ${alpha})`;
const towards = (from: Colour, to: number, amount: number) => from.map((value) => Math.round(value + (to - value) * amount)) as Colour;

function tracePaint(ctx: CanvasRenderingContext2D, h: number, palette: WaterfallPalette, style: TraceStyle): TracePaint {
	const key = [h, palette.id, style].join();
	if (cache?.ctx === ctx && cache.key === key) return cache.paint;
	const fill = ctx.createLinearGradient(0, 0, 0, h);
	const paint: TracePaint = { line: '', fill, levels: [] };
	if (style === 'tone' || style === 'red') {
		const tone = style === 'red' ? RED : palette.tone;
		fill.addColorStop(0, css(towards(tone, 255, 0.5), 0.85));
		fill.addColorStop(0.35, css(tone, 0.75));
		fill.addColorStop(1, css(towards(tone, 0, 0.6), 0.35));
		paint.line = css(towards(tone, 255, 0.78), 0.95);
	} else {
		const line = ctx.createLinearGradient(0, 0, 0, h);
		for (let step = 0; step <= STEPS; step++) {
			const level = step / STEPS;
			const { r, g, b } = convertDecibelToRGB(level, 0, 1, palette.colours);
			paint.levels.push(css([r, g, b], 1));
			fill.addColorStop(1 - level, css([r, g, b], 0.9));
			// Lighter than the fill, so the curve still shows where the palette is nearly black.
			line.addColorStop(1 - level, css(towards([r, g, b], 255, 0.5), 0.95));
		}
		paint.line = line;
	}
	cache = { ctx, key, paint };
	return paint;
}

/** Draw the spectrum curve. `levels` are evenly spaced across the width, from 0 at the floor to 1 at the top. */
export function drawTrace(
	ctx: CanvasRenderingContext2D,
	w: number,
	h: number,
	levels: ArrayLike<number>,
	display: { waterfallPalette: string; traceStyle: TraceStyle },
) {
	const paint = tracePaint(ctx, h, waterfallPalette(display.waterfallPalette), display.traceStyle);
	const step = w / levels.length;
	ctx.save();
	if (display.traceStyle === 'columns') {
		for (let i = 0; i < levels.length; i++) {
			ctx.fillStyle = paint.levels[Math.round(levels[i] * STEPS)];
			// A little wider than the step, so no gaps show between the columns.
			ctx.fillRect(i * step, h - h * levels[i], step + 0.5, h * levels[i]);
		}
	}
	ctx.beginPath();
	for (let i = 0; i < levels.length; i++) ctx.lineTo(i * step, h - h * levels[i]);
	ctx.strokeStyle = paint.line;
	ctx.lineWidth = 1;
	ctx.stroke();
	if (display.traceStyle !== 'columns') {
		ctx.lineTo(w, h);
		ctx.lineTo(0, h);
		ctx.fillStyle = paint.fill;
		ctx.fill();
	}
	ctx.restore();
}
