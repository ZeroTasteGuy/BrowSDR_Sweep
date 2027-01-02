import { ref } from 'vue';
import type { Theme } from './types';

const STORAGE_KEY = 'browsdr-theme';

/** The theme the page shows now. */
export const theme = ref<Theme>('dark');

function applyTheme(next: Theme) {
	theme.value = next;
	document.documentElement.dataset.theme = next;
	document.querySelector('meta[name="theme-color"]')?.setAttribute('content', next === 'light' ? '#f5f5f6' : '#141416');
}

/** Dark unless the user picked light before. Call before the page is drawn, so it doesn't flash. */
export function restoreTheme(): void {
	applyTheme(localStorage.getItem(STORAGE_KEY) === 'light' ? 'light' : 'dark');
}

export function toggleTheme(): void {
	const next = theme.value === 'light' ? 'dark' : 'light';
	localStorage.setItem(STORAGE_KEY, next);
	applyTheme(next);
}
