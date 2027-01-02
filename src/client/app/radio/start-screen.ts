import { defineComponent, inject } from 'vue';
import type { AppInstance } from '@/app/core/receiver.types';
import { UiButton } from '@/ui';

/** Covers the empty plot until a receiver is connected: what to do first, and why the last connection ended. */
export default defineComponent({
	name: 'StartScreen',
	components: { UiButton },
	template: `<div class="start-stage"><div class="start-wordmark" aria-hidden="true"><span>Brow</span>SDR</div><section class="start-screen" aria-label="Connect a receiver">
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
		<UiButton variant="device" @click="receiver.showRemoteConnectDialog = true">
			<span class="device-picker-name">Someone else's receiver</span>
			<span class="device-picker-meta">Over the internet, with a link they share.</span>
		</UiButton>
	</section></div>`,
	setup() {
		const receiver = inject<AppInstance>('receiver');
		if (!receiver) throw new Error('StartScreen requires a receiver');
		return { receiver };
	},
});
