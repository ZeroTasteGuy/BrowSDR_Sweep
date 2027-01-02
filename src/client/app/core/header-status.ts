import { computed, defineComponent, inject } from 'vue';
import type { AppInstance } from '@/app/core/receiver.types';
import { usbPill } from '@/app/radio/stick-connection';

/** Small status pills on the right of the header: device, reception, sweep rate and gain. */
export default defineComponent({
	name: 'HeaderStatus',
	template: `<div class="status-pills">
		<span v-for="pill in pills" :key="pill.id" class="pill" :class="pill.tone" :title="pill.title">{{ pill.text }}</span>
	</div>`,
	setup() {
		const receiver = inject<AppInstance>('receiver');
		if (!receiver) throw new Error('HeaderStatus requires a receiver');
		const pills = computed(() => {
			const r = receiver;
			const list: Array<{ id: string; text: string; tone: string; title: string }> = [];
			if (r.remoteMode !== 'none')
				list.push({ id: 'remote', text: r.remoteMode === 'host' ? 'sharing' : 'remote', tone: 'warn', title: r.remoteStatus || 'Remote' });
			if (!r.connected) list.push({ id: 'device', text: 'no SDR', tone: 'bad', title: 'Add an SDR from the Source section' });
			else list.push({ id: 'device', text: r.info.boardName || 'SDR', tone: 'good pill-device', title: 'Connected device' });
			if (r.connected) {
				list.push(
					r.running && r.receptionStalled
						? {
								id: 'state',
								text: 'no data',
								tone: 'bad',
								title: 'The device has stopped sending. The picture goes on by itself once data arrives again.',
							}
						: r.running
							? { id: 'state', text: 'receiving', tone: 'good', title: 'Reception is running' }
							: { id: 'state', text: 'stopped', tone: '', title: 'Press play to start reception' },
				);
			}
			list.push(...usbPill(r));
			if (r.sweep.active && r.running && !r.receptionStalled)
				list.push({
					id: 'sweep',
					text: r.sweepRateText(),
					tone: 'good',
					title: r.sweepMode() ? 'How often the whole range is scanned' : 'New waterfall lines per second',
				});
			if (r.autoGain.enabled && r.connected && r.autoGainSupported()) {
				const overload = r.autoGain.overload;
				list.push({
					id: 'gain',
					text: overload ? 'overload' : 'auto gain',
					tone: overload ? 'bad' : 'good',
					title: r.autoGain.status || 'Auto gain on',
				});
			}
			return list;
		});
		return { pills };
	},
});
