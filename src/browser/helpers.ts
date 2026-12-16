import type { ImageLimits, ImageRegion, Raster, RGBColor } from '@src/core'
import type {
	BrowserBitmapDecodeOptions,
	BrowserCanvasTarget,
	BrowserImageDecodeOptions,
	BrowserResizeOptions,
} from './types.js'
import {
	isFiniteNumber,
	isFunction,
	isSafeInteger,
	isString,
	isUint8Array,
} from '@orkestrel/contract'
import {
	checkRaster,
	detectImageFormat,
	ImageError,
	isImageError,
	isImageLimits,
	isImageRegion,
	isRGBColor,
	readImageDimensions,
} from '@src/core'
import { BROWSER_IMAGE_LIMITS } from './constants.js'
import {
	isBrowserBitmapDecodeOptions,
	isBrowserImageDecodeOptions,
	isBrowserResizeOptions,
} from './validators.js'

/**
 * Expands an 8-bit RGB24 {@link Raster} into an opaque RGBA32 browser `ImageData` buffer.
 *
 * @param raster - Source RGB24 raster
 * @returns Opaque RGBA32 `ImageData`
 *
 * @example
 * ```ts
 * const image = rasterToImageData(raster)
 * ```
 */
export function rasterToImageData(raster: Raster): ImageData {
	checkRaster(raster)
	if (typeof ImageData !== 'function') {
		throw new ImageError('ImageData is unavailable in this runtime.', { code: 'UNSUPPORTED' })
	}
	const { width, height, samples } = raster
	const pixels = width * height
	const rgba = new Uint8ClampedArray(pixels * 4)
	for (let pixel = 0; pixel < pixels; pixel += 1) {
		const src = pixel * 3
		const dst = pixel * 4
		rgba[dst] = samples[src] ?? 0
		rgba[dst + 1] = samples[src + 1] ?? 0
		rgba[dst + 2] = samples[src + 2] ?? 0
		rgba[dst + 3] = 255
	}
	return new ImageData(rgba, width, height)
}

/**
 * Converts a browser RGBA32 `ImageData` buffer into an 8-bit RGB24 {@link Raster}, optionally compositing over a background color.
 *
 * @param image - Source RGBA32 `ImageData`
 * @param background - Optional RGB background color for straight-alpha compositing
 * @returns Converted RGB24 raster
 *
 * @example
 * ```ts
 * const raster = imageDataToRaster(imageData, [255, 255, 255])
 * ```
 */
export function imageDataToRaster(image: ImageData, background?: RGBColor): Raster<ArrayBuffer> {
	if (
		!isSafeInteger(image.width) ||
		image.width <= 0 ||
		!isSafeInteger(image.height) ||
		image.height <= 0 ||
		image.data.length !== image.width * image.height * 4
	) {
		throw new ImageError('Invalid ImageData dimensions or buffer length.', { code: 'ARGUMENT' })
	}
	if (background !== undefined && !isRGBColor(background)) {
		throw new ImageError('Background color must be a valid RGBColor triple.', { code: 'ARGUMENT' })
	}
	const { width, height, data } = image
	const pixels = width * height
	const samples = new Uint8Array(pixels * 3)
	if (background === undefined) {
		for (let pixel = 0; pixel < pixels; pixel += 1) {
			const src = pixel * 4
			const dst = pixel * 3
			samples[dst] = data[src] ?? 0
			samples[dst + 1] = data[src + 1] ?? 0
			samples[dst + 2] = data[src + 2] ?? 0
		}
		return { width, height, samples }
	}
	const [bgR, bgG, bgB] = background
	for (let pixel = 0; pixel < pixels; pixel += 1) {
		const src = pixel * 4
		const dst = pixel * 3
		const alpha = data[src + 3] ?? 255
		if (alpha === 255) {
			samples[dst] = data[src] ?? 0
			samples[dst + 1] = data[src + 1] ?? 0
			samples[dst + 2] = data[src + 2] ?? 0
		} else if (alpha === 0) {
			samples[dst] = bgR
			samples[dst + 1] = bgG
			samples[dst + 2] = bgB
		} else {
			const inverse = 255 - alpha
			samples[dst] = (((data[src] ?? 0) * alpha + bgR * inverse + 127) / 255) | 0
			samples[dst + 1] = (((data[src + 1] ?? 0) * alpha + bgG * inverse + 127) / 255) | 0
			samples[dst + 2] = (((data[src + 2] ?? 0) * alpha + bgB * inverse + 127) / 255) | 0
		}
	}
	return { width, height, samples }
}

