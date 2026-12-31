import { afterEach, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { ReceiverView } from '../helpers/receiver-view';

const stick = { deviceType: 'birria', sampleRates: [40000000], gainControls: [] };

afterEach(() => vi.useRealTimers());

it('offers the ways to connect, says why the last connection ended, and goes away once connected', async () => {
	const wrapper = mount(ReceiverView, { shallow: false });
	const screen = wrapper.get('.start-screen');
	expect(screen.findAll('button')).toHaveLength(3);
	expect(screen.find('[role=alert]').exists()).toBe(false);
	await wrapper.setData({ connectProblem: 'BirriaSweep is not running.' });
	expect(screen.get('[role=alert]').text()).toBe('BirriaSweep is not running.');
	await wrapper.setData({ connected: true, deviceCapabilities: stick });
	expect(wrapper.find('.start-screen').exists()).toBe(false);
	wrapper.unmount();
});

it('switches between Normal and Sweep, and a bookmark goes back to Normal', async () => {
	const wrapper = mount(ReceiverView);
	await wrapper.setData({ showVfos: false, connected: true, deviceCapabilities: stick });
	const mode = (label: string) => wrapper.findAll('.view-mode button').find((button) => button.text() === label)!;
	expect(mode('Normal').attributes('aria-pressed')).toBe('true');
	expect(wrapper.vm.sweepRateText()).toBe('0.0 lines/s');
	await mode('Sweep').trigger('click');
	expect(wrapper.vm.sweep.enabled).toBe(true);
	expect(wrapper.vm.sweepRateText()).toBe('0.0 sweeps/s');
	await wrapper.setData({ bookmarks: [{ id: 'a', name: 'R1', type: 'group', centerFreq: 5658, vfos: [] }] });
	await wrapper.vm.jumpToBookmark(0);
	expect(wrapper.vm.sweep.enabled).toBe(false);
	expect(wrapper.vm.radio.centerFreq).toBe(5658);
	wrapper.unmount();
});

it("keeps a newer message up when an older one's time is over", () => {
	vi.useFakeTimers();
	const wrapper = mount(ReceiverView);
	wrapper.vm.showMsg('first');
	vi.advanceTimersByTime(2000);
	wrapper.vm.showMsg('second');
	vi.advanceTimersByTime(2000);
	expect(wrapper.vm.snackbar).toEqual({ show: true, message: 'second' });
	vi.advanceTimersByTime(1500);
	expect(wrapper.vm.snackbar.show).toBe(false);
	wrapper.unmount();
});
