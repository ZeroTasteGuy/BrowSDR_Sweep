import type { Colour } from '@/display/types';

export interface ViewState {
	autoLockDisabled: boolean;
	zoomScale: number;
	zoomOffset: number;
	locked: boolean;
}

export interface DisplayState {
	spectrumFps: number;
	sharedChannelization: boolean;
	waterfallSmoothing: number;
	/** Id of one of WATERFALL_PALETTES. */
	waterfallPalette: string;
	traceStyle: TraceStyle;
	lightPlot: LightPlot;
	smoothingAxes: SmoothingAxes;
	spectrumSplit: number;
	minDB: number;
	maxDB: number;
	/** Set minDB and maxDB from the signal all the time. */
	autoLevels: boolean;
}

/** Drag-to-select in sweep mode; each handler returns true when it consumed the event. */
export interface SweepSelection {
	mouseDown(e: MouseEvent): boolean;
	mouseMove(e: MouseEvent): boolean;
	mouseUp(e: MouseEvent): boolean;
	cancel(): void;
	touchMove(e: TouchEvent, touchStartX: number, touchStartY: number): boolean;
	touchEnd(e: TouchEvent): boolean;
}

/** Which way waterfall smoothing averages: over time (vertical), across frequency (horizontal), or both. */
export type SmoothingAxes = 'time' | 'both' | 'frequency';

/** Colours of the spectrum curve: each column as in the waterfall, the palette by height, one colour that suits the palette, or no fill. */
export type TraceStyle = 'columns' | 'height' | 'tone' | 'line';

/** Ready-made colours of the spectrum curve for one height, palette and style. */
export interface TracePaint {
	line: CanvasGradient | string;
	fill: CanvasGradient;
	/** Colours by level, from the floor to the top. */
	levels: string[];
}

/** The plot in light mode: the palette on white, a palette that darkens with the level, only the curve light, or all dark. */
export type LightPlot = 'white' | 'reversed' | 'curve' | 'dark';

export interface PlotLook {
	curveLight: boolean;
	waterfallLight: boolean;
	curve: Colour[];
	waterfall: Colour[];
}
