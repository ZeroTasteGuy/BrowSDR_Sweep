import { afterEach, expect, it, vi } from 'vitest';
import { mount } from '@vue/test-utils';
import { ReceiverView } from './helpers/receiver-view';

const stick = { deviceType: 'birria', sampleRates: [40000000], gainControls: [] };
const off = { on: false, urls: [] as string[], problem: '', viewers: 0 };

afterEach(() => vi.restoreAllMocks());

it('offers the local network in Sweep too, and shows the address while it is on', async () => {
	const wrapper = mount(ReceiverView);
	const setSharing = vi.fn();
	await wrapper.setData({ connected: true, deviceCapabilities: stick, backend: { setSharing }, share: off, deviceInfoCollapsed: false });
	wrapper.vm.sweep.enabled = true;
	await wrapper.vm.$nextTick();
	const button = (label: string) => wrapper.findAll('.sharing button').find((item) => item.text() === label)!;
	expect(button('Only this computer').attributes('aria-pressed')).toBe('true');
	await button('Local network').trigger('click');
	expect(setSharing).toHaveBeenCalledWith(true);
	await wrapper.setData({ share: { ...off, on: true, urls: ['http://192.168.1.5:8075/'], viewers: 1 } });
	expect(wrapper.get('.share-address').text()).toBe('http://192.168.1.5:8075/');
	expect(wrapper.get('.share-qr').attributes('src')).toContain('svg');
	expect(wrapper.get('.sharing').text()).toContain('1 device is watching');
	await wrapper.setData({ share: { ...off, on: true, problem: 'Not connected to a network.' } });
	expect(wrapper.get('.sharing [role=alert]').text()).toBe('Not connected to a network.');
	wrapper.unmount();
});

it('says why there is nothing to share on other receivers and older bridges', async () => {
	const wrapper = mount(ReceiverView);
	await wrapper.setData({ connected: true, deviceCapabilities: { ...stick, deviceType: 'hackrf' }, deviceInfoCollapsed: false });
	expect(wrapper.text()).toContain('Only the Wi-Fi stick can be shared');
	await wrapper.setData({ deviceCapabilities: stick });
	expect(wrapper.text()).toContain('Sharing needs a newer BirriaSweep');
	wrapper.unmount();
});

it('follows the shared range as a viewer and hides everything that would change it', async () => {
	const wrapper = mount(ReceiverView);
	const togglePlay = vi.spyOn(wrapper.vm, 'togglePlay').mockResolvedValue();
	await wrapper.setData({ viewer: true, showVfos: false });
	expect(wrapper.get('.start-screen').text()).toContain('Waiting for the shared view');
	await wrapper.setData({ connected: true, deviceCapabilities: stick });
	expect(wrapper.get('.plot-notice').text()).toContain('No picture from the other computer');
	await wrapper.vm.showSharedView({ id: 1, startMHz: 5540, stopMHz: 5960, binWidthHz: 4882.8125, group: 21 });
	expect(wrapper.vm.sweep).toMatchObject({ enabled: true, startMHz: 5540, stopMHz: 5960, binWidthKHz: 4.8828125 });
	expect(togglePlay).toHaveBeenCalledOnce();
	const text = wrapper.text();
	for (const hidden of ['Gain and radio', 'Bookmarks', 'Preset', 'Add SDR', 'Disconnect']) expect(text).not.toContain(hidden);
	expect(text).toContain('Zoom and colours are your own');
	expect(wrapper.vm.autoGainSupported()).toBe(false);
	// Stopped here by hand: a new range on the other side doesn't start it again.
	await wrapper.vm.showSharedView({ id: 2, startMHz: 5600, stopMHz: 5640, binWidthHz: 4882.8125, group: 2 });
	expect(togglePlay).toHaveBeenCalledOnce();
	wrapper.unmount();
});