/**
 * Draws an 8-bit RGB24 {@link Raster} onto a supplied canvas or a fresh `OffscreenCanvas`.
 *
 * @param raster - Source RGB24 raster
 * @returns Populated `OffscreenCanvas`
 *
 * @example
 * ```ts
 * const canvas = drawRasterToCanvas(raster)
 * ```
 */
export function drawRasterToCanvas(raster: Raster): OffscreenCanvas
/**
 * Draws an 8-bit RGB24 {@link Raster} onto a caller-supplied 2D canvas target.
 *
 * @param raster - Source RGB24 raster
 * @param target - Existing `HTMLCanvasElement` or `OffscreenCanvas` to draw into
 * @returns The supplied canvas target
 */
export function drawRasterToCanvas<TCanvas extends BrowserCanvasTarget>(
	raster: Raster,
	target: TCanvas,
): TCanvas
export function drawRasterToCanvas(
	raster: Raster,
	target?: BrowserCanvasTarget,
): BrowserCanvasTarget {
	checkRaster(raster)
	if (target === undefined && typeof OffscreenCanvas !== 'function') {
		throw new ImageError('OffscreenCanvas is unavailable in this runtime.', { code: 'UNSUPPORTED' })
	}
	const canvas = target ?? new OffscreenCanvas(raster.width, raster.height)
	canvas.width = raster.width
	canvas.height = raster.height
	const context = canvas.getContext('2d', { willReadFrequently: true })
	if (context === null) {
		throw new ImageError('Failed to acquire a 2D rendering context for canvas drawing.', {
			code: 'WRITE',
		})
	}
	try {
		context.putImageData(rasterToImageData(raster), 0, 0)
	} catch (cause) {
		if (isImageError(cause)) throw cause
		throw new ImageError('Failed to write pixel data to canvas context.', {
			code: 'WRITE',
			cause,
		})
	}
	return canvas
}

/**
 * Reads pixels from a 2D canvas target into an 8-bit RGB24 {@link Raster}.
 *
 * @remarks
 * Limits are checked against the selected `region` (or full canvas when omitted) and enforce
 * `4 * width * height` bytes for the browser `getImageData` RGBA allocation. When `limits` is
 * omitted, defaults to {@link BROWSER_IMAGE_LIMITS} (`side: 16_384`, `pixels: 67_108_864`,
 * `bytes: 268_435_456`).
 *
 * @param source - Source `HTMLCanvasElement` or `OffscreenCanvas`
 * @param region - Optional sub-rectangle to read
 * @param background - Optional RGB background color for straight-alpha compositing
 * @param limits - Optional dimension, pixel, and byte caps checked before reading pixels
 * @returns Read RGB24 raster
 *
 * @example
 * ```ts
 * const raster = readCanvasRaster(canvas)
 * ```
 */
