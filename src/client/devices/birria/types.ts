/** Text messages of the BirriaSDR bridge. */
export type BridgeMessage = {
	type?: string;
	message?: string;
	sweepsPerSecond?: number;
	peakDbfs?: number;
	rmsDbfs?: number;
	clippedFraction?: number;
	samples?: number;
	ms?: number;
	rate?: number;
	rates?: number[];
	usbMbps?: number | null;
	hub?: boolean | null;
	receivedMbps?: number | null;
	restarts?: number;
} & Partial<ShareStatus> &
	Partial<Omit<SharedView, 'id'>> & { id?: number | null };

/** Sharing on the local network, as the bridge reports it. */
export interface ShareStatus {
	on: boolean;
	/** Addresses of this computer for other devices, the most likely one first. */
	urls: string[];
	/** Why it can't be reached, or an empty string. */
	problem: string;
	viewers: number;
}

/** What the computer with the stick shows, for devices that only watch. */
export interface SharedView {
	id: number;
	startMHz: number;
	stopMHz: number;
	binWidthHz: number;
	/** Bins per value of a shared line. */
	group: number;
}
