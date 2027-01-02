import type { Colour, WaterfallPalette } from './types';

function colours(hex: string): Colour[] {
	return hex
		.trim()
		.split(/\s+/)
		.map((value) => [0, 2, 4].map((at) => parseInt(value.slice(at, at + 2), 16)) as Colour);
}

/** The colours to choose from for the waterfall; the first is the default. */
export const WATERFALL_PALETTES: WaterfallPalette[] = [
	{
		// The matplotlib colour map (CC0).
		id: 'inferno',
		label: 'Inferno',
		tone: [154, 79, 196],
		colours: colours(`
			000004 040312 0b0724 160b39 230c4c 310a5c 3e0966 4d0d6c 5a116e 67166e 741a6e 801f6c 8f2469 9b2964 a82e5f b43359
			c13a50 cc4248 d74b3f e05536 e9612b ef6e21 f57b17 f8890c fb9706 fca80d fbb81d f9c72f f6d746 f2e865 f3f586 fcffa4
		`),
	},
	{
		// BrowSDR's own colours before this style.
		id: 'blue',
		label: 'Blue',
		tone: [30, 144, 255],
		colours: colours(`
			000020 000030 000050 000091 1e90ff ffffff ffff00 fe6d16 fe6d16 ff0000 ff0000 c60000 9f0000 750000 4a0000
		`),
	},
	{
		// Google's rainbow (Apache-2.0).
		id: 'turbo',
		label: 'Turbo',
		tone: [40, 187, 236],
		colours: colours(`
			30123b 392a73 4040a2 4559cb 476ee6 4682f8 4196ff 33adf7 25c0e7 1ad2d2 18e0bd 22ebaa 3cf58e 59fb73 79fe59 96fe44
			affa37 c3f134 d7e535 e7d739 f5c53a fcb336 fe9e2f fc8725 f76f1a ed5510 e2430a d43305 c32503 ac1701 950d01 7a0403
		`),
	},
	{
		// The matplotlib colour map (CC0). Made to read the same with colour blindness.
		id: 'viridis',
		label: 'Viridis',
		tone: [42, 160, 140],
		colours: colours('440154 481a6c 472f7d 414487 39568c 31688e 2a788e 23888e 1f988b 22a884 35b779 54c568 7ad151 a5db36 d2e21b fde725'),
	},
	{
		// The cool counterpart of Inferno: one family of hues, always getting lighter.
		id: 'ice',
		label: 'Ice',
		tone: [64, 160, 232],
		colours: colours('02040c 06102a 0a1f50 0d3480 1250b0 1a72d2 2f96e6 52b8f0 80d6f6 b4ecfa e0f8fd ffffff'),
	},
	{
		// Only lightness, no hue: nothing looks stronger than it is, and it prints well.
		id: 'grey',
		label: 'Greyscale',
		tone: [150, 150, 160],
		colours: Array.from({ length: 32 }, (_, step) => Array(3).fill(Math.round((step / 31) * 255)) as Colour),
	},
];

export const DEFAULT_PALETTE = WATERFALL_PALETTES[0];

/** The palette with this id, or the default when there is none. */
export function waterfallPalette(id: string): WaterfallPalette {
	return WATERFALL_PALETTES.find((palette) => palette.id === id) ?? DEFAULT_PALETTE;
}