export function readCanvasRaster(
	source: BrowserCanvasTarget,
	region?: ImageRegion,
	background?: RGBColor,
	limits?: ImageLimits,
): Raster<ArrayBuffer> {
	if (region !== undefined && !isImageRegion(region)) {
		throw new ImageError('Canvas read region must satisfy ImageRegion.', { code: 'ARGUMENT' })
	}
	if (background !== undefined && !isRGBColor(background)) {
		throw new ImageError('Background color must be a valid RGBColor triple.', { code: 'ARGUMENT' })
	}
	if (limits !== undefined && !isImageLimits(limits)) {
		throw new ImageError('Canvas read limits must be a valid ImageLimits record.', {
			code: 'ARGUMENT',
		})
	}
	const x = region?.x ?? 0
	const y = region?.y ?? 0
	const width = region?.width ?? source.width
	const height = region?.height ?? source.height
	if (
		!isSafeInteger(width) ||
		width <= 0 ||
		!isSafeInteger(height) ||
		height <= 0 ||
		x + width > source.width ||
		y + height > source.height
	) {
		throw new ImageError(
			`Canvas read region (${x},${y} ${width}x${height}) is outside ${source.width}x${source.height}.`,
			{ code: 'ARGUMENT', context: { x, y, width, height } },
		)
	}
	const effectiveLimits = {
		side: limits?.side ?? BROWSER_IMAGE_LIMITS.side,
		pixels: limits?.pixels ?? BROWSER_IMAGE_LIMITS.pixels,
		bytes: limits?.bytes ?? BROWSER_IMAGE_LIMITS.bytes,
	}
	const pixels = width * height
	const rgbaBytes = pixels * 4
	if (
		width > effectiveLimits.side ||
		height > effectiveLimits.side ||
		pixels > effectiveLimits.pixels ||
		!Number.isSafeInteger(rgbaBytes) ||
		rgbaBytes > effectiveLimits.bytes
	) {
		throw new ImageError(
			`Canvas read dimensions ${width}x${height} exceed the configured ImageLimits budget.`,
			{ code: 'LIMIT', context: { width, height, limits: effectiveLimits } },
		)
	}
	const context = source.getContext('2d', { willReadFrequently: true })
	if (context === null) {
		throw new ImageError('Failed to acquire a 2D rendering context for canvas readback.', {
			code: 'READ',
		})
	}
	try {
		return imageDataToRaster(context.getImageData(x, y, width, height), background)
	} catch (cause) {
		if (isImageError(cause)) throw cause
		throw new ImageError('Failed to read pixel data from canvas context.', {
			code: 'READ',
			context: { x, y, width, height },
			cause,
		})
	}
}

/**
 * Converts an 8-bit RGB24 {@link Raster} into a hardware-ready browser `ImageBitmap`.
 *
 * @param raster - Source RGB24 raster
 * @param signal - Optional cancellation signal
 * @returns Decoded `ImageBitmap`
 *
 * @example
 * ```ts
 * const bitmap = await rasterToBitmap(raster)
 * ```
 */
export async function rasterToBitmap(raster: Raster, signal?: AbortSignal): Promise<ImageBitmap> {
	if (signal?.aborted) {
		throw new ImageError('Bitmap creation was aborted.', {
			code: 'ABORT',
			cause: signal.reason,
		})
	}
	if (typeof createImageBitmap !== 'function') {
		throw new ImageError('createImageBitmap is unavailable in this runtime.', {
			code: 'UNSUPPORTED',
		})
	}
	const imageData = rasterToImageData(raster)
	const bitmap = await createImageBitmap(imageData).catch((cause: unknown) => {
		throw new ImageError('Browser failed to create an ImageBitmap from raster data.', {
			code: 'WRITE',
			cause,
		})
	})
	if (signal?.aborted) {
		bitmap.close()
		throw new ImageError('Bitmap creation was aborted.', {
			code: 'ABORT',
			cause: signal.reason,
		})
	}
	return bitmap
}

/**
 * Reads pixels from a browser `ImageBitmap` into an 8-bit RGB24 {@link Raster}.
 *
 * @remarks
 * Validates `limits` and checks `bitmap.width`, `bitmap.height`, pixel area, and `4 * pixels` RGBA
 * byte budget against `limits` (defaulting to {@link BROWSER_IMAGE_LIMITS}: `side: 16_384`,
 * `pixels: 67_108_864`, `bytes: 268_435_456`) before allocating the scratch `OffscreenCanvas`.
 *
 * @param bitmap - Source `ImageBitmap`
 * @param background - Optional RGB background color for straight-alpha compositing
 * @param limits - Optional dimension, pixel, and byte caps checked before allocating a scratch canvas
 * @returns Read RGB24 raster
 *
 * @example
 * ```ts
 * const raster = readBitmapRaster(bitmap)
 * ```
 */
