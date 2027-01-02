import type { AppInstance } from '@/app/core/receiver.types';
import type { SharedView } from '@/devices/birria/types';
import { renderSVG } from 'uqr';

/** How often a viewer looks whether the computer with the stick shares again. */
const RETRY_MS = 3000;

export const sharingMethods = {
	/** Open the page to everyone on the local network, or keep it on this computer. The bridge answers with its new status. */
	async setSharing(this: AppInstance, on: boolean) {
		await this.backend.setSharing(on);
	},
	/** The first address as a picture for a phone's camera. */
	shareQrCode(this: AppInstance) {
		const url = this.share?.urls[0];
		return url ? `data:image/svg+xml,${encodeURIComponent(renderSVG(url, { border: 2 }))}` : '';
	},
	/** Show the range that the computer with the stick shows. */
	async showSharedView(this: AppInstance, view: SharedView | null) {
		const first = !this.sharedView;
		this.sharedView = view;
		if (!view) {
			if (this.running) await this.togglePlay();
			return;
		}
		// Stopped by hand here: then it stays stopped.
		if (!first && !this.running) return;
		Object.assign(this.sweep, {
			enabled: true,
			startMHz: view.startMHz,
			stopMHz: view.stopMHz,
			binWidthKHz: view.binWidthHz / 1e3,
		});
		if (this.running) await this.restartReception();
		else await this.togglePlay();
	},
	/** A viewer has nothing to choose: it connects by itself, also after the other side was away. */
	keepViewing(this: AppInstance) {
		const connect = () => {
			if (!this.connected && !this._connectingDevice) this.connectBirria().catch((error: unknown) => console.error(error));
		};
		const timer = setInterval(connect, RETRY_MS);
		this._cleanup.push(() => clearInterval(timer));
		connect();
	},
};
