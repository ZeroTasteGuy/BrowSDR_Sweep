export interface RGB {
	r: number;
	g: number;
	b: number;
}

export interface WaterfallLevel {
	offset: number;
	bins: number;
	scale: number;
}

export interface SweepPreset {
	id: string;
	label: string;
	startMHz: number;
	stopMHz: number;
}

export interface FpvBand {
	id: string;
	name: string;
	/** Channel centre frequencies in MHz. */
	channels: number[];
	/** Channel names, when they aren't simply the band id and channel number (as in mixed sets like IMD6C). */
	labels?: string[];
}

export interface SweepAxis {
	startMHz: number;
	binWidthHz: number;
}

export interface SweepPeak {
	freqMHz: number;
	db: number;
}

/** A linked shader program with its uniform locations, looked up once. */
export interface WaterfallProgram {
	program: WebGLProgram;
	uniforms: Map<string, WebGLUniformLocation | null>;
}

export type Colour = [number, number, number];

export interface WaterfallPalette {
	id: string;
	label: string;
	/** One colour that goes with the others, for the spectrum curve. */
	tone: Colour;
	/** Evenly spaced colours, from the noise floor to the strongest signal. */
	colours: Colour[];
	/** For a white background, when fading the noise to white isn't enough. */
	onWhite?: Colour[];
	/** For a light page: from white, getting darker as the signal gets stronger. */
	reversed: Colour[];
}
