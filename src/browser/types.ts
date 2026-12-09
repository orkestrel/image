import type { ImageLimits, RGBColor } from '@src/core'

/**
 * Unites browser 2D drawing surfaces supported in both window and worker contexts.
 *
 * @example
 * ```ts
 * const target: BrowserCanvasTarget = new OffscreenCanvas(16, 16)
 * ```
 */
export type BrowserCanvasTarget = HTMLCanvasElement | OffscreenCanvas

/**
 * Configures native browser bitmap decoding through `createImageBitmap`.
 *
 * @remarks
 * Setting `raw` to `true` disables color-space conversion and alpha premultiplication when decoding
 * the bitmap. `limits` caps source bytes and decoded dimensions before retaining the bitmap.
 *
 * @example
 * ```ts
 * const options: BrowserBitmapDecodeOptions = { raw: true, limits: { side: 4096 } }
 * ```
 */
export interface BrowserBitmapDecodeOptions {
	/** Disables color-space conversion and alpha premultiplication when `true`. Default: `false`. */
	readonly raw?: boolean
	/** Holds optional dimension, pixel, and byte limits enforced during decoding. */
	readonly limits?: ImageLimits
	/** Holds an optional cancellation signal checked before and after decoding. */
	readonly signal?: AbortSignal
}

/**
 * Configures native browser image decoding into an 8-bit RGB24 {@link Raster}.
 *
 * @example
 * ```ts
 * const options: BrowserImageDecodeOptions = { background: [255, 255, 255], limits: { side: 4096 } }
 * ```
 */
export interface BrowserImageDecodeOptions {
	/** Disables color-space conversion and alpha premultiplication when `true`. Default: `false`. */
	readonly raw?: boolean
	/** Holds the RGB background color used to composite transparent pixels. */
	readonly background?: RGBColor
	/** Holds optional dimension, pixel, and byte limits enforced during decoding. */
	readonly limits?: ImageLimits
	/** Holds an optional cancellation signal checked before and after decoding. */
	readonly signal?: AbortSignal
}

/**
 * Configures hardware-accelerated 2D canvas resampling of a {@link Raster}.
 *
 * @example
 * ```ts
 * const options: BrowserResizeOptions = { smooth: true, quality: 'high' }
 * ```
 */
export interface BrowserResizeOptions {
	/** Enables 2D canvas image interpolation when `true`; uses nearest-neighbor when `false`. Default: `true`. */
	readonly smooth?: boolean
	/** Selects the browser 2D context smoothing quality (`'low'`, `'medium'`, or `'high'`). Default: `'high'`. */
	readonly quality?: ImageSmoothingQuality
	/** Holds optional output dimension and pixel limits checked before resizing. */
	readonly limits?: ImageLimits
}