export function readBitmapRaster(
	bitmap: ImageBitmap,
	background?: RGBColor,
	limits?: ImageLimits,
): Raster<ArrayBuffer> {
	if (bitmap.width <= 0 || bitmap.height <= 0) {
		throw new ImageError(
			`Cannot read pixels from a closed or empty ImageBitmap (${bitmap.width}x${bitmap.height}).`,
			{ code: 'READ', context: { width: bitmap.width, height: bitmap.height } },
		)
	}
	if (background !== undefined && !isRGBColor(background)) {
		throw new ImageError('Background color must be a valid RGBColor triple.', { code: 'ARGUMENT' })
	}
	if (limits !== undefined && !isImageLimits(limits)) {
		throw new ImageError('Bitmap read limits must be a valid ImageLimits record.', {
			code: 'ARGUMENT',
		})
	}
	const effectiveLimits = {
		side: limits?.side ?? BROWSER_IMAGE_LIMITS.side,
		pixels: limits?.pixels ?? BROWSER_IMAGE_LIMITS.pixels,
		bytes: limits?.bytes ?? BROWSER_IMAGE_LIMITS.bytes,
	}
	const pixels = bitmap.width * bitmap.height
	const rgbaBytes = pixels * 4
	if (
		bitmap.width > effectiveLimits.side ||
		bitmap.height > effectiveLimits.side ||
		pixels > effectiveLimits.pixels ||
		!Number.isSafeInteger(rgbaBytes) ||
		rgbaBytes > effectiveLimits.bytes
	) {
		throw new ImageError(
			`ImageBitmap dimensions ${bitmap.width}x${bitmap.height} exceed the configured ImageLimits budget.`,
			{
				code: 'LIMIT',
				context: { width: bitmap.width, height: bitmap.height, limits: effectiveLimits },
			},
		)
	}
	if (typeof OffscreenCanvas !== 'function') {
		throw new ImageError('OffscreenCanvas is unavailable in this runtime.', { code: 'UNSUPPORTED' })
	}
	const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
	try {
		const context = canvas.getContext('2d', { willReadFrequently: true })
		if (context === null) {
			throw new ImageError('Failed to acquire a 2D OffscreenCanvas context for bitmap readback.', {
				code: 'READ',
			})
		}
		try {
			context.drawImage(bitmap, 0, 0)
		} catch (cause) {
			throw new ImageError('Failed to draw ImageBitmap onto OffscreenCanvas.', {
				code: 'READ',
				cause,
			})
		}
		return readCanvasRaster(canvas, undefined, background, limits)
	} finally {
		canvas.width = 0
		canvas.height = 0
	}
}

/**
 * Decodes an encoded image `Blob` or byte array into a browser `ImageBitmap` with limit checks.
 *
 * @remarks
 * When `options.limits` is omitted, defaults to {@link BROWSER_IMAGE_LIMITS} (`side: 16_384`,
 * `pixels: 67_108_864`, `bytes: 268_435_456`).
 *
 * @param source - Encoded image `Blob` or byte sequence
 * @param options - Optional raw decoding toggle, allocation limits, and cancellation signal
 * @returns Decoded `ImageBitmap`
 *
 * @example
 * ```ts
 * const bitmap = await decodeBrowserBitmap(bytes, { limits: { side: 4096 } })
 * ```
 */
