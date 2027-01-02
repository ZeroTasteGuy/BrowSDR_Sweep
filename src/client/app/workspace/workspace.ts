const workspaceTemplate = `
			<div class="receiver-workspace">
				<nav v-if="receivers.filter(receiver => receiver.status === 'Receiving' || receiver.status === 'Paused').length > 1" class="receiver-tabs" aria-label="SDR receivers">
					<UiButton v-for="receiver in receivers" :key="receiver.id" variant="receiver-tab"
						:class="{ active: selectedId === receiver.id }" :aria-pressed="selectedId === receiver.id" @click="selectReceiver(receiver.id)">
						{{ receiver.label }} <small>{{ receiver.status }}</small>
					</UiButton>
					<UiButton variant="secondary" @click="addDevice">+ Add SDR</UiButton>
				</nav>
				<div v-if="error" class="workspace-message" role="alert">{{ error }}</div>
				<Receiver v-for="receiver in receivers" :key="receiver.id" v-show="selectedId === receiver.id"
					:receiver-id="receiver.id" :settings-key="receiver.settingsKey" :workspace="controller" />
			</div>`;
import { errorMessage } from '@/platform/errors';
import type { WorkspaceInstance, ReceiverEntry, ReceiverComponent, Bookmark } from './types';
import type { AppInstance } from '@/app/core/receiver.types';
import { markRaw } from 'vue';
import { usbSettingsKey } from '@/radio/usb-device-selection';
import { bookmarkMethods } from './bookmarks';
import { WorkspaceMediaSession } from '@/app/audio/media-session';
import { UiButton } from '@/ui';

/** The workspace owns hardware membership. Each view owns its DSP. */
export function createWorkspace(Receiver: ReceiverComponent) {
	const runtime = new WorkspaceRuntime();
	return {
		components: { Receiver, UiButton },
		template: workspaceTemplate,
		data() {
			return {
				receivers: [{ id: 'local-1', label: 'Receiver 1', settingsKey: 'SDRSetting', status: 'Disconnected' }] as ReceiverEntry[],
				selectedId: 'local-1',
				error: '',
				controller: null as WorkspaceInstance | null,
				bookmarks: [] as Bookmark[],
			};
		},
		created(this: WorkspaceInstance) {
			bookmarkMethods.loadBookmarks.call(this);
			this.controller = markRaw(this);
		},
		mounted(this: WorkspaceInstance) {
			const disconnected = (event: Event) => {
				const id = runtime.claims.get((event as USBConnectionEvent).device);
				if (id) Promise.resolve(this.removeReceiver(id)).catch((error: unknown) => console.error(error));
			};
			navigator.usb?.addEventListener('disconnect', disconnected);
			this._removeUsbListener = () => navigator.usb?.removeEventListener('disconnect', disconnected);
		},
		beforeUnmount(this: WorkspaceInstance) {
			this._removeUsbListener?.();
			runtime.mediaSession?.dispose();
		},
		methods: {
			updateMediaSession(this: WorkspaceInstance) {
				return updateMediaSession.call(this, runtime);
			},
			registerReceiver(this: WorkspaceInstance, id: string, app: AppInstance) {
				return registerReceiver.call(this, runtime, id, app);
			},
			newReceiver(this: WorkspaceInstance, entry?: ReceiverEntry) {
				return newReceiver.call(this, runtime, entry);
			},
			selectReceiver(this: WorkspaceInstance, id: string) {
				return selectReceiver.call(this, runtime, id);
			},
			addDevice(this: WorkspaceInstance) {
				return addDevice.call(this, runtime);
			},
			isDeviceConnected(this: WorkspaceInstance, device: USBDevice) {
				return isDeviceConnected.call(this, runtime, device);
			},
			connectDevice(this: WorkspaceInstance, source: AppInstance, device: USBDevice | 'mock' | 'birria') {
				return connectDevice.call(this, runtime, source, device);
			},
			removeReceiver(this: WorkspaceInstance, id: string) {
				return removeReceiver.call(this, runtime, id);
			},
		},
	};
}

