import { defineComponent, inject } from 'vue';
import type { AppInstance } from '@/app/core/receiver.types';
import { UiButton } from '@/ui';

/** Covers the empty plot until a receiver is connected: what to do first, and why the last connection ended. */
export default defineComponent({
	name: 'StartScreen',
	components: { UiButton },
	template: `<div class="start-stage"><div class="start-wordmark" aria-hidden="true"><span>Brow</span>SDR</div><section v-if="receiver.viewer" class="start-screen" aria-label="Shared view">
		<h2>Waiting for the shared view</h2>
		<p>{{ receiver.connectProblem || 'Connecting to the computer with the stick.' }} The picture starts by itself.</p>
	</section><section v-else class="start-screen" aria-label="Connect a receiver">
		<h2>Connect a receiver</h2>
		<p v-if="receiver.connectProblem" class="start-problem" role="alert">{{ receiver.connectProblem }}</p>
		<UiButton variant="device" @click="receiver.connectBirria()">
			<span class="device-picker-name">Wi-Fi stick</span>
			<span class="device-picker-meta">MT7921AU. BirriaSweep must be running on this computer.</span>
		</UiButton>
		<UiButton variant="device" @click="receiver.connect()">
			<span class="device-picker-name">HackRF or another USB SDR</span>
			<span class="device-picker-meta">Plugged into this device. Needs Chrome or Edge.</span>
		</UiButton>
	</section></div>`,
	setup() {
		const receiver = inject<AppInstance>('receiver');
		if (!receiver) throw new Error('StartScreen requires a receiver');
		return { receiver };
	},
});