export async function decodeBrowserBitmap(
	source: Blob | Uint8Array,
	options?: BrowserBitmapDecodeOptions,
): Promise<ImageBitmap> {
	if (options !== undefined && !isBrowserBitmapDecodeOptions(options)) {
		throw new ImageError('decodeBrowserBitmap options must satisfy BrowserBitmapDecodeOptions.', {
			code: 'ARGUMENT',
		})
	}
	const signal = options?.signal
	if (signal?.aborted) {
		throw new ImageError('Browser bitmap decoding was aborted.', {
			code: 'ABORT',
			cause: signal.reason,
		})
	}
	if (!(source instanceof Blob) && !isUint8Array(source)) {
		throw new ImageError('decodeBrowserBitmap requires a Blob or Uint8Array source.', {
			code: 'ARGUMENT',
		})
	}
	if (typeof createImageBitmap !== 'function') {
		throw new ImageError('createImageBitmap is unavailable in this runtime.', {
			code: 'UNSUPPORTED',
		})
	}
	const limits = options?.limits
	const effectiveLimits = {
		side: limits?.side ?? BROWSER_IMAGE_LIMITS.side,
		pixels: limits?.pixels ?? BROWSER_IMAGE_LIMITS.pixels,
		bytes: limits?.bytes ?? BROWSER_IMAGE_LIMITS.bytes,
	}
	const sourceSize = source instanceof Blob ? source.size : source.length
	if (sourceSize > effectiveLimits.bytes) {
		throw new ImageError(
			`Encoded image size (${sourceSize} bytes) exceeds limits.bytes (${effectiveLimits.bytes}).`,
			{ code: 'LIMIT', context: { bytes: sourceSize, limit: effectiveLimits.bytes } },
		)
	}
	const headerBytes =
		source instanceof Blob
			? new Uint8Array(await source.slice(0, Math.min(source.size, 65_536)).arrayBuffer())
			: source
	if (signal?.aborted) {
		throw new ImageError('Browser bitmap decoding was aborted.', {
			code: 'ABORT',
			cause: signal.reason,
		})
	}
	if (detectImageFormat(headerBytes) !== undefined) {
		try {
			readImageDimensions(headerBytes, effectiveLimits)
		} catch (cause) {
			if (isImageError(cause) && cause.code === 'LIMIT') throw cause
		}
	}
	const blob =
		source instanceof Blob
			? source
			: new Blob([
					source.buffer instanceof ArrayBuffer
						? new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
						: Uint8Array.from(source),
				])
	const bitmapOptions: ImageBitmapOptions | undefined = options?.raw
		? { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }
		: undefined
	const bitmap = await createImageBitmap(blob, bitmapOptions).catch((cause: unknown) => {
		throw new ImageError('Browser failed to decode image bytes into an ImageBitmap.', {
			code: 'FORMAT',
			cause,
		})
	})
	if (signal?.aborted) {
		bitmap.close()
		throw new ImageError('Browser bitmap decoding was aborted.', {
			code: 'ABORT',
			cause: signal.reason,
		})
	}
	const pixels = bitmap.width * bitmap.height
	const rgbBytes = pixels * 3
	if (
		bitmap.width > effectiveLimits.side ||
		bitmap.height > effectiveLimits.side ||
		pixels > effectiveLimits.pixels ||
		!Number.isSafeInteger(rgbBytes) ||
		rgbBytes > effectiveLimits.bytes
	) {
		const width = bitmap.width
		const height = bitmap.height
		bitmap.close()
		throw new ImageError(
			`Decoded bitmap dimensions ${width}x${height} exceed the configured ImageLimits budget.`,
			{ code: 'LIMIT', context: { width, height, limits: effectiveLimits } },
		)
	}
	return bitmap
}

/**
 * Decodes an encoded image `Blob` or byte array into an 8-bit RGB24 {@link Raster} through native browser codecs.
 *
 * @param source - Encoded image `Blob` or byte sequence
 * @param options - Optional raw decoding toggle, background color, limits, and cancellation signal
 * @returns Decoded RGB24 raster
 *
 * @example
 * ```ts
 * const raster = await decodeBrowserImage(bytes, { background: [255, 255, 255] })
 * ```
 */
export async function decodeBrowserImage(
	source: Blob | Uint8Array,
	options?: BrowserImageDecodeOptions,
): Promise<Raster<ArrayBuffer>> {
	if (options !== undefined && !isBrowserImageDecodeOptions(options)) {
		throw new ImageError('decodeBrowserImage options must satisfy BrowserImageDecodeOptions.', {
			code: 'ARGUMENT',
		})
	}
	const bitmap = await decodeBrowserBitmap(source, {
		...(options?.raw !== undefined ? { raw: options.raw } : {}),
		...(options?.limits !== undefined ? { limits: options.limits } : {}),
		...(options?.signal !== undefined ? { signal: options.signal } : {}),
	})
	try {
		return readBitmapRaster(bitmap, options?.background, options?.limits)
	} finally {
		bitmap.close()
	}
}

/**
 * Encodes a browser canvas target as a PNG `Blob`.
 *
 * @param source - Source `HTMLCanvasElement` or `OffscreenCanvas`
 * @param signal - Optional cancellation signal
 * @returns Encoded PNG `Blob`
 *
 * @example
 * ```ts
 * const blob = await encodeCanvasPNG(canvas)
 * ```
 */
