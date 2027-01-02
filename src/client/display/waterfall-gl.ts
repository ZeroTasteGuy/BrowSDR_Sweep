import { convertDecibelToRGB } from './utils';
import { DEFAULT_PALETTE } from './palettes';
import { DEFAULT_SPECTRUM_RANGE } from './spectrum-range';
import type { WaterfallPalette, WaterfallProgram } from './types';
import { createWaterfallLayout, encodeWaterfallLine } from './waterfall-history';
import { waterfallColumnShader, waterfallFragmentShader, waterfallVertexShader } from './waterfall-shaders';

/**
 * Tiled, 16-bit dB history. Zoom only selects a peak-preserving GPU level. Rows are reduced to screen
 * columns once, when they arrive or the view changes, so drawing a frame stays cheap on small GPUs.
 */
export class HighResolutionWaterfall {
	readonly gl: WebGLRenderingContext;
	readonly layout: ReturnType<typeof createWaterfallLayout>;
	readonly historySize: number;
	private readonly history: WebGLTexture;
	private readonly palette: WebGLTexture;
	private readonly columns: WebGLTexture;
	private readonly framebuffer: WebGLFramebuffer;
	private readonly columnProgram: WaterfallProgram;
	private readonly program: WaterfallProgram;
	private readonly vertices: WebGLBuffer;
	private readonly texels: Uint16Array;
	/** The same memory as the GPU takes it: low byte, then high byte. */
	private readonly bytes: Uint8Array;
	private current = 0;
	private fraction = 0;
	private offset = 0;
	private zoom = 1;
	/** Brightness where nothing was received yet. */
	private empty = 0;
	private validRows = 0;
	private range = { ...DEFAULT_SPECTRUM_RANGE };
	private keepTime = 0;
	private keepFrequency = 0;
	/** Slots whose columns are out of date: `staleRows` of them, ending at `current`. */
	private staleRows = 0;
	/** The view the columns were made for. */
	private columnView = '';
	private columnWidth = 0;

