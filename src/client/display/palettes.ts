import type { Colour, WaterfallPalette } from './types';
import { convertDecibelToRGB } from './utils';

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
		reversed: colours('ffffff ffffff fdf3c0 fbc04a f5842a d8453a a12a62 611a72 2a0c50 08041a'),
	},
	{
		// BrowSDR's own colours before this style.
		id: 'blue',
		label: 'Blue',
		tone: [30, 144, 255],
		colours: colours(`
			000020 000030 000050 000091 1e90ff ffffff ffff00 fe6d16 fe6d16 ff0000 ff0000 c60000 9f0000 750000 4a0000
		`),
		// Its own white in the middle would read as noise on a white page.
		onWhite: colours('ffffff ffffff a9d2ff 1e78f0 10308c ffd000 fe6d16 ff0000 b00000 5a0000'),
		reversed: colours('ffffff ffffff cfe6ff 6bb4ff 1e78f0 1a3fc0 7a1a9a b80f30 6a0010 200004'),
	},
	{
		// Black, red, yellow, white, with more steps between weak levels than the usual Fire.
		id: 'fire',
		label: 'Fire, brighter',
		tone: [255, 90, 0],
		colours: colours(`
			000000 0a0000 140000 200000 2a0000 870000 e00100 e40c00 e81700 ec2100 ef2c00 f33600 f74200 fa4d00 fe5700 ff7800
			ffa600 ffc604 ffce12 ffd71f ffe02f ffe83c fff04a fff25d fff371 fff587 fff79b fff8ae fffac2 fffcd8 fffdeb ffffff
		`),
		// Ends in gold: pale yellow would vanish on white.
		onWhite: colours('ffffff ffffff ffc9bd f5391a ff5a00 ff8a00 ffc400 ffd91f'),
		reversed: colours('ffffff ffffff fff0a0 ffc832 ff8a10 f04a00 c01000 800000 400000 100000'),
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
		reversed: colours('ffffff ffffff e8f58a 9be04a 35c47a 1a9aa8 2468d0 3a35a8 30155a 12041e'),
	},
	{
		// The matplotlib colour map (CC0). Made to read the same with colour blindness.
		id: 'viridis',
		label: 'Viridis',
		tone: [42, 160, 140],
		colours: colours('440154 481a6c 472f7d 414487 39568c 31688e 2a788e 23888e 1f988b 22a884 35b779 54c568 7ad151 a5db36 d2e21b fde725'),
		reversed: colours('ffffff ffffff f0f0a8 a5db36 54c568 22a884 23888e 31688e 414487 440154 1a0022'),
	},
	{
		// The cool counterpart of Inferno: one family of hues, always getting lighter.
		id: 'ice',
		label: 'Ice',
		tone: [64, 160, 232],
		colours: colours('02040c 06102a 0a1f50 0d3480 1250b0 1a72d2 2f96e6 52b8f0 80d6f6 b4ecfa e0f8fd ffffff'),
		// White would vanish on white, so this one darkens instead.
		onWhite: colours('ffffff ffffff c4e8fa 72c0ee 3096e0 1a6cc8 124a9c 0c2f6c 061636'),
		reversed: colours('ffffff ffffff c4e8fa 72c0ee 3096e0 1a6cc8 124a9c 0c2f6c 061636'),
	},
	{
		// Only lightness, no hue: nothing looks stronger than it is, and it prints well.
		id: 'grey',
		label: 'Greyscale',
		tone: [150, 150, 160],
		colours: Array.from({ length: 32 }, (_, step) => Array(3).fill(Math.round((step / 31) * 255)) as Colour),
		onWhite: colours('ffffff ffffff d6d6d6 b0b0b0 8a8a8a 666666 444444 222222 000000'),
		reversed: colours('ffffff ffffff d6d6d6 b0b0b0 8a8a8a 666666 444444 222222 000000'),
	},
];

export const DEFAULT_PALETTE = WATERFALL_PALETTES[0];

/** The palette with this id, or the default when there is none. */
export function waterfallPalette(id: string): WaterfallPalette {
	return WATERFALL_PALETTES.find((palette) => palette.id === id) ?? DEFAULT_PALETTE;
}

/** Levels below the first are white, as the noise is; from the second on the palette takes over. */
const WHITE_UNTIL = 0.13;
const PALETTE_FROM = 0.3;
/** Stops short of the palettes' palest colours, which would vanish on white. */
const PALETTE_TO = 0.82;
const WHITE_STEPS = 64;

/** The palette for a white background: weak levels fade to white instead of to black. */
export function onWhite({ colours: palette, onWhite: own }: WaterfallPalette): Colour[] {
	if (own) return own;
	const at = (level: number) => {
		const { r, g, b } = convertDecibelToRGB(level, 0, 1, palette);
		return [r, g, b] as Colour;
	};
	const first = at(PALETTE_FROM);
	return Array.from({ length: WHITE_STEPS }, (_, step) => {
		const level = step / (WHITE_STEPS - 1);
		if (level >= PALETTE_FROM) return at(PALETTE_FROM + ((level - PALETTE_FROM) / (1 - PALETTE_FROM)) * (PALETTE_TO - PALETTE_FROM));
		const amount = Math.max(0, (level - WHITE_UNTIL) / (PALETTE_FROM - WHITE_UNTIL));
		return first.map((value) => Math.round(255 + (value - 255) * amount)) as Colour;
	});
}