export async function encodeCanvasPNG(
	source: BrowserCanvasTarget,
	signal?: AbortSignal,
): Promise<Blob> {
	if (signal?.aborted) {
		throw new ImageError('Canvas PNG encoding was aborted.', {
			code: 'ABORT',
			cause: signal.reason,
		})
	}
	const blob =
		'convertToBlob' in source
			? await source.convertToBlob({ type: 'image/png' }).catch((cause: unknown) => {
					throw new ImageError('OffscreenCanvas failed to encode PNG Blob.', {
						code: 'WRITE',
						cause,
					})
				})
			: await new Promise<Blob>((resolve, reject) => {
					try {
						source.toBlob((result) => {
							if (result === null) {
								reject(new ImageError('Canvas failed to encode PNG Blob.', { code: 'WRITE' }))
							} else {
								resolve(result)
							}
						}, 'image/png')
					} catch (cause) {
						reject(new ImageError('Canvas failed to encode PNG Blob.', { code: 'WRITE', cause }))
					}
				})
	if (signal?.aborted) {
		throw new ImageError('Canvas PNG encoding was aborted.', {
			code: 'ABORT',
			cause: signal.reason,
		})
	}
	return blob
}

/**
 * Encodes a browser canvas target as a JPEG `Blob`, refusing silent browser fallback to PNG.
 *
 * @param source - Source `HTMLCanvasElement` or `OffscreenCanvas`
 * @param quality - Optional JPEG encoder quality in `[0, 1]`
 * @param signal - Optional cancellation signal
 * @returns Encoded JPEG `Blob`
 *
 * @example
 * ```ts
 * const blob = await encodeCanvasJPEG(canvas, 0.9)
 * ```
 */
export async function encodeCanvasJPEG(
	source: BrowserCanvasTarget,
	quality?: number,
	signal?: AbortSignal,
): Promise<Blob> {
	if (signal?.aborted) {
		throw new ImageError('Canvas JPEG encoding was aborted.', {
			code: 'ABORT',
			cause: signal.reason,
		})
	}
	if (quality !== undefined && (!isFiniteNumber(quality) || quality < 0 || quality > 1)) {
		throw new ImageError(`JPEG quality must be in [0, 1]; received ${String(quality)}.`, {
			code: 'ARGUMENT',
			context: { quality },
		})
	}
	const blob =
		'convertToBlob' in source
			? await source
					.convertToBlob(
						quality !== undefined ? { type: 'image/jpeg', quality } : { type: 'image/jpeg' },
					)
					.catch((cause: unknown) => {
						throw new ImageError('OffscreenCanvas failed to encode JPEG Blob.', {
							code: 'WRITE',
							cause,
						})
					})
			: await new Promise<Blob>((resolve, reject) => {
					try {
						source.toBlob(
							(result) => {
								if (result === null) {
									reject(new ImageError('Canvas failed to encode JPEG Blob.', { code: 'WRITE' }))
								} else {
									resolve(result)
								}
							},
							'image/jpeg',
							quality,
						)
					} catch (cause) {
						reject(new ImageError('Canvas failed to encode JPEG Blob.', { code: 'WRITE', cause }))
					}
				})
	if (signal?.aborted) {
		throw new ImageError('Canvas JPEG encoding was aborted.', {
			code: 'ABORT',
			cause: signal.reason,
		})
	}
	if (blob.type !== 'image/jpeg') {
		throw new ImageError(
			`Browser canvas JPEG encoding is unsupported (fell back to "${blob.type}").`,
			{ code: 'UNSUPPORTED', context: { expected: 'image/jpeg', actual: blob.type } },
		)
	}
	return blob
}

/**
 * Encodes a browser canvas target as a WebP `Blob`, refusing silent browser fallback to PNG.
 *
 * @param source - Source `HTMLCanvasElement` or `OffscreenCanvas`
 * @param quality - Optional WebP encoder quality in `[0, 1]`
 * @param signal - Optional cancellation signal
 * @returns Encoded WebP `Blob`
 *
 * @example
 * ```ts
 * const blob = await encodeCanvasWebP(canvas, 0.85)
 * ```
 */
