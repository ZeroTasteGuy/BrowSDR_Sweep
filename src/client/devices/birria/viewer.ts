import type { SharedView } from './types';

let viewer = false;

/** Whether this page came over the local network from the computer with the stick. It then only watches. */
export function isViewer(): boolean {
	return viewer;
}

/** Ask the server of this page, before anything is shown. Only the bridge knows the question. */
export async function detectViewer({ protocol, hostname } = location): Promise<void> {
	if (protocol !== 'http:' || ['127.0.0.1', 'localhost', '[::1]'].includes(hostname)) return;
	try {
		const answer: unknown = await (await fetch('/viewer.json', { cache: 'no-store' })).json();
		viewer = (answer as { viewer?: unknown } | null)?.viewer === true;
	} catch {
		/* Some other server: an ordinary page. */
	}
}

/** The bridge sends one byte per value: FLOOR_DB + byte * STEP_DB, see share.rs. */
const FLOOR_DB = -150;
const STEP_DB = 0.6;

/** Turns the short lines for viewers back into the rows that the computer with the stick gets: one level per bin. */
export class SharedLines {
	private readonly row: Uint8Array<ArrayBuffer>;
	private readonly levels: Float32Array;

	constructor(readonly view: SharedView) {
		const bins = Math.round(((view.stopMHz - view.startMHz) * 1e6) / view.binWidthHz);
		this.row = new Uint8Array(8 + bins * 4);
		const head = new DataView(this.row.buffer);
		const startHz = Math.round(view.startMHz * 1e6);
		head.setUint32(0, startHz % 2 ** 32, true);
		head.setUint32(4, Math.floor(startHz / 2 ** 32), true);
		this.levels = new Float32Array(this.row.buffer, 8);
	}

	/** Null for a line of another view. The row is reused by the next call. */
	expand(line: ArrayBuffer): Uint8Array | null {
		const { group, id } = this.view;
		if (line.byteLength < 5 || new DataView(line).getUint32(0, true) !== id) return null;
		const values = new Uint8Array(line, 4);
		for (let i = 0; i < values.length; i++) this.levels.fill(FLOOR_DB + values[i] * STEP_DB, i * group, (i + 1) * group);
		return this.row;
	}
}
