import { computed, defineComponent, inject } from 'vue';
import * as Comlink from 'comlink';
import type { AppInstance } from '@/app/core/receiver.types';
import type { StickStatus } from '@/radio/types';
import { UiFormRow, UiPanel, UiSelect } from '@/ui';

/** USB 3 starts here; slower connections can't carry the stick's samples. */
const USB3_MBPS = 5000;
/** One sample is 4 bytes on USB. */
const BITS_PER_SAMPLE = 32;

function speedText(mbps: number) {
	return mbps >= 1000 ? `${Number((mbps / 1000).toFixed(1))} Gbit/s` : `${Math.round(mbps)} Mbit/s`;
}

/** "USB 3", or "" when the bridge can't tell. */
function usbName({ usbMbps }: StickStatus) {
	if (!usbMbps) return '';
	if (usbMbps >= USB3_MBPS) return 'USB 3';
	return usbMbps >= 480 ? 'USB 2' : 'USB 1';
}

/** The connection in words, such as "USB 3 (5 Gbit/s), through a hub". */
export function usbText(stick: StickStatus) {
	if (!stick.usbMbps) return 'Unknown';
	const hub = stick.hub ? ', through a hub' : stick.hub === false ? ', no hub' : '';
	return `${usbName(stick)} (${speedText(stick.usbMbps)})${hub}`;
}

export function usbTooSlow({ usbMbps }: StickStatus) {
	return !!usbMbps && usbMbps < USB3_MBPS;
}

/** The connection for the header; nothing when it isn't known. */
export function usbPill({ connected, stick }: AppInstance) {
	if (!connected || !stick || !usbName(stick)) return [];
	const title = `Stick connected by ${usbText(stick)}, running at ${stick.rate / 1e6} MSPS`;
	return [{ id: 'usb', text: usbName(stick), tone: usbTooSlow(stick) ? 'bad' : 'good', title }];
}

/** What to do about the connection, or what the chosen speed means. */
export function stickHint(stick: StickStatus) {
	if (usbTooSlow(stick)) return 'Too slow for the stick. Plug it in again quickly and fully, or use a USB 3 port.';
	const fast = stick.rate > 40e6;
	if (fast && stick.restarts > 0)
		return stick.hub
			? 'The stick dropped out at this speed. Plug it straight into the PC, or choose 40 MSPS.'
			: 'The stick dropped out at this speed. Try another USB 3 port, or choose 40 MSPS.';
	return `Needs up to ${speedText((stick.rate * BITS_PER_SAMPLE) / 1e6)} over USB. ${fast ? 'Sweeps faster, but drops out more easily.' : 'Steadier, but sweeps slower, and Normal switches between two halves of its view.'}`;
}

export const stickMethods = {
	/** Before reception starts: follow the stick's state, and ask for the speed picked earlier. */
	async watchStick(this: AppInstance) {
		this.stick = null;
		await this.backend.setStickCallback(
			Comlink.proxy((status: StickStatus) => {
				this.stick = status;
				// Something just changed: the last sweep rate belongs to the time before.
				if (status.receivedMbps === null) this.sweep.rate = 0;
			}),
		);
		if (this.stickRate) await this.backend.setStickRate(this.stickRate);
	},
	/** The bridge restarts the stick and carries on by itself with what was on show. */
	async applyStickRate(this: AppInstance, rate: number) {
		if (!this.stick?.rates.includes(rate) || rate === this.stick.rate) return;
		this.stickRate = rate;
		this.saveSetting();
		this.stick = { ...this.stick, rate, restarts: 0, receivedMbps: null };
		this.sweep.rate = 0;
		this.showMsg(`Switching the stick to ${rate / 1e6} MSPS`);
		await this.backend.setStickRate(rate);
		// After too many dropouts the bridge has given up until it is asked again.
		if (this.running && this.receptionStalled) await this.restartReception();
	},
};

/** The Wi-Fi stick's speed to choose, and how it is connected. Bridges that don't report it show nothing. */
export default defineComponent({
	name: 'StickConnection',
	components: { UiFormRow, UiPanel, UiSelect },
	template: `<UiPanel v-if="stick" label="Stick speed and USB" class="radio-advanced stick-connection" v-model:collapsed="receiver.collapsedPanels.stick">
		<UiFormRow label="Speed">
			<UiSelect :model-value="stick.rate" @update:model-value="receiver.applyStickRate(Number($event))" aria-label="Stick speed" title="Samples per second the stick sends. Changing it restarts the stick, which takes a second or two.">
				<option v-for="rate in stick.rates" :key="rate" :value="rate">{{ rate / 1e6 }} MSPS</option>
			</UiSelect>
		</UiFormRow>
		<dl class="stick-facts">
			<dt>Connected</dt><dd :class="{ 'stick-bad': tooSlow }" title="What the stick and the PC agreed on. A hub can also be one built into the PC.">{{ usb }}</dd>
			<dt>Receiving</dt><dd title="Measured over the last second. In Sweep it is lower, because the stick pauses at every frequency change.">{{ received }}</dd>
			<dt>Dropouts</dt><dd title="How often the stick had to be restarted since this speed was set">{{ stick.restarts }}</dd>
		</dl>
		<p class="sweep-note" role="status">{{ hint }}</p>
	</UiPanel>`,
	setup() {
		const receiver = inject<AppInstance>('receiver');
		if (!receiver) throw new Error('StickConnection requires a receiver');
		const stick = computed(() => (receiver.connected && receiver.deviceCapabilities?.deviceType === 'birria' ? receiver.stick : null));
		return {
			receiver,
			stick,
			usb: computed(() => stick.value && usbText(stick.value)),
			tooSlow: computed(() => !!stick.value && usbTooSlow(stick.value)),
			received: computed(() => (stick.value?.receivedMbps ? speedText(stick.value.receivedMbps) : '–')),
			hint: computed(() => stick.value && stickHint(stick.value)),
		};
	},
});