export async function encodeCanvasWebP(
	source: BrowserCanvasTarget,
	quality?: number,
	signal?: AbortSignal,
): Promise<Blob> {
	if (signal?.aborted) {
		throw new ImageError('Canvas WebP encoding was aborted.', {
			code: 'ABORT',
			cause: signal.reason,
		})
	}
	if (quality !== undefined && (!isFiniteNumber(quality) || quality < 0 || quality > 1)) {
		throw new ImageError(`WebP quality must be in [0, 1]; received ${String(quality)}.`, {
			code: 'ARGUMENT',
			context: { quality },
		})
	}
	const blob =
		'convertToBlob' in source
			? await source
					.convertToBlob(
						quality !== undefined ? { type: 'image/webp', quality } : { type: 'image/webp' },
					)
					.catch((cause: unknown) => {
						throw new ImageError('OffscreenCanvas failed to encode WebP Blob.', {
							code: 'WRITE',
							cause,
						})
					})
			: await new Promise<Blob>((resolve, reject) => {
					try {
						source.toBlob(
							(result) => {
								if (result === null) {
									reject(new ImageError('Canvas failed to encode WebP Blob.', { code: 'WRITE' }))
								} else {
									resolve(result)
								}
							},
							'image/webp',
							quality,
						)
					} catch (cause) {
						reject(new ImageError('Canvas failed to encode WebP Blob.', { code: 'WRITE', cause }))
					}
				})
	if (signal?.aborted) {
		throw new ImageError('Canvas WebP encoding was aborted.', {
			code: 'ABORT',
			cause: signal.reason,
		})
	}
	if (blob.type !== 'image/webp') {
		throw new ImageError(
			`Browser canvas WebP encoding is unsupported (fell back to "${blob.type}").`,
			{ code: 'UNSUPPORTED', context: { expected: 'image/webp', actual: blob.type } },
		)
	}
	return blob
}

/**
 * Draws an 8-bit RGB24 {@link Raster} onto a temporary `OffscreenCanvas`, encodes it through `encoder`, and returns the encoded bytes.
 *
 * @param raster - Source RGB24 raster
 * @param encoder - Callback encoding the drawn canvas into a `Blob`
 * @param label - Format label used in abort diagnostics
 * @param signal - Optional cancellation signal
 * @returns Encoded image bytes
 *
 * @example
 * ```ts
 * const png = await encodeBrowserRaster(raster, (canvas) => encodeCanvasPNG(canvas), 'PNG')
 * ```
 */
export async function encodeBrowserRaster(
	raster: Raster,
	encoder: (canvas: BrowserCanvasTarget) => Promise<Blob>,
	label: string,
	signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
	if (!isFunction(encoder) || !isString(label) || label.length === 0) {
		throw new ImageError('encodeBrowserRaster requires an encoder callback and non-empty label.', {
			code: 'ARGUMENT',
		})
	}
	if (signal?.aborted) {
		throw new ImageError(`Browser ${label} encoding was aborted.`, {
			code: 'ABORT',
			cause: signal.reason,
		})
	}
	const canvas = drawRasterToCanvas(raster)
	try {
		const blob = await encoder(canvas)
		const buffer = await blob.arrayBuffer()
		if (signal?.aborted) {
			throw new ImageError(`Browser ${label} encoding was aborted.`, {
				code: 'ABORT',
				cause: signal.reason,
			})
		}
		return new Uint8Array(buffer)
	} finally {
		canvas.width = 0
		canvas.height = 0
	}
}

/**
 * Encodes an 8-bit RGB24 {@link Raster} directly to PNG bytes using native browser canvas encoding.
 *
 * @param raster - Source RGB24 raster
 * @param signal - Optional cancellation signal
 * @returns Encoded PNG bytes
 *
 * @example
 * ```ts
 * const png = await encodeBrowserPNG(raster)
 * ```
 */
export async function encodeBrowserPNG(
	raster: Raster,
	signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
	return encodeBrowserRaster(raster, (canvas) => encodeCanvasPNG(canvas, signal), 'PNG', signal)
}

/**
 * Encodes an 8-bit RGB24 {@link Raster} directly to JPEG bytes using native browser canvas encoding.
 *
 * @param raster - Source RGB24 raster
 * @param quality - Optional JPEG encoder quality in `[0, 1]`
 * @param signal - Optional cancellation signal
 * @returns Encoded JPEG bytes
 *
 * @example
 * ```ts
 * const jpeg = await encodeBrowserJPEG(raster, 0.9)
 * ```
 */