	constructor(
		readonly canvas: HTMLCanvasElement,
		readonly bandSize: number,
		historySize: number,
	) {
		const gl = canvas.getContext('webgl');
		if (!gl) throw new Error('High-resolution waterfall requires WebGL');
		this.gl = gl;
		if (!gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)?.precision) {
			throw new Error('High-resolution waterfall requires high precision fragment shaders');
		}
		this.layout = createWaterfallLayout(bandSize, Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)), historySize);
		this.historySize = this.layout.history;
		this.texels = new Uint16Array(this.layout.width * this.layout.tiles);
		this.bytes = new Uint8Array(this.texels.buffer);
		this.columnProgram = createProgram(gl, waterfallColumnShader);
		this.program = createProgram(gl, waterfallFragmentShader);
		this.history = createTexture(gl, gl.TEXTURE0);
		gl.disable(gl.BLEND);
		gl.disable(gl.DEPTH_TEST);
		// The columns are numbers, not colours; dithering would change them.
		gl.disable(gl.DITHER);
		gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
		gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
		gl.texImage2D(
			gl.TEXTURE_2D,
			0,
			gl.LUMINANCE_ALPHA,
			this.layout.width,
			this.layout.height,
			0,
			gl.LUMINANCE_ALPHA,
			gl.UNSIGNED_BYTE,
			null,
		);
		if (gl.getError() !== gl.NO_ERROR) {
			gl.deleteTexture(this.history);
			gl.deleteProgram(this.columnProgram.program);
			gl.deleteProgram(this.program.program);
			throw new Error('Unable to allocate full-resolution waterfall history');
		}
		this.palette = createTexture(gl, gl.TEXTURE1);
		this.setPalette(DEFAULT_PALETTE.colours);
		this.columns = createTexture(gl, gl.TEXTURE2);
		this.framebuffer = gl.createFramebuffer()!;
		this.vertices = gl.createBuffer()!;
		gl.bindBuffer(gl.ARRAY_BUFFER, this.vertices);
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
		gl.useProgram(this.columnProgram.program);
		gl.uniform1i(this.location(this.columnProgram, 'history'), 0);
		gl.uniform2f(this.location(this.columnProgram, 'textureSize'), this.layout.width, this.layout.height);
		this.set(this.columnProgram, { tiles: this.layout.tiles, bins: bandSize });
		gl.useProgram(this.program.program);
		gl.uniform1i(this.location(this.program, 'palette'), 1);
		gl.uniform1i(this.location(this.program, 'columns'), 2);
		this.set(this.program, { slots: this.historySize + 1, rows: this.historySize });
		this.render();
	}

	/** Recolours the whole history on the next render. */
	setPalette(colours: WaterfallPalette['colours'], light = false) {
		this.empty = light ? 1 : 0;
		const { gl } = this;
		const texels = new Uint8Array(256 * 4);
		for (let i = 0; i < 256; i++) {
			const { r, g, b } = convertDecibelToRGB(i / 255, 0, 1, colours);
			texels.set([r, g, b, 255], i * 4);
		}
		gl.activeTexture(gl.TEXTURE1);
		gl.bindTexture(gl.TEXTURE_2D, this.palette);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, texels);
	}

	setRange(minDB: number, maxDB: number) {
		this.range = { minDB, maxDB };
	}

	/** 0 to 0.95: how much older rows (time) and neighbouring columns (frequency) count. Applies to the whole history. */
	setSmoothing(keepTime: number, keepFrequency = 0) {
		this.keepTime = Math.max(0, Math.min(0.95, keepTime));
		// Fewer, nearer columns than rows, so narrow carriers keep their shape.
		this.keepFrequency = Math.max(0, Math.min(0.7, keepFrequency));
	}

	setZoom(offset: number, scale: number) {
		this.offset = offset;
		this.zoom = scale;
	}

	render() {
		const { gl, canvas } = this;
		const dpr = window.devicePixelRatio || 1;
		const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
		const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
		if (canvas.width !== width || canvas.height !== height) {
			canvas.width = width;
			canvas.height = height;
		}
		this.updateColumns(width);
		gl.useProgram(this.program.program);
		gl.viewport(0, 0, width, height);
		gl.uniform2f(this.location(this.program, 'viewport'), width, height);
		gl.uniform2f(this.location(this.program, 'range'), this.range.minDB, this.range.maxDB);
		this.set(this.program, {
			current: this.current,
			fraction: this.fraction,
			validRows: this.validRows,
			empty: this.empty,
			keep: this.keepTime,
		});
		gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
	}

	/** Bring the screen columns up to date: every slot after a view change, otherwise just the new rows. */
	private updateColumns(width: number) {
		const { gl } = this;
		const slots = this.historySize + 1;
		if (width !== this.columnWidth) {
			this.columnWidth = width;
			gl.activeTexture(gl.TEXTURE2);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, slots, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
		}
		const view = [width, this.offset, this.zoom, this.keepFrequency].join();
		if (view !== this.columnView) this.staleRows = slots;
		this.columnView = view;
		const count = Math.min(slots, this.staleRows);
		if (!count) return;
		this.staleRows = 0;
		const footprint = this.bandSize / this.zoom / width;
		let level = this.layout.levels[0];
		for (const candidate of this.layout.levels) {
			if (candidate.scale > Math.max(1, footprint)) break;
			level = candidate;
		}
		gl.useProgram(this.columnProgram.program);
		this.set(this.columnProgram, {
			width,
			offset: this.offset,
			zoom: this.zoom,
			keepX: this.keepFrequency,
			levelOffset: level.offset,
			levelBins: level.bins,
			levelScale: level.scale,
		});
		// The columns can't be read while they are drawn to.
		gl.activeTexture(gl.TEXTURE2);
		gl.bindTexture(gl.TEXTURE_2D, null);
		gl.bindFramebuffer(gl.FRAMEBUFFER, this.framebuffer);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.columns, 0);
		const first = this.current - count + 1;
		const wrapped = Math.max(0, -first);
		if (wrapped) this.drawColumns(width, slots - wrapped, wrapped);
		if (count > wrapped) this.drawColumns(width, Math.max(0, first), count - wrapped);
		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.bindTexture(gl.TEXTURE_2D, this.columns);
	}

	private drawColumns(width: number, slot: number, count: number) {
		this.gl.viewport(0, slot, width, count);
		this.gl.drawArrays(this.gl.TRIANGLE_STRIP, 0, 4);
	}

	renderLine(input: Float32Array | number[], rows = 1, fraction = 0) {
		encodeWaterfallLine(input, this.layout.levels, this.texels);
		const commits = Math.min(rows, this.historySize);
		for (let row = 0; row <= commits; row++) {
			this.upload();
			if (row < commits) this.advance();
		}
		this.fraction = fraction;
		this.render();
	}

	/** Add one row without drawing; call render() after the last one. */
	appendLine(input: Float32Array | number[]) {
		encodeWaterfallLine(input, this.layout.levels, this.texels);
		this.upload();
		this.advance();
		this.fraction = 0;
	}

	private upload() {
		const { gl, layout } = this;
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, this.history);
		gl.texSubImage2D(
			gl.TEXTURE_2D,
			0,
			0,
			this.current * layout.tiles,
			layout.width,
			layout.tiles,
			gl.LUMINANCE_ALPHA,
			gl.UNSIGNED_BYTE,
			this.bytes,
		);
		this.staleRows = Math.max(1, this.staleRows);
	}

	private advance() {
		this.current = (this.current + 1) % (this.historySize + 1);
		this.validRows = Math.min(this.historySize, this.validRows + 1);
		this.staleRows++;
	}

	destroy() {
		this.gl.deleteTexture(this.history);
		this.gl.deleteTexture(this.palette);
		this.gl.deleteTexture(this.columns);
		this.gl.deleteFramebuffer(this.framebuffer);
		this.gl.deleteBuffer(this.vertices);
		this.gl.deleteProgram(this.columnProgram.program);
		this.gl.deleteProgram(this.program.program);
	}

	private location({ program, uniforms }: WaterfallProgram, name: string) {
		let location = uniforms.get(name);
		if (location === undefined) uniforms.set(name, (location = this.gl.getUniformLocation(program, name)));
		return location;
	}

	private set(program: WaterfallProgram, values: Record<string, number>) {
		for (const name in values) this.gl.uniform1f(this.location(program, name), values[name]);
	}
}

function createTexture(gl: WebGLRenderingContext, unit: number) {
	const texture = gl.createTexture();
	gl.activeTexture(unit);
	gl.bindTexture(gl.TEXTURE_2D, texture);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
	gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
	return texture;
}

function createProgram(gl: WebGLRenderingContext, fragmentShader: string): WaterfallProgram {
	const program = gl.createProgram();
	const shaders = [
		[gl.VERTEX_SHADER, waterfallVertexShader],
		[gl.FRAGMENT_SHADER, fragmentShader],
	] as const;
	for (const [type, source] of shaders) {
		const shader = gl.createShader(type)!;
		gl.shaderSource(shader, source);
		gl.compileShader(shader);
		if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
			const message = gl.getShaderInfoLog(shader) || 'Unable to compile waterfall shader';
			gl.deleteShader(shader);
			gl.deleteProgram(program);
			throw new Error(message);
		}
		gl.attachShader(program, shader);
		gl.deleteShader(shader);
	}
	gl.bindAttribLocation(program, 0, 'position');
	gl.linkProgram(program);
	if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
		const message = gl.getProgramInfoLog(program) || 'Unable to link waterfall shaders';
		gl.deleteProgram(program);
		throw new Error(message);
	}
	return { program, uniforms: new Map() };
}
