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

it('goes back to the last frequency when the stick cannot receive the one typed', async () => {
	const wrapper = mount(ReceiverView);
	await wrapper.setData({ showVfos: false, connected: true, deviceCapabilities: stick });
	wrapper.vm._liveCentreMHz = 5695;
	wrapper.vm.radio.centerFreq = 3000;
	await wrapper.vm.retune();
	expect(wrapper.vm.radio.centerFreq).toBe(5695);
	expect(wrapper.vm.snackbar.message).toContain('3000');
	wrapper.unmount();
});

it("keeps the device's message over the picture while no data arrives", async () => {
	const wrapper = mount(ReceiverView);
	await wrapper.setData({ connected: true, running: true, deviceCapabilities: stick });
	expect(wrapper.find('.plot-notice').exists()).toBe(false);
	wrapper.vm.onDeviceNotice('Wi-Fi stick: too slow', false);
	await wrapper.setData({ receptionStalled: true });
	expect(wrapper.get('.plot-notice').text()).toContain('Wi-Fi stick: too slow');
	wrapper.unmount();
});

it('closes dialogs with Escape', async () => {
	const wrapper = mount(ReceiverView, { attachTo: document.body });
	await wrapper.setData({ showAbout: true });
	expect(document.activeElement).toBe(wrapper.get('[role=dialog]').element);
	await wrapper.get('[role=dialog]').trigger('keydown', { key: 'Escape' });
	expect(wrapper.vm.showAbout).toBe(false);
	wrapper.unmount();
});

it('offers every band in normal mode too, grouped, and starts sweep mode with the one picked', async () => {
	const wrapper = mount(ReceiverView, { global: { mixins: [{ methods: { saveSetting() {} } }] } });
	await wrapper.setData({ showVfos: false, connected: true, deviceCapabilities: stick });
	const menu = wrapper.get('.wide-select select');
	const band = menu.findAll('optgroup').find((group) => group.attributes('label')?.startsWith('2.4 GHz'))!;
	expect(band.findAll('option').map((option) => option.attributes('value'))).toEqual(['2g4', 'stick-full-2g4']);
	await menu.setValue('stick-full-2g4');
	expect(wrapper.vm.sweep).toMatchObject({ enabled: true, startMHz: 2360, stopMHz: 2540 });
	wrapper.unmount();
});
