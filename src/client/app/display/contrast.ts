import type { AppInstance } from '@/app/core/receiver.types';
import { displayRange, validContrastRange } from '@/display/contrast';
import { AutoLevels } from '@/display/auto-levels';

export function updateContrast(this: AppInstance) {
	const range = displayRange(this.display);
	this._waterfallEngine?.setRange(range.minDB, range.maxDB);
	return range;
}

/** Set the range from a new frame before it is drawn, so not even its first drawing cuts off a signal. */
export function applyAutoLevels(app: AppInstance, trace: Float32Array, rows: Float32Array[] | undefined, now: number) {
	if (!app.display.autoLevels) {
		app._autoLevels = undefined;
		return;
	}
	app._autoLevels ??= new AutoLevels();
	const range = app._autoLevels.update(trace, rows, app.display, now);
	if (range) Object.assign(app.display, validContrastRange(range.minDB, range.maxDB));
}

export function watchContrast(this: AppInstance) {
	this.$watch(
		() => [this.display.minDB, this.display.maxDB],
		() => {
			// Auto levels move with the signal: the next frame shows them, and there is nothing to keep.
			if (this.display.autoLevels && this.running) return;
			this.saveSetting();
			if (this._lastSpectrumData) {
				this._zoomRepaint = true;
				this.drawSpectrum(this._lastSpectrumData);
				this._zoomRepaint = false;
			}
		},
	);
	this.$watch(
		() => this.display.autoLevels,
		() => this.saveSetting(),
	);
}
