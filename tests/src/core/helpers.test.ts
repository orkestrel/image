import {
	buildPNGChunk,
	checkRaster,
	composeRasters,
	computeAdler32,
	computeBicubicWeights,
	computeCRC32,
	computeJPEGIDCT,
	computeJPEGIDCTPass,
	computeResampleValue,
	cropRaster,
	detectImageFormat,
	detectImageMIME,
	encodePNGRow,
	encodePNGStream,
	isImageError,
	matchesGIF,
	matchesJPEG,
	matchesPNG,
	matchesWebP,
	PNG_FILTERS,
	PNGDecoder,
	PNGEncoder,
	predictPNGPaeth,
	readGIFHeader,
	readImageDimensions,
	readJPEGHeader,
	readPNGFile,
	readPNGHeader,
	readPNGPixels,
	readPNGSample,
	readWebPHeader,
	resizeRasterArea,
	resizeRasterBicubic,
	scanPNGChunks,
	shrinkRaster,
	unfilterPNG,
	unfilterPNGRow,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import {
	buildImageFixtureCgBIPNG,
	buildImageFixtureGIF,
	buildImageFixtureJPEG,
	buildImageFixturePNG,
	buildImageFixtureRaster,
	buildImageFixtureWebP,
	captureImageFixtureError,
	yieldImageFixtureStrips,
} from '../../setup.js'

describe('core image helpers', () => {
	it('detects PNG, JPEG, GIF, and WebP signatures and MIME types', () => {
		const png = new PNGEncoder(buildImageFixtureRaster(2, 2)).encode()
		const jpeg = buildImageFixtureJPEG({ width: 8, height: 8 })
		const gif = buildImageFixtureGIF(12, 9)
		const webp = buildImageFixtureWebP('vp8l', 20, 14)

		expect(matchesPNG(png)).toBe(true)
		expect(matchesJPEG(jpeg)).toBe(true)
		expect(matchesGIF(gif)).toBe(true)
		expect(matchesWebP(webp)).toBe(true)
		expect(detectImageFormat(png)).toBe('png')
		expect(detectImageFormat(jpeg)).toBe('jpeg')
		expect(detectImageFormat(gif)).toBe('gif')
		expect(detectImageFormat(webp)).toBe('webp')
		expect(detectImageFormat(Uint8Array.of(1, 2, 3))).toBeUndefined()
		expect(detectImageMIME(png)).toBe('image/png')
		expect(detectImageMIME(jpeg)).toBe('image/jpeg')
		expect(detectImageMIME(gif)).toBe('image/gif')
		expect(detectImageMIME(webp)).toBe('image/webp')
		expect(detectImageMIME(Uint8Array.of(1, 2, 3))).toBeUndefined()
	})

	it('reads PNG, JPEG, GIF, and WebP header dimensions and enforces limits', () => {
		const png = new PNGEncoder(buildImageFixtureRaster(13, 11)).encode()
		const jpeg = buildImageFixtureJPEG({ width: 16, height: 10 })
		const gif = buildImageFixtureGIF(24, 18)
		const vp8 = buildImageFixtureWebP('vp8', 32, 20)
		const vp8l = buildImageFixtureWebP('vp8l', 33, 21)
		const vp8x = buildImageFixtureWebP('vp8x', 300, 200)

		expect(readPNGHeader(png)).toStrictEqual({
			width: 13,
			height: 11,
			depth: 8,
			color: 2,
			interlaced: false,
		})
		expect(readJPEGHeader(jpeg).width).toBe(16)
		expect(readJPEGHeader(jpeg).height).toBe(10)
		expect(readGIFHeader(gif)).toStrictEqual({ width: 24, height: 18, format: 'gif' })
		expect(readWebPHeader(vp8)).toStrictEqual({ width: 32, height: 20, format: 'webp' })
		expect(readWebPHeader(vp8l)).toStrictEqual({ width: 33, height: 21, format: 'webp' })
		expect(readWebPHeader(vp8x)).toStrictEqual({ width: 300, height: 200, format: 'webp' })
		expect(readImageDimensions(png)).toStrictEqual({ width: 13, height: 11, format: 'png' })
		expect(readImageDimensions(jpeg)).toStrictEqual({ width: 16, height: 10, format: 'jpeg' })
		expect(readImageDimensions(gif)).toStrictEqual({ width: 24, height: 18, format: 'gif' })
		expect(readImageDimensions(vp8x)).toStrictEqual({ width: 300, height: 200, format: 'webp' })

		const dimError = captureImageFixtureError(() => readImageDimensions(vp8x, { side: 100 }))
		expect(isImageError(dimError) && dimError.code === 'LIMIT').toBe(true)

		// Reject non-marker bytes right after SOI and SOS before SOF.
		const badPostSOI = captureImageFixtureError(() =>
			readJPEGHeader(
				Uint8Array.of(0xff, 0xd8, 0x00, 0xff, 0xc0, 0x00, 11, 8, 0, 8, 0, 8, 1, 1, 0x11, 0),
			),
		)
		expect(isImageError(badPostSOI) && badPostSOI.code === 'FORMAT').toBe(true)
		const preSOFSOS = captureImageFixtureError(() =>
			readJPEGHeader(Uint8Array.of(0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, 0xff, 0xc0)),
		)
		expect(isImageError(preSOFSOS) && preSOFSOS.code === 'FORMAT').toBe(true)
	})

	it('computes IEEE 802.3 CRC-32 and RFC 1950 Adler-32 checksums', () => {
		const iend = Uint8Array.of(73, 69, 78, 68)
		expect(computeCRC32(iend)).toBe(0xae42_6082)
		const first = computeCRC32(iend.subarray(0, 2))
		expect(computeCRC32(iend.subarray(2), first)).toBe(0xae42_6082)
		expect(computeAdler32(new TextEncoder().encode('Wikipedia'))).toBe(0x11e6_0398)
	})

	it('builds and scans PNG chunks and parses strict versus CgBI PNG files', () => {
		const iend = buildPNGChunk('IEND', new Uint8Array(0))
		expect(iend.length).toBe(12)
		const png = new PNGEncoder(buildImageFixtureRaster(4, 3)).encode()
		const chunks = scanPNGChunks(png)
		expect(chunks.map((chunk) => chunk.tag)).toStrictEqual(['IHDR', 'IDAT', 'IEND'])

		const tampered = png.slice()
		tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 1
		const scanError = captureImageFixtureError(() => scanPNGChunks(tampered))
		expect(isImageError(scanError) && scanError.code === 'FORMAT').toBe(true)

		const cgbi = buildImageFixtureCgBIPNG(Uint8Array.of(0, 0, 1))
		const relaxed = readPNGFile(cgbi, { strict: false, checksum: false })
		expect(relaxed.wrapped).toBe(false)
		expect(relaxed.palette.subarray(0, 6)).toStrictEqual(Uint8Array.of(200, 100, 50, 40, 50, 60))
		const strictError = captureImageFixtureError(() =>
			readPNGFile(cgbi, { strict: true, checksum: true }),
		)
		expect(isImageError(strictError) && strictError.code === 'FORMAT').toBe(true)
	})

	it('round-trips all five PNG row filters, Paeth predictor, and sub-8-bit samples', () => {
		expect(predictPNGPaeth(10, 20, 15)).toBe(15)
		expect(predictPNGPaeth(10, 20, 25)).toBe(10)
		expect(predictPNGPaeth(20, 10, 25)).toBe(10)
		const previous = Uint8Array.of(10, 20, 30, 40, 50, 60)
		const current = Uint8Array.of(15, 25, 35, 42, 55, 68)
		for (const filter of PNG_FILTERS) {
			const encoded = encodePNGRow(filter, current, previous, 3)
			expect(unfilterPNGRow(filter, encoded, previous, 3)).toStrictEqual(current)
		}
		expect(unfilterPNG(Uint8Array.of(1, 5, 1, 2, 3, 1), 0, 2, 2, 1)).toStrictEqual(
			Uint8Array.of(5, 6, 8, 7),
		)
		expect(readPNGSample(Uint8Array.of(0b1101_0010), 0, 1, 2)).toBe(1)
		expect(readPNGSample(Uint8Array.of(0xab, 0xcd), 0, 0, 16)).toBe(0xab)

		const grayPNG = buildImageFixturePNG({
			width: 2,
			height: 1,
			depth: 8,
			color: 0,
			scanlines: Uint8Array.of(0, 7, 9),
		})
		const file = readPNGFile(grayPNG)
		expect(readPNGPixels(Uint8Array.of(7, 9), 2, 1, 2, file)).toStrictEqual(
			Uint8Array.of(7, 7, 7, 9, 9, 9),
		)
	})

	it('streams synchronous and asynchronous PNG strips and respects AbortSignal', async () => {
		const raster = buildImageFixtureRaster(4, 4)
		const top = cropRaster(raster, { x: 0, y: 0, width: 4, height: 2 })
		const bottom = cropRaster(raster, { x: 0, y: 2, width: 4, height: 2 })
		const syncPNG = await encodePNGStream(4, 4, [top, bottom])
		expect(new PNGDecoder(syncPNG).decode().samples).toStrictEqual(raster.samples)

		const asyncPNG = await encodePNGStream(4, 4, yieldImageFixtureStrips([top, bottom]))
		expect(new PNGDecoder(asyncPNG).decode().samples).toStrictEqual(raster.samples)

		const controller = new AbortController()
		controller.abort('stop')
		await expect(encodePNGStream(4, 4, [top, bottom], controller.signal)).rejects.toMatchObject({
			code: 'ABORT',
		})

		// Fail fast with FORMAT as soon as cumulative strip rows exceed declared height.
		await expect(encodePNGStream(4, 3, [top, bottom])).rejects.toMatchObject({
			code: 'FORMAT',
		})
	})

	it('computes overflow-safe integer JPEG IDCT for normal and extreme quantizers', () => {
		expect(computeJPEGIDCTPass(1, 0, 0, 0, 0, 0, 0, 0)).toStrictEqual([
			4096, 4096, 4096, 4096, 0, 0, 0, 0,
		])
		const zeroBlock = computeJPEGIDCT(new Int16Array(64), new Uint16Array(64).fill(1))
		expect(zeroBlock.every((sample) => sample === 128)).toBe(true)

		// Extreme synthetic Int32Array quantizer values that would overflow 32-bit signed shifts.
		const extremePos = new Int16Array(64)
		extremePos[0] = 1000
		const bigQuant = new Int32Array(64).fill(1_000_000)
		expect(computeJPEGIDCT(extremePos, bigQuant).every((sample) => sample === 255)).toBe(true)

		const extremeNeg = new Int16Array(64)
		extremeNeg[0] = -1000
		expect(computeJPEGIDCT(extremeNeg, bigQuant).every((sample) => sample === 0)).toBe(true)
	})

	it('resizes, shrinks with partial edge divisors, crops, and composites rasters', () => {
		const raster = buildImageFixtureRaster(5, 5)
		expect(() => checkRaster(raster)).not.toThrow()
		expect(computeBicubicWeights(4, 2).weights.subarray(0, 4)).toStrictEqual(
			Int32Array.of(1_923_834, 1_923_834, 502_623, -155_987),
		)
		expect(
			computeResampleValue(Uint8Array.of(10, 20), 0, 1, Int32Array.of(2 ** 21, 2 ** 21), 0, 2),
		).toBe(15)

		const bicubic = resizeRasterBicubic(raster, 3, 4)
		expect(bicubic.width).toBe(3)
		expect(bicubic.height).toBe(4)
		expect(bicubic.samples.length).toBe(36)
		expect(resizeRasterBicubic(raster, 5, 5).samples).toStrictEqual(raster.samples)

		const area = resizeRasterArea(raster, 2, 3)
		expect(area.width).toBe(2)
		expect(area.height).toBe(3)
		expect(area.samples.length).toBe(18)

		// 3x1 raster [100,0,0 | 200,0,0 | 60,0,0] shrunk by factor 2:
		// cell 0 averages 2 pixels (100+200)/2 = 150; partial edge cell 1 averages 1 pixel 60/1 = 60.
		const edgeRaster = {
			width: 3,
			height: 1,
			samples: Uint8Array.of(100, 0, 0, 200, 0, 0, 60, 0, 0),
		}
		const shrunk = shrinkRaster(edgeRaster, 2)
		expect(shrunk.width).toBe(2)
		expect(shrunk.height).toBe(1)
		expect(shrunk.samples).toStrictEqual(Uint8Array.of(150, 0, 0, 60, 0, 0))

		const cropped = cropRaster(raster, { x: 1, y: 2, width: 2, height: 2 })
		expect(cropped.width).toBe(2)
		expect(cropped.height).toBe(2)

		const tile = { width: 1, height: 1, samples: Uint8Array.of(10, 20, 30) }
		const composed = composeRasters({
			width: 2,
			height: 1,
			background: [200, 200, 200],
			layers: [{ raster: tile, x: 1, y: 0 }],
		})
		expect(composed.samples).toStrictEqual(Uint8Array.of(200, 200, 200, 10, 20, 30))
	})
})
