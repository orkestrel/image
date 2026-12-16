import {
	BROWSER_IMAGE_LIMITS,
	decodeBrowserBitmap,
	decodeBrowserImage,
	drawRasterToCanvas,
	encodeBrowserJPEG,
	encodeBrowserPNG,
	encodeBrowserRaster,
	encodeBrowserWebP,
	encodeCanvasJPEG,
	encodeCanvasPNG,
	encodeCanvasWebP,
	imageDataToRaster,
	isBrowserBitmapDecodeOptions,
	isBrowserImageDecodeOptions,
	isBrowserResizeOptions,
	rasterToBitmap,
	rasterToImageData,
	readBitmapRaster,
	readCanvasRaster,
	resizeBrowserRaster,
} from '@src/browser'
import { detectImageFormat, ImageError, isImageError, PNGDecoder, PNGEncoder } from '@src/core'
import { describe, expect, it } from 'vitest'
import { buildImageFixtureRaster, captureImageFixtureError } from '../../setup.js'

describe('src browser image surface', () => {
	it('validates browser option guards and rejects extra own keys', () => {
		const controller = new AbortController()
		expect(
			isBrowserBitmapDecodeOptions({
				raw: true,
				limits: { side: 1024 },
				signal: controller.signal,
			}),
		).toBe(true)
		expect(isBrowserBitmapDecodeOptions({ raw: true, extra: 1 })).toBe(false)
		expect(isBrowserBitmapDecodeOptions({ background: [0, 0, 0] })).toBe(false)
		expect(isBrowserImageDecodeOptions({ raw: false, background: [255, 255, 255] })).toBe(true)
		expect(isBrowserImageDecodeOptions({ background: [255, 255, 255], extra: 1 })).toBe(false)
		expect(isBrowserResizeOptions({ smooth: true, quality: 'high', limits: { side: 512 } })).toBe(
			true,
		)
		expect(isBrowserResizeOptions({ smooth: true, extra: 1 })).toBe(false)
	})

	it('converts between Raster, ImageData, OffscreenCanvas, HTMLCanvasElement, and ImageBitmap', async () => {
		const raster = buildImageFixtureRaster(6, 4)
		const imageData = rasterToImageData(raster)
		expect(imageData.width).toBe(6)
		expect(imageData.height).toBe(4)
		expect(imageDataToRaster(imageData)).toStrictEqual(raster)

		// Straight-alpha compositing over background color.
		const translucent = new ImageData(Uint8ClampedArray.of(200, 100, 0, 128), 1, 1)
		const composited = imageDataToRaster(translucent, [0, 0, 200])
		expect(composited.samples).toStrictEqual(Uint8Array.of(100, 50, 100))

		const offscreen = drawRasterToCanvas(raster)
		expect(readCanvasRaster(offscreen)).toStrictEqual(raster)
		const sub = readCanvasRaster(offscreen, { x: 1, y: 1, width: 2, height: 2 })
		expect(sub.width).toBe(2)
		expect(sub.height).toBe(2)

		const element = document.createElement('canvas')
		expect(drawRasterToCanvas(raster, element)).toBe(element)
		expect(readCanvasRaster(element)).toStrictEqual(raster)

		const bitmap = await rasterToBitmap(raster)
		try {
			expect(readBitmapRaster(bitmap)).toStrictEqual(raster)
		} finally {
			bitmap.close()
		}
		expect(() => readBitmapRaster(bitmap)).toThrow(ImageError)
	})

	it('decodes and encodes PNG, JPEG, and WebP in Chromium and enforces limits and aborts', async () => {
		const raster = buildImageFixtureRaster(8, 6)
		const pngBytes = new PNGEncoder(raster).encode()

		const bitmap = await decodeBrowserBitmap(pngBytes, { raw: true, limits: { side: 64 } })
		expect(bitmap.width).toBe(8)
		expect(bitmap.height).toBe(6)
		bitmap.close()

		const decodedFromBytes = await decodeBrowserImage(pngBytes, { raw: true })
		expect(decodedFromBytes).toStrictEqual(raster)
		const decodedFromBlob = await decodeBrowserImage(new Blob([pngBytes], { type: 'image/png' }), {
			raw: true,
		})
		expect(decodedFromBlob).toStrictEqual(raster)

		// Invalid source rejects with ImageError('ARGUMENT') rather than throwing raw TypeError.
		await expect(Reflect.apply(decodeBrowserBitmap, undefined, [null])).rejects.toSatisfy(
			(error: unknown) => isImageError(error) && error.code === 'ARGUMENT',
		)

		// Limit refusal closes bitmap cleanly and raises LIMIT.
		await expect(decodeBrowserBitmap(pngBytes, { limits: { side: 4 } })).rejects.toSatisfy(
			(error: unknown) => isImageError(error) && error.code === 'LIMIT',
		)

		const aborted = new AbortController()
		aborted.abort('cancelled')
		await expect(decodeBrowserImage(pngBytes, { signal: aborted.signal })).rejects.toSatisfy(
			(error: unknown) => isImageError(error) && error.code === 'ABORT',
		)

		const canvas = drawRasterToCanvas(raster)
		const pngBlob = await encodeCanvasPNG(canvas)
		const jpegBlob = await encodeCanvasJPEG(canvas, 0.9)
		const webpBlob = await encodeCanvasWebP(canvas, 0.85)
		expect(pngBlob.type).toBe('image/png')
		expect(jpegBlob.type).toBe('image/jpeg')
		expect(webpBlob.type).toBe('image/webp')

		const browserPNG = await encodeBrowserPNG(raster)
		const browserJPEG = await encodeBrowserJPEG(raster, 0.9)
		const browserWebP = await encodeBrowserWebP(raster, 0.85)
		expect(detectImageFormat(browserPNG)).toBe('png')
		expect(detectImageFormat(browserJPEG)).toBe('jpeg')
		expect(detectImageFormat(browserWebP)).toBe('webp')
		expect(new PNGDecoder(browserPNG).decode()).toStrictEqual(raster)
	})

	it('resizes rasters on OffscreenCanvas and enforces output limits', () => {
		const raster = buildImageFixtureRaster(8, 8)
		const resized = resizeBrowserRaster(raster, 4, 4, { smooth: true, quality: 'high' })
		expect(resized.width).toBe(4)
		expect(resized.height).toBe(4)
		expect(resized.samples.length).toBe(48)
		const limitError = captureImageFixtureError(() =>
			resizeBrowserRaster(raster, 16, 16, { limits: { side: 8 } }),
		)
		expect(isImageError(limitError) && limitError.code === 'LIMIT').toBe(true)
	})

	it('refuses oversized PNG headers before bitmap decode and fast-paths opaque and transparent alpha', async () => {
		const raster = buildImageFixtureRaster(16, 16)
		const pngBytes = new PNGEncoder(raster).encode()
		// Corrupt the IDAT payload after IHDR so createImageBitmap would fail with FORMAT if header limits did not run first.
		const corruptedAfterIHDR = Uint8Array.from(pngBytes, (byte, index) =>
			index >= 41 ? 0xff : byte,
		)
		await expect(
			decodeBrowserBitmap(corruptedAfterIHDR, { limits: { side: 8 } }),
		).rejects.toSatisfy((error: unknown) => isImageError(error) && error.code === 'LIMIT')
		await expect(
			decodeBrowserBitmap(new Blob([corruptedAfterIHDR], { type: 'image/png' }), {
				limits: { side: 8 },
			}),
		).rejects.toSatisfy((error: unknown) => isImageError(error) && error.code === 'LIMIT')

		const aborted = new AbortController()
		aborted.abort('pre-alloc')
		await expect(encodeBrowserPNG(raster, aborted.signal)).rejects.toSatisfy(
			(error: unknown) => isImageError(error) && error.code === 'ABORT',
		)
		await expect(encodeBrowserJPEG(raster, 0.9, aborted.signal)).rejects.toSatisfy(
			(error: unknown) => isImageError(error) && error.code === 'ABORT',
		)
		await expect(encodeBrowserWebP(raster, 0.85, aborted.signal)).rejects.toSatisfy(
			(error: unknown) => isImageError(error) && error.code === 'ABORT',
		)

		// Verify alpha=255 (opaque), alpha=0 (transparent), and alpha=128 (translucent) compositing.
		const mixed = new ImageData(
			Uint8ClampedArray.of(10, 20, 30, 255, 99, 88, 77, 0, 200, 100, 0, 128),
			3,
			1,
		)
		const out = imageDataToRaster(mixed, [40, 50, 200])
		expect(out.samples).toStrictEqual(Uint8Array.of(10, 20, 30, 40, 50, 200, 120, 75, 100))
	})

	it('enforces region and RGBA byte limits in readCanvasRaster and pre-canvas limits in readBitmapRaster', async () => {
		expect(Object.isFrozen(BROWSER_IMAGE_LIMITS)).toBe(true)
		expect(BROWSER_IMAGE_LIMITS).toStrictEqual({
			side: 16_384,
			pixels: 67_108_864,
			bytes: 268_435_456,
		})

		const raster10 = buildImageFixtureRaster(10, 10)
		const canvas = drawRasterToCanvas(raster10)
		// Region 4x4 fits within side: 4, pixels: 16, bytes: 64 even when source canvas is 10x10.
		const regionRead = readCanvasRaster(canvas, { x: 1, y: 1, width: 4, height: 4 }, undefined, {
			side: 4,
			pixels: 16,
			bytes: 64,
		})
		expect(regionRead.width).toBe(4)
		expect(regionRead.height).toBe(4)

		// 4x4 getImageData allocates 4 * 16 = 64 bytes, so bytes: 63 throws LIMIT (even though RGB is 48 bytes).
		const canvasByteErr = captureImageFixtureError(() =>
			readCanvasRaster(canvas, { x: 0, y: 0, width: 4, height: 4 }, undefined, { bytes: 63 }),
		)
		expect(isImageError(canvasByteErr) && canvasByteErr.code === 'LIMIT').toBe(true)
		const canvasArgErr = captureImageFixtureError(() =>
			readCanvasRaster(canvas, undefined, undefined, { side: 0 }),
		)
		expect(isImageError(canvasArgErr) && canvasArgErr.code === 'ARGUMENT').toBe(true)

		const bitmap = await rasterToBitmap(raster10)
		try {
			expect(
				readBitmapRaster(bitmap, undefined, { side: 10, pixels: 100, bytes: 400 }),
			).toStrictEqual(raster10)
			const bitmapSideErr = captureImageFixtureError(() =>
				readBitmapRaster(bitmap, undefined, { side: 9 }),
			)
			expect(isImageError(bitmapSideErr) && bitmapSideErr.code === 'LIMIT').toBe(true)
			const bitmapBytesErr = captureImageFixtureError(() =>
				readBitmapRaster(bitmap, undefined, { bytes: 399 }),
			)
			expect(isImageError(bitmapBytesErr) && bitmapBytesErr.code === 'LIMIT').toBe(true)
			const bitmapArgErr = captureImageFixtureError(() =>
				readBitmapRaster(bitmap, undefined, { side: -1 }),
			)
			expect(isImageError(bitmapArgErr) && bitmapArgErr.code === 'ARGUMENT').toBe(true)
		} finally {
			bitmap.close()
		}

		const encoded = await encodeBrowserRaster(raster10, (target) => encodeCanvasPNG(target), 'PNG')
		expect(new PNGDecoder(encoded).decode()).toStrictEqual(raster10)
	})
})