class WorkspaceRuntime {
	nextId = 1;
	instances = new Map<string, AppInstance>();
	ready = new Map<string, (app: AppInstance | null) => void>();
	claims = new Map<USBDevice, string>();
	legacyMigrationClaimed = false;
	mediaSession?: WorkspaceMediaSession;
}

function updateMediaSession(this: WorkspaceInstance, runtime: WorkspaceRuntime) {
	runtime.mediaSession ??= new WorkspaceMediaSession(
		() => [...runtime.instances.values()],
		() => runtime.instances.get(this.selectedId),
	);
	runtime.mediaSession.update();
}

function registerReceiver(this: WorkspaceInstance, runtime: WorkspaceRuntime, id: string, app: AppInstance) {
	if (app._disposed || !this.receivers.some((entry: ReceiverEntry) => entry.id === id)) {
		app._backendWorker?.terminate();
		return false;
	}
	runtime.instances.set(id, app);
	runtime.ready.get(id)?.(app);
	runtime.ready.delete(id);
	app.$watch(
		() => [app.running, app.connected, app.info.boardName],
		() => {
			const entry = this.receivers.find((item: ReceiverEntry) => item.id === id);
			if (!entry) return;
			entry.status = app.running ? 'Receiving' : app.connected ? 'Paused' : 'Disconnected';
			if (app.info.boardName) entry.label = entry.deviceLabel || app.info.boardName;
			this.updateMediaSession();
		},
	);
	this.updateMediaSession();
	return true;
}

async function newReceiver(this: WorkspaceInstance, runtime: WorkspaceRuntime, entry?: ReceiverEntry) {
	const id = entry?.id || `local-${++runtime.nextId}`;
	const promise = new Promise<AppInstance | null>((resolve) => runtime.ready.set(id, resolve));
	this.receivers.push(entry || { id, label: `Receiver ${runtime.nextId}`, settingsKey: `SDRSetting:${id}`, status: 'Disconnected' });
	this.selectedId = id;
	return promise;
}

function selectReceiver(this: WorkspaceInstance, runtime: WorkspaceRuntime, id: string) {
	this.selectedId = id;
	Promise.resolve(
		this.$nextTick(() => {
			const app = runtime.instances.get(id ?? '');
			if (app?._fftCtx) app.resizeFftCanvas();
		}),
	).catch((error: unknown) => console.error(error));
}

async function addDevice(this: WorkspaceInstance, runtime: WorkspaceRuntime) {
	const app = runtime.instances.get(this.selectedId);
	if (!app) return;
	try {
		await app.connect();
	} catch (error) {
		this.error = errorMessage(error);
	}
}

function isDeviceConnected(this: WorkspaceInstance, runtime: WorkspaceRuntime, device: USBDevice) {
	// WebUSB reuses each physical device's object within this window.
	// A serial number alone cannot identify RTL-SDRs with factory serials.
	return runtime.claims.has(device);
}

async function connectDevice(
	this: WorkspaceInstance,
	runtime: WorkspaceRuntime,
	source: AppInstance,
	device: USBDevice | 'mock' | 'birria',
) {
	if ([source._connectingDevice, source._removing].some(Boolean)) return;
	if (typeof device !== 'string' && this.isDeviceConnected(device)) {
		source.showMsg('This SDR is already connected.');
		return;
	}
	source._connectingDevice = true;
	if (typeof device !== 'string') runtime.claims.set(device, source.receiverId);
	const app = source.connected ? await this.newReceiver() : source;
	if (!app) {
		if (typeof device !== 'string') runtime.claims.delete(device);
		source._connectingDevice = false;
		return;
	}
	app._connectingDevice = true;
	const entry = this.receivers.find((item: ReceiverEntry) => item.id === app.receiverId);
	if (!entry) return;
	if (typeof device !== 'string') runtime.claims.set(device, app.receiverId); // Reserve before any USB awaits.
	let useLegacy = false;
	try {
		if (typeof device !== 'string') {
			let index;
			({ index, useLegacy } = await prepareUsbSettings.call(this, device, entry, useLegacy, runtime, app));
			await app._connectToDevice(device, index);
		} else await app._connectMock(device);
		if (!app.connected) {
			if (useLegacy) runtime.legacyMigrationClaimed = false;
			if (typeof device !== 'string') runtime.claims.delete(device);
			return;
		}
		app._initAudioCtx();
	} catch (error) {
		if (useLegacy && !app.connected) runtime.legacyMigrationClaimed = false;
		if (typeof device !== 'string') runtime.claims.delete(device);
		this.error = errorMessage(error);
	} finally {
		source._connectingDevice = false;
		app._connectingDevice = false;
	}
}

