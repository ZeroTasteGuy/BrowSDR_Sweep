import { defineComponent, inject } from 'vue';
import type { AppInstance } from '@/app/core/receiver.types';
import { DEFAULT_SPECTRUM_RANGE } from '@/display/spectrum-range';
import { UiCheckbox, UiFormRow, UiSlider, UiButton } from '@/ui';

export default defineComponent({
	name: 'ContrastControls',
	components: { UiCheckbox, UiFormRow, UiSlider, UiButton },
	template: `<div class="contrast-controls">
		<UiFormRow class="contrast-buttons">
			<UiCheckbox v-model="receiver.display.autoLevels" label="Auto levels"
				title="Keep the strongest signal just below the top and the noise floor just above the bottom. Moving Top or Floor by hand switches this off. Does not change reception gains." />
			<UiButton variant="secondary" @click="resetContrast"
				title="Restore the original Top and Floor levels. Does not change reception gains.">Reset levels</UiButton>
		</UiFormRow>
		<UiFormRow><label>Waterfall Min</label>
			<UiSlider :model-value="receiver.display.minDB" @update:model-value="setMinimum"
				:min="-200" :max="-1"
				input-label="Waterfall minimum" :value-text="receiver.display.minDB.toFixed(0) + ' dB'" />
		</UiFormRow>
		<UiFormRow><label>Waterfall Max</label>
			<UiSlider :model-value="receiver.display.maxDB" @update:model-value="setMaximum"
				:min="-199" :max="0"
				input-label="Waterfall maximum" :value-text="receiver.display.maxDB.toFixed(0) + ' dB'" />
		</UiFormRow>
		<p class="rx-level-hint">Also set by Top and Floor right of the waterfall. They change the picture only, not the gains.</p>
	</div>`,
	setup() {
		const receiver = inject<AppInstance>('receiver');
		if (!receiver) throw new Error('ContrastControls requires a receiver');
		return {
			receiver,
			resetContrast() {
				Object.assign(receiver.display, DEFAULT_SPECTRUM_RANGE, { autoLevels: false });
			},
			setMinimum(value: number) {
				if (!Number.isFinite(value)) return;
				receiver.display.autoLevels = false;
				receiver.display.minDB = Math.max(-200, Math.min(value, receiver.display.maxDB - 1));
			},
			setMaximum(value: number) {
				if (!Number.isFinite(value)) return;
				receiver.display.autoLevels = false;
				receiver.display.maxDB = Math.min(0, Math.max(value, receiver.display.minDB + 1));
			},
		};
	},
});
