import {
	buildPNGChunk,
	buildPNGImage,
	checkRaster,
	composeRasters,
	computeAdler32,
	computeBicubicWeights,
	computeCRC32,
	computeJPEGIDCT,
	computeJPEGIDCTPass,
	computePNGScanlineBytes,
	computeResampleValue,
	CRC32_TABLES,
	cropRaster,
	detectImageFormat,
	detectImageMIME,
	encodePNGRow,
	encodePNGScanlines,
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
	readPNGRaster,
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
	joinImageFixtureBytes,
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

	it('returns an independently owned stream buffer from readPNGFile for single and multi IDAT PNGs', () => {
		const raster = buildImageFixtureRaster(4, 3)
		const singleIDAT = new PNGEncoder(raster).encode()
		const singleFile = readPNGFile(singleIDAT)
		expect(singleFile.stream.buffer).not.toBe(singleIDAT.buffer)
		expect(singleFile.stream.byteOffset).toBe(0)
		expect(singleFile.stream.byteLength).toBe(singleFile.stream.buffer.byteLength)
		singleFile.stream.fill(0)
		expect(new PNGDecoder(singleIDAT).decode()).toStrictEqual(raster)

		const ihdr = new Uint8Array(13)
		const view = new DataView(ihdr.buffer)
		view.setUint32(0, raster.width, false)
		view.setUint32(4, raster.height, false)
		ihdr[8] = 8
		ihdr[9] = 2
		const compressed = readPNGFile(singleIDAT).stream
		const splitAt = compressed.length >> 1
		const multiParts = [
			Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
			buildPNGChunk('IHDR', ihdr),
			buildPNGChunk('IDAT', compressed.subarray(0, splitAt)),
			buildPNGChunk('IDAT', compressed.subarray(splitAt)),
			buildPNGChunk('IEND', new Uint8Array(0)),
		]
		const multiIDAT = joinImageFixtureBytes(multiParts)
		const multiFile = readPNGFile(multiIDAT)
		expect(multiFile.stream.buffer).not.toBe(multiIDAT.buffer)
		expect(multiFile.stream.byteOffset).toBe(0)
		expect(multiFile.stream.byteLength).toBe(multiFile.stream.buffer.byteLength)
		multiFile.stream.fill(0)
		expect(new PNGDecoder(multiIDAT).decode()).toStrictEqual(raster)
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

		// Fail fast with ARGUMENT as soon as cumulative strip rows exceed declared height.
		await expect(encodePNGStream(4, 3, [top, bottom])).rejects.toMatchObject({
			code: 'ARGUMENT',
		})
		// Fail consistently with ARGUMENT when strip rows fall short of declared height.
		await expect(encodePNGStream(4, 5, [top, bottom])).rejects.toMatchObject({
			code: 'ARGUMENT',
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

	it('enforces PNG_SAMPLE_LIMIT in resamplers and preserves rolling bicubic, area, CRC-32, Adler-32, and compose fidelity', () => {
		const tiny = buildImageFixtureRaster(1, 1)
		const bicubicLimit = captureImageFixtureError(() => resizeRasterBicubic(tiny, 65_536, 65_536))
		expect(isImageError(bicubicLimit) && bicubicLimit.code === 'LIMIT').toBe(true)
		const areaLimit = captureImageFixtureError(() => resizeRasterArea(tiny, 65_536, 65_536))
		expect(isImageError(areaLimit) && areaLimit.code === 'LIMIT').toBe(true)

		// Exercise rolling ring buffer across odd/prime row heights 1..17 and tall-to-wide resizes.
		for (let h = 1; h <= 17; h += 4) {
			const src = buildImageFixtureRaster(13, h)
			const resized = resizeRasterBicubic(src, 9, Math.max(1, Math.floor(h / 2) + 1))
			expect(resized.samples.length).toBe(resized.width * resized.height * 3)
			const areaResized = resizeRasterArea(src, 7, Math.max(1, Math.floor(h / 2) + 1))
			expect(areaResized.samples.length).toBe(areaResized.width * areaResized.height * 3)
		}
		const tall = buildImageFixtureRaster(16, 128)
		const wide = resizeRasterBicubic(tall, 64, 16)
		expect(wide.width).toBe(64)
		expect(wide.height).toBe(16)
		expect(wide.samples.length).toBe(64 * 16 * 3)

		// Uniform color must stay exact through both bicubic and area resampling.
		const solid = {
			width: 12,
			height: 12,
			samples: Uint8Array.from({ length: 12 * 12 * 3 }, (_, i) =>
				i % 3 === 0 ? 42 : i % 3 === 1 ? 128 : 210,
			),
		}
		const solidBicubic = resizeRasterBicubic(solid, 5, 7)
		const solidArea = resizeRasterArea(solid, 5, 7)
		for (let p = 0; p < 35; p += 1) {
			expect(solidBicubic.samples.subarray(p * 3, p * 3 + 3)).toStrictEqual(
				Uint8Array.of(42, 128, 210),
			)
			expect(solidArea.samples.subarray(p * 3, p * 3 + 3)).toStrictEqual(
				Uint8Array.of(42, 128, 210),
			)
		}

		// Verify Slicing-by-4 CRC-32 matches incremental 1-byte seed across lengths > 128 and tail remainders 0..3.
		for (const length of [0, 1, 127, 128, 129, 130, 131, 515]) {
			const buf = Uint8Array.from({ length }, (_, i) => (i * 31 + 17) & 255)
			const full = computeCRC32(buf)
			const split = Math.floor(length / 2)
			const inc = computeCRC32(buf.subarray(split), computeCRC32(buf.subarray(0, split)))
			expect(full).toBe(inc)
		}

		// Verify Adler-32 across > 5552 bytes (NMAX boundary).
		const largeAdler = new Uint8Array(6000).fill(0xff)
		expect(computeAdler32(largeAdler)).toBe(0xa497_59ea)

		// Verify composeRasters clipping at negative coordinates and multi-layer painter order.
		const red = {
			width: 2,
			height: 2,
			samples: Uint8Array.of(255, 0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0),
		}
		const blue = {
			width: 2,
			height: 2,
			samples: Uint8Array.of(0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0, 255),
		}
		const sheet = composeRasters({
			width: 3,
			height: 2,
			background: [10, 20, 30],
			layers: [
				{ raster: red, x: -1, y: 0 },
				{ raster: blue, x: 2, y: 1 },
			],
		})
		expect(sheet.samples.subarray(0, 9)).toStrictEqual(
			Uint8Array.of(255, 0, 0, 10, 20, 30, 10, 20, 30),
		)
		expect(sheet.samples.subarray(9, 18)).toStrictEqual(
			Uint8Array.of(255, 0, 0, 10, 20, 30, 0, 0, 255),
		)
	})

	it('walks WebP RIFF subchunks past preceding padded chunks before VP8, VP8L, or VP8X', () => {
		const vp8l = buildImageFixtureWebP('vp8l', 41, 29)
		const junkBody = Uint8Array.of(1, 2, 3, 4, 5)
		const junkHeader = new Uint8Array(8 + junkBody.length + 1)
		junkHeader.set([0x4a, 0x55, 0x4e, 0x4b], 0)
		new DataView(junkHeader.buffer).setUint32(4, junkBody.length, true)
		junkHeader.set(junkBody, 8)
		const paddedWebP = joinImageFixtureBytes([vp8l.subarray(0, 12), junkHeader, vp8l.subarray(12)])
		expect(readWebPHeader(paddedWebP)).toStrictEqual({ width: 41, height: 29, format: 'webp' })

		const missingChunk = Uint8Array.from([
			0x52, 0x49, 0x46, 0x46, 12, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x4a, 0x55, 0x4e, 0x4b, 0, 0, 0,
			0,
		])
		const missingError = captureImageFixtureError(() => readWebPHeader(missingChunk))
		expect(isImageError(missingError) && missingError.code === 'FORMAT').toBe(true)
	})

	it('shrinks multi-row partial-edge rasters identically across all channels', () => {
		const src = buildImageFixtureRaster(7, 5)
		const shrunk = shrinkRaster(src, 3)
		expect(shrunk.width).toBe(3)
		expect(shrunk.height).toBe(2)
		const expected = new Uint8Array(3 * 2 * 3)
		for (let dstY = 0; dstY < 2; dstY += 1) {
			for (let dstX = 0; dstX < 3; dstX += 1) {
				const startX = dstX * 3
				const startY = dstY * 3
				const cols = Math.min(3, 7 - startX)
				const rows = Math.min(3, 5 - startY)
				for (let c = 0; c < 3; c += 1) {
					let sum = 0
					for (let dy = 0; dy < rows; dy += 1) {
						for (let dx = 0; dx < cols; dx += 1) {
							sum += src.samples[((startY + dy) * 7 + (startX + dx)) * 3 + c] ?? 0
						}
					}
					expected[(dstY * 3 + dstX) * 3 + c] = Math.round(sum / (rows * cols))
				}
			}
		}
		expect(shrunk.samples).toStrictEqual(expected)
	})

	it('falls back to pure-TS DeflateEncoder in encodePNGStream when CompressionStream is absent', async () => {
		const raster = buildImageFixtureRaster(6, 5)
		const top = cropRaster(raster, { x: 0, y: 0, width: 6, height: 2 })
		const bottom = cropRaster(raster, { x: 0, y: 2, width: 6, height: 3 })
		const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'CompressionStream')
		Object.defineProperty(globalThis, 'CompressionStream', {
			value: undefined,
			configurable: true,
			writable: true,
		})
		try {
			const syncPNG = await encodePNGStream(6, 5, [top, bottom])
			expect(new PNGDecoder(syncPNG).decode().samples).toStrictEqual(raster.samples)
			const asyncPNG = await encodePNGStream(6, 5, yieldImageFixtureStrips([top, bottom]))
			expect(new PNGDecoder(asyncPNG).decode().samples).toStrictEqual(raster.samples)
		} finally {
			Object.defineProperty(
				globalThis,
				'CompressionStream',
				descriptor ?? { value: undefined, configurable: true, writable: true },
			)
		}
	})

	it('exposes frozen CRC32_TABLES, custom CRC32Handler, owned tRNS copy, and shared PNG framing helpers', () => {
		expect(Object.isFrozen(CRC32_TABLES)).toBe(true)
		expect(CRC32_TABLES.length).toBe(1024)

		const calls: number[] = []
		const raster = buildImageFixtureRaster(3, 2)
		const scanlines = encodePNGScanlines(raster, 0)
		expect(scanlines.length).toBe(2 * (3 * 3 + 1))
		expect(scanlines[0]).toBe(0)
		const adaptive = encodePNGScanlines(raster)
		expect(adaptive.length).toBe(scanlines.length)

		const ihdr = new Uint8Array(13)
		new DataView(ihdr.buffer).setUint32(0, 3, false)
		new DataView(ihdr.buffer).setUint32(4, 2, false)
		ihdr[8] = 8
		ihdr[9] = 2
		const png = buildPNGImage(
			3,
			2,
			readPNGFile(new PNGEncoder(raster).encode()).stream,
			(bytes) => {
				calls.push(bytes.length)
				return computeCRC32(bytes)
			},
		)
		expect(calls.length).toBe(3)
		expect(
			scanPNGChunks(png, (bytes) => {
				calls.push(bytes.length)
				return computeCRC32(bytes)
			}).length,
		).toBe(3)
		expect(
			buildPNGChunk('tEXt', Uint8Array.of(65, 0, 66), (bytes) => {
				calls.push(bytes.length)
				return computeCRC32(bytes)
			}).length,
		).toBe(15)
		expect(
			readPNGFile(png, undefined, (bytes) => {
				calls.push(bytes.length)
				return computeCRC32(bytes)
			}).header.width,
		).toBe(3)
		expect(calls.length).toBe(10)

		const badCRCErr = captureImageFixtureError(() =>
			Reflect.apply(buildPNGChunk, undefined, ['IEND', new Uint8Array(0), 'not-fn']),
		)
		expect(isImageError(badCRCErr) && badCRCErr.code === 'ARGUMENT').toBe(true)
		const badScanCRCErr = captureImageFixtureError(() =>
			Reflect.apply(scanPNGChunks, undefined, [png, 42]),
		)
		expect(isImageError(badScanCRCErr) && badScanCRCErr.code === 'ARGUMENT').toBe(true)
		const badReadCRCErr = captureImageFixtureError(() =>
			Reflect.apply(readPNGFile, undefined, [png, undefined, null]),
		)
		expect(isImageError(badReadCRCErr) && badReadCRCErr.code === 'ARGUMENT').toBe(true)
		const badBuildCRCErr = captureImageFixtureError(() =>
			Reflect.apply(buildPNGImage, undefined, [1, 1, Uint8Array.of(0), {}]),
		)
		expect(isImageError(badBuildCRCErr) && badBuildCRCErr.code === 'ARGUMENT').toBe(true)

		// readPNGFile omits transparency when absent and owns a copy when present.
		const noTrns = readPNGFile(png)
		expect(Object.hasOwn(noTrns, 'transparency')).toBe(false)
		const withTrnsBytes = buildImageFixturePNG({
			width: 1,
			height: 1,
			depth: 8,
			color: 0,
			transparency: Uint8Array.of(0, 42),
			scanlines: Uint8Array.of(0, 42),
		})
		const withTrns = readPNGFile(withTrnsBytes)
		expect(withTrns.transparency).toStrictEqual(Uint8Array.of(0, 42))
		withTrns.transparency?.fill(0)
		expect(readPNGFile(withTrnsBytes).transparency).toStrictEqual(Uint8Array.of(0, 42))

		// computePNGScanlineBytes & readPNGRaster handle non-interlaced and Adam7 PNGs with strict & background options.
		expect(
			computePNGScanlineBytes({ width: 2, height: 1, depth: 8, color: 2, interlaced: false }),
		).toBe(7)
		expect(
			computePNGScanlineBytes({ width: 2, height: 2, depth: 8, color: 2, interlaced: true }),
		).toBe(15)
		expect(readPNGRaster(scanlines, noTrns, { strict: true })).toStrictEqual(raster)
		const rgbaBytes = buildImageFixturePNG({
			width: 1,
			height: 1,
			depth: 8,
			color: 6,
			scanlines: Uint8Array.of(0, 0, 0, 0, 0),
		})
		expect(
			readPNGRaster(Uint8Array.of(0, 0, 0, 0, 0), readPNGFile(rgbaBytes), {
				background: [7, 8, 9],
			}).samples,
		).toStrictEqual(Uint8Array.of(7, 8, 9))
	})
})
