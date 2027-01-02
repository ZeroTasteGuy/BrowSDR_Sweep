import { defineComponent, ref } from 'vue';
import { UiButton } from '@/ui';
import type { Theme } from './types';

const STORAGE_KEY = 'browsdr-theme';

function applyTheme(theme: Theme) {
	document.documentElement.dataset.theme = theme;
	document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f5f5f6' : '#141416');
}

/** Dark unless the user picked light before. Call before the page is drawn, so it doesn't flash. */
export function restoreTheme(): void {
	applyTheme(savedTheme());
}

function savedTheme(): Theme {
	return localStorage.getItem(STORAGE_KEY) === 'light' ? 'light' : 'dark';
}

/** The sun and moon button of maxd.ax. The spectrum and waterfall stay dark in both. */
export default defineComponent({
	name: 'ThemeToggle',
	components: { UiButton },
	template: `<UiButton variant="icon" @click="toggle" :title="label" :aria-label="label">
		<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<template v-if="theme === 'light'"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></template>
			<path v-else d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>
		</svg>
	</UiButton>`,
	setup() {
		const theme = ref<Theme>(savedTheme());
		return {
			theme,
			toggle() {
				theme.value = theme.value === 'light' ? 'dark' : 'light';
				localStorage.setItem(STORAGE_KEY, theme.value);
				applyTheme(theme.value);
			},
		};
	},
	computed: {
		label() {
			return this.theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode';
		},
	},
});
