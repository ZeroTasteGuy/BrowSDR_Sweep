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
};
