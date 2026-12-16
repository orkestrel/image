import { createRasterDecoder, isImageError, PNGEncoder, RasterDecoder } from '@src/core'
import { describe, expect, it } from 'vitest'
import {
	buildImageFixtureCgBIPNG,
	buildImageFixtureGIF,
	buildImageFixtureJPEG,
	buildImageFixturePNG,
	buildImageFixtureRaster,
	buildImageFixtureWebP,
	captureImageFixtureError,
} from '../../setup.js'

describe('RasterDecoder', () => {
	it('detects format, reads dimensions, and decodes PNG and JPEG with grouped options', () => {
		const raster = buildImageFixtureRaster(6, 4)
		const png = new PNGEncoder(raster).encode()
		const pngDecoder = createRasterDecoder(png, { limits: { side: 100 } })
		expect(pngDecoder.format()).toBe('png')
		expect(pngDecoder.dimensions()).toStrictEqual({ width: 6, height: 4, format: 'png' })
		expect(pngDecoder.decode()).toStrictEqual(raster)

		const cgbi = buildImageFixtureCgBIPNG(Uint8Array.of(0, 0, 1))
		expect(
			new RasterDecoder(cgbi, { png: { strict: false, checksum: false } }).decode().samples,
		).toStrictEqual(Uint8Array.of(200, 100, 50, 40, 50, 60))

		const noEOI = buildImageFixtureJPEG({ width: 8, height: 8, omitEOI: true })
		const jpegDecoder = new RasterDecoder(noEOI, { jpeg: { complete: false } })
		expect(jpegDecoder.format()).toBe('jpeg')
		expect(jpegDecoder.dimensions()).toStrictEqual({ width: 8, height: 8, format: 'jpeg' })
		expect(jpegDecoder.decode().samples.length).toBe(192)
	})

	it('reads GIF and WebP dimensions and refuses GIF, WebP, and unknown decoding appropriately', () => {
		const gif = new RasterDecoder(buildImageFixtureGIF(10, 8))
		expect(gif.format()).toBe('gif')
		expect(gif.dimensions()).toStrictEqual({ width: 10, height: 8, format: 'gif' })
		const gifError = captureImageFixtureError(() => gif.decode())
		expect(isImageError(gifError) && gifError.code === 'UNSUPPORTED').toBe(true)

		const webp = new RasterDecoder(buildImageFixtureWebP('vp8x', 12, 14))
		expect(webp.format()).toBe('webp')
		expect(webp.dimensions()).toStrictEqual({ width: 12, height: 14, format: 'webp' })
		const webpError = captureImageFixtureError(() => webp.decode())
		expect(isImageError(webpError) && webpError.code === 'UNSUPPORTED').toBe(true)

		const unknownError = captureImageFixtureError(() =>
			new RasterDecoder(Uint8Array.of(0, 1, 2, 3)).decode(),
		)
		expect(isImageError(unknownError) && unknownError.code === 'FORMAT').toBe(true)
	})

	it('forwards png background option in RasterDecoder', () => {
		const rgba = buildImageFixturePNG({
			width: 1,
			height: 1,
			depth: 8,
			color: 6,
			scanlines: Uint8Array.of(0, 0, 0, 0, 0),
		})
		const decoded = new RasterDecoder(rgba, { png: { background: [12, 34, 56] } }).decode()
		expect(decoded.samples).toStrictEqual(Uint8Array.of(12, 34, 56))
	})
})
