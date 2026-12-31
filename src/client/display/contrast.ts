import type { DisplayState } from '@/app/display/types';
import type { ContrastRange } from './contrast.types';

export function validContrastRange(minDB: number, maxDB: number): ContrastRange {
	const min = Number.isFinite(minDB) ? Math.max(-200, Math.min(-1, minDB)) : -118;
	const max = Number.isFinite(maxDB) ? Math.max(min + 1, Math.min(0, maxDB)) : Math.max(min + 1, -48);
	return { minDB: min, maxDB: max };
}

export function displayRange(display: DisplayState): ContrastRange {
	return validContrastRange(display.minDB, display.maxDB);
}
