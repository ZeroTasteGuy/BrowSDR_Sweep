import { theme } from '@/app/core/theme';
import { onWhite, waterfallPalette } from '@/display/palettes';
import type { LightPlot, PlotLook } from './types';

/** What light mode can do with the spectrum and waterfall; the first is the default. */
export const LIGHT_PLOTS: Array<{ value: LightPlot; label: string }> = [
	{ value: 'curve', label: 'Curve only' },
	{ value: 'white', label: 'White' },
	{ value: 'reversed', label: 'Reversed' },
	{ value: 'dark', label: 'Stay dark' },
];

/** The colours to draw the spectrum and waterfall with, for the chosen palette and the current theme. */
export function plotLook(display: { waterfallPalette: string; lightPlot?: LightPlot }): PlotLook {
	const palette = waterfallPalette(display.waterfallPalette);
	const plot = theme.value === 'light' ? (display.lightPlot ?? 'curve') : 'dark';
	if (plot === 'dark') return { curveLight: false, waterfallLight: false, curve: palette.colours, waterfall: palette.colours };
	// Above a dark waterfall the curve keeps the waterfall's own colours, so the two match.
	if (plot === 'curve') return { curveLight: true, waterfallLight: false, curve: palette.colours, waterfall: palette.colours };
	const light = plot === 'reversed' ? palette.reversed : onWhite(palette);
	return { curveLight: true, waterfallLight: true, curve: light, waterfall: light };
}
