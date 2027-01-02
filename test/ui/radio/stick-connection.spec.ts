import { expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { ReceiverView } from '../helpers/receiver-view';
import { stickHint, usbText } from '@/app/radio/stick-connection';
import type { StickStatus } from '@/radio/types';

const capabilities = { deviceType: 'birria', sampleRates: [40000000], gainControls: [] };
const status: StickStatus = { rate: 40e6, rates: [40e6, 80e6], usbMbps: 5000, hub: true, receivedMbps: 1280, restarts: 0 };

it('shows the connection and changes the speed', async () => {
	const wrapper = mount(ReceiverView, { shallow: false });
	const setStickRate = vi.fn(() => Promise.resolve());
	await wrapper.setData({ connected: true, deviceCapabilities: capabilities });
	wrapper.vm.backend = { setStickRate } as never;
	const saveSetting = vi.fn();
	Object.assign(wrapper.vm, { saveSetting });
	// An older bridge doesn't report it.
	expect(wrapper.find('.stick-connection').exists()).toBe(false);
	await wrapper.setData({ stick: { ...status } });
	const panel = wrapper.get('.stick-connection');
	expect(panel.text()).toContain('USB 3 (5 Gbit/s), through a hub');
	expect(panel.text()).toContain('1.3 Gbit/s');
	expect(wrapper.get('.status-pills').text()).toContain('USB 3');
	await panel.get('select').setValue('80000000');
	expect(setStickRate).toHaveBeenCalledExactlyOnceWith(80e6);
	expect(wrapper.vm.stick).toMatchObject({ rate: 80e6, receivedMbps: null });
	expect(wrapper.vm.stickRate).toBe(80e6);
	expect(saveSetting).toHaveBeenCalled();
	wrapper.unmount();
});

it('asks for the saved speed when connecting, and drops the old numbers after a change', async () => {
	const wrapper = mount(ReceiverView);
	const setStickRate = vi.fn(() => Promise.resolve());
	let report = (_status: StickStatus) => {};
	const setStickCallback = (callback: typeof report) => {
		report = callback;
		return Promise.resolve();
	};
	wrapper.vm.backend = { setStickRate, setStickCallback } as never;
	wrapper.vm.stickRate = 0;
	await wrapper.vm.watchStick();
	expect(setStickRate).not.toHaveBeenCalled();
	wrapper.vm.stickRate = 80e6;
	await wrapper.vm.watchStick();
	expect(setStickRate).toHaveBeenCalledWith(80e6);
	report(status);
	wrapper.vm.sweep.rate = 65;
	report(status);
	expect(wrapper.vm.sweep.rate).toBe(65);
	report({ ...status, restarts: 1, receivedMbps: null });
	expect(wrapper.vm.stick).toMatchObject({ restarts: 1, receivedMbps: null });
	expect(wrapper.vm.sweepRateText()).toBe('– lines/s');
	wrapper.unmount();
});

it('says what is wrong with the connection', () => {
	expect(usbText({ ...status, usbMbps: 480, hub: false })).toBe('USB 2 (480 Mbit/s), no hub');
	expect(usbText({ ...status, usbMbps: null, hub: null })).toBe('Unknown');
	expect(stickHint({ ...status, usbMbps: 480 })).toMatch(/Too slow/);
	expect(stickHint({ ...status, rate: 80e6, restarts: 2 })).toMatch(/straight into the PC/);
	expect(stickHint({ ...status, rate: 80e6, usbMbps: 10000 })).toMatch(/2.6 Gbit/);
});
