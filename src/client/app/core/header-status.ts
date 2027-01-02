import { computed, defineComponent, inject } from 'vue';
import type { AppInstance } from '@/app/core/receiver.types';
import type { Pill } from '@/app/core/types';
import { usbPill } from '@/app/radio/stick-connection';

function sharePills(receiver: AppInstance): Pill[] {
	if (receiver.viewer) return [{ id: 'share', text: 'watching', tone: 'warn', title: 'You see what the computer with the stick receives' }];
	if (!receiver.share?.on) return [];
	const { viewers } = receiver.share;
	const title = 'Everyone on your local network can watch. Switch it off under Source, Sharing.';
	return [{ id: 'share', text: viewers ? `shared · ${viewers}` : 'shared', tone: 'warn', title }];
}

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
			const list: Pill[] = [];
			list.push(...sharePills(r));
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