async function prepareUsbSettings(
	this: WorkspaceInstance,
	device: USBDevice,
	entry: ReceiverEntry,
	useLegacy: boolean,
	runtime: WorkspaceRuntime,
	app: AppInstance,
) {
	const paired = await navigator.usb.getDevices();
	const index = paired.indexOf(device);
	if (index < 0) throw new Error('SDR is no longer connected');
	const startupSettings = entry.settingsKey === 'SDRSetting';
	entry.settingsKey = usbSettingsKey(device, paired);
	entry.deviceLabel = `SDR ${index + 1} · ${device.productName || 'USB SDR'}`;
	entry.label = entry.deviceLabel;
	await this.$nextTick();
	useLegacy = !runtime.legacyMigrationClaimed;
	runtime.legacyMigrationClaimed = true;
	// The first local receiver already displays the user's startup configuration.
	// Transfer that configuration to its device key rather than replacing it with
	// an older device save. Additional receivers still restore their own settings.
	if (useLegacy && startupSettings) app.saveSetting();
	else app.loadSetting(useLegacy);
	return { index, useLegacy };
}

async function removeReceiver(this: WorkspaceInstance, runtime: WorkspaceRuntime, id: string) {
	const app = runtime.instances.get(id);
	if (app?._removing) return;
	if (app) app._removing = true;
	// Keep the last local receiver mounted while USB/audio shut down. Recreating
	// it leaves the workspace empty and needlessly initializes another worker.
	if (app && this.receivers.length === 1) {
		return disconnectLastLocalReceiver.call(this, runtime, app);
	}
	// Remove membership before awaiting teardown so late initialization cannot register.
	runtime.instances.delete(id);
	this.updateMediaSession();
	runtime.ready.get(id)?.(null);
	runtime.ready.delete(id);
	for (const [device, receiverId] of runtime.claims) if (receiverId === id) runtime.claims.delete(device);
	this.receivers = this.receivers.filter((entry: ReceiverEntry) => entry.id !== id);
	if (this.selectedId === id) this.selectReceiver(this.receivers[0]?.id || '');
	await disposeReceiver(app);
	if (this.selectedId === id) this.selectedId = this.receivers[0]?.id || '';
	if (!this.receivers.length) await this.newReceiver();
	this.selectReceiver(this.selectedId);
}

async function disposeReceiver(app: AppInstance | undefined) {
	if (!app) return;
	try {
		await app._disconnectReceiver();
	} catch (error) {
		console.warn('Disconnect receiver:', error);
	}
	app._backendWorker?.terminate();
	app._whisperWorker?.terminate();
}

async function disconnectLastLocalReceiver(this: WorkspaceInstance, runtime: WorkspaceRuntime, app: AppInstance) {
	for (const [device, receiverId] of runtime.claims) if (receiverId === app.receiverId) runtime.claims.delete(device);
	try {
		await app._disconnectReceiver();
	} catch (error) {
		console.warn('Disconnect receiver:', error);
	} finally {
		app.connected = false;
		app.running = false;
		app.info.boardName = '';
		app.info.device = null;
		app.deviceInfoCollapsed = true;
		app.deviceCapabilities = null;
		const entry = this.receivers[0];
		entry.status = 'Disconnected';
		entry.label = 'Receiver';
		entry.deviceLabel = undefined;
		app._removing = false;
		this.updateMediaSession();
	}
}