export async function encodeBrowserJPEG(
	raster: Raster,
	quality?: number,
	signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
	return encodeBrowserRaster(
		raster,
		(canvas) => encodeCanvasJPEG(canvas, quality, signal),
		'JPEG',
		signal,
	)
}

/**
 * Encodes an 8-bit RGB24 {@link Raster} directly to WebP bytes using native browser canvas encoding.
 *
 * @param raster - Source RGB24 raster
 * @param quality - Optional WebP encoder quality in `[0, 1]`
 * @param signal - Optional cancellation signal
 * @returns Encoded WebP bytes
 *
 * @example
 * ```ts
 * const webp = await encodeBrowserWebP(raster, 0.85)
 * ```
 */
export async function encodeBrowserWebP(
	raster: Raster,
	quality?: number,
	signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
	return encodeBrowserRaster(
		raster,
		(canvas) => encodeCanvasWebP(canvas, quality, signal),
		'WebP',
		signal,
	)
}

/**
 * Resizes an 8-bit RGB24 {@link Raster} through hardware-accelerated browser `OffscreenCanvas` 2D drawing.
 *
 * @param raster - Source RGB24 raster
 * @param width - Target width in pixels
 * @param height - Target height in pixels
 * @param options - Optional smoothing toggle, smoothing quality, and output limits
 * @returns Resized RGB24 raster
 *
 * @example
 * ```ts
 * const resized = resizeBrowserRaster(raster, 64, 64, { smooth: true, quality: 'high' })
 * ```
 */
export function resizeBrowserRaster(
	raster: Raster,
	width: number,
	height: number,
	options?: BrowserResizeOptions,
): Raster<ArrayBuffer> {
	checkRaster(raster)
	if (!isSafeInteger(width) || width <= 0 || !isSafeInteger(height) || height <= 0) {
		throw new ImageError(
			`Target browser resize dimensions must be positive integers; received ${String(width)}x${String(height)}.`,
			{ code: 'ARGUMENT', context: { width, height } },
		)
	}
	if (options !== undefined && !isBrowserResizeOptions(options)) {
		throw new ImageError('resizeBrowserRaster options must satisfy BrowserResizeOptions.', {
			code: 'ARGUMENT',
		})
	}
	const limits = options?.limits
	if (limits !== undefined) {
		const pixels = width * height
		const rgbBytes = pixels * 3
		if (
			(limits.side !== undefined && (width > limits.side || height > limits.side)) ||
			(limits.pixels !== undefined && pixels > limits.pixels) ||
			(limits.bytes !== undefined && (!Number.isSafeInteger(rgbBytes) || rgbBytes > limits.bytes))
		) {
			throw new ImageError(
				`Target browser resize dimensions ${width}x${height} exceed the configured ImageLimits budget.`,
				{ code: 'LIMIT', context: { width, height, limits } },
			)
		}
	}
	if (typeof OffscreenCanvas !== 'function') {
		throw new ImageError('OffscreenCanvas is unavailable in this runtime.', { code: 'UNSUPPORTED' })
	}
	const sourceCanvas = drawRasterToCanvas(raster)
	const targetCanvas = new OffscreenCanvas(width, height)
	try {
		const context = targetCanvas.getContext('2d', { willReadFrequently: true })
		if (context === null) {
			throw new ImageError('Failed to acquire a 2D OffscreenCanvas context for browser resizing.', {
				code: 'WRITE',
			})
		}
		context.imageSmoothingEnabled = options?.smooth ?? true
		context.imageSmoothingQuality = options?.quality ?? 'high'
		try {
			context.drawImage(sourceCanvas, 0, 0, width, height)
		} catch (cause) {
			throw new ImageError('Failed to draw raster onto OffscreenCanvas for resizing.', {
				code: 'WRITE',
				cause,
			})
		}
		return readCanvasRaster(targetCanvas)
	} finally {
		sourceCanvas.width = 0
		sourceCanvas.height = 0
		targetCanvas.width = 0
		targetCanvas.height = 0
	}
}
