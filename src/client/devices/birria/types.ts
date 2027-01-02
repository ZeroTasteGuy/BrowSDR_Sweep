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
};
