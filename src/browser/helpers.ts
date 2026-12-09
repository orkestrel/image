import type { ImageRegion, Raster, RGBColor } from '@src/core'
import type {
	BrowserBitmapDecodeOptions,
	BrowserCanvasTarget,
	BrowserImageDecodeOptions,
	BrowserResizeOptions,
} from './types.js'
import { isFiniteNumber, isSafeInteger, isUint8Array } from '@orkestrel/contract'
import { checkRaster, ImageError, isImageRegion, isRGBColor } from '@src/core'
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
	const { width, height, samples } = raster
	const rgba = new Uint8ClampedArray(width * height * 4)
	for (let pixel = 0; pixel < width * height; pixel += 1) {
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
	const samples = new Uint8Array(width * height * 3)
	if (background === undefined) {
		for (let pixel = 0; pixel < width * height; pixel += 1) {
			const src = pixel * 4
			const dst = pixel * 3
			samples[dst] = data[src] ?? 0
			samples[dst + 1] = data[src + 1] ?? 0
			samples[dst + 2] = data[src + 2] ?? 0
		}
		return { width, height, samples }
	}
	const [bgR, bgG, bgB] = background
	for (let pixel = 0; pixel < width * height; pixel += 1) {
		const src = pixel * 4
		const dst = pixel * 3
		const alpha = data[src + 3] ?? 255
		const inverse = 255 - alpha
		samples[dst] = Math.round(((data[src] ?? 0) * alpha + bgR * inverse) / 255)
		samples[dst + 1] = Math.round(((data[src + 1] ?? 0) * alpha + bgG * inverse) / 255)
		samples[dst + 2] = Math.round(((data[src + 2] ?? 0) * alpha + bgB * inverse) / 255)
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
	const canvas = target ?? new OffscreenCanvas(raster.width, raster.height)
	canvas.width = raster.width
	canvas.height = raster.height
	const context = canvas.getContext('2d')
	if (context === null) {
		throw new ImageError('Failed to acquire a 2D rendering context for canvas drawing.', {
			code: 'WRITE',
		})
	}
	context.putImageData(rasterToImageData(raster), 0, 0)
	return canvas
}

/**
 * Reads pixels from a 2D canvas target into an 8-bit RGB24 {@link Raster}.
 *
 * @param source - Source `HTMLCanvasElement` or `OffscreenCanvas`
 * @param region - Optional sub-rectangle to read
 * @param background - Optional RGB background color for straight-alpha compositing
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
): Raster<ArrayBuffer> {
	if (region !== undefined && !isImageRegion(region)) {
		throw new ImageError('Canvas read region must satisfy ImageRegion.', { code: 'ARGUMENT' })
	}
	if (background !== undefined && !isRGBColor(background)) {
		throw new ImageError('Background color must be a valid RGBColor triple.', { code: 'ARGUMENT' })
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
	const context = source.getContext('2d')
	if (context === null) {
		throw new ImageError('Failed to acquire a 2D rendering context for canvas readback.', {
			code: 'READ',
		})
	}
	try {
		return imageDataToRaster(context.getImageData(x, y, width, height), background)
	} catch (cause) {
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
	const imageData = rasterToImageData(raster)
	const bitmap = await createImageBitmap(imageData)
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
 * @param bitmap - Source `ImageBitmap`
 * @param background - Optional RGB background color for straight-alpha compositing
 * @returns Read RGB24 raster
 *
 * @example
 * ```ts
 * const raster = readBitmapRaster(bitmap)
 * ```
 */
export function readBitmapRaster(bitmap: ImageBitmap, background?: RGBColor): Raster<ArrayBuffer> {
	if (bitmap.width <= 0 || bitmap.height <= 0) {
		throw new ImageError(
			`Cannot read pixels from a closed or empty ImageBitmap (${bitmap.width}x${bitmap.height}).`,
			{ code: 'READ', context: { width: bitmap.width, height: bitmap.height } },
		)
	}
	if (background !== undefined && !isRGBColor(background)) {
		throw new ImageError('Background color must be a valid RGBColor triple.', { code: 'ARGUMENT' })
	}
	const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
	const context = canvas.getContext('2d')
	if (context === null) {
		throw new ImageError('Failed to acquire a 2D OffscreenCanvas context for bitmap readback.', {
			code: 'READ',
		})
	}
	context.drawImage(bitmap, 0, 0)
	return readCanvasRaster(canvas, undefined, background)
}

/**
 * Decodes an encoded image `Blob` or byte array into a browser `ImageBitmap` with limit checks.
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
	const limits = options?.limits
	const sourceSize = source instanceof Blob ? source.size : source.length
	if (limits?.bytes !== undefined && sourceSize > limits.bytes) {
		throw new ImageError(
			`Encoded image size (${sourceSize} bytes) exceeds limits.bytes (${limits.bytes}).`,
			{ code: 'LIMIT', context: { bytes: sourceSize, limit: limits.bytes } },
		)
	}
	const blob = source instanceof Blob ? source : new Blob([Uint8Array.from(source)])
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
	if (limits !== undefined) {
		const pixels = bitmap.width * bitmap.height
		const rgbBytes = pixels * 3
		if (
			(limits.side !== undefined && (bitmap.width > limits.side || bitmap.height > limits.side)) ||
			(limits.pixels !== undefined && pixels > limits.pixels) ||
			(limits.bytes !== undefined && (!Number.isSafeInteger(rgbBytes) || rgbBytes > limits.bytes))
		) {
			const width = bitmap.width
			const height = bitmap.height
			bitmap.close()
			throw new ImageError(
				`Decoded bitmap dimensions ${width}x${height} exceed the configured ImageLimits budget.`,
				{ code: 'LIMIT', context: { width, height, limits } },
			)
		}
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
		return readBitmapRaster(bitmap, options?.background)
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
		source instanceof OffscreenCanvas
			? await source.convertToBlob({ type: 'image/png' })
			: await new Promise<Blob>((resolve, reject) => {
					source.toBlob((result) => {
						if (result === null) {
							reject(new ImageError('Canvas failed to encode PNG Blob.', { code: 'WRITE' }))
						} else {
							resolve(result)
						}
					}, 'image/png')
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
		source instanceof OffscreenCanvas
			? await source.convertToBlob(
					quality !== undefined ? { type: 'image/jpeg', quality } : { type: 'image/jpeg' },
				)
			: await new Promise<Blob>((resolve, reject) => {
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
		source instanceof OffscreenCanvas
			? await source.convertToBlob(
					quality !== undefined ? { type: 'image/webp', quality } : { type: 'image/webp' },
				)
			: await new Promise<Blob>((resolve, reject) => {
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
	const canvas = drawRasterToCanvas(raster)
	const blob = await encodeCanvasPNG(canvas, signal)
	return new Uint8Array(await blob.arrayBuffer())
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
	const canvas = drawRasterToCanvas(raster)
	const blob = await encodeCanvasJPEG(canvas, quality, signal)
	return new Uint8Array(await blob.arrayBuffer())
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
	const canvas = drawRasterToCanvas(raster)
	const blob = await encodeCanvasWebP(canvas, quality, signal)
	return new Uint8Array(await blob.arrayBuffer())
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
	const sourceCanvas = drawRasterToCanvas(raster)
	const targetCanvas = new OffscreenCanvas(width, height)
	const context = targetCanvas.getContext('2d')
	if (context === null) {
		throw new ImageError('Failed to acquire a 2D OffscreenCanvas context for browser resizing.', {
			code: 'WRITE',
		})
	}
	context.imageSmoothingEnabled = options?.smooth ?? true
	context.imageSmoothingQuality = options?.quality ?? 'high'
	context.drawImage(sourceCanvas, 0, 0, width, height)
	return readCanvasRaster(targetCanvas)
}
