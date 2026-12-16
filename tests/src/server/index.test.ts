import { createHash } from 'node:crypto'
import { closeSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { decodeBase64 } from '@orkestrel/codec'
import { createScratch } from '@orkestrel/test/server'
import {
	computeCRC32,
	DeflateEncoder,
	InflateDecoder,
	isImageError,
	PNG_DIMENSION_LIMIT,
	PNGDecoder,
	PNGEncoder,
	readPNGFile,
} from '@src/core'
import {
	buildNativePNGChunk,
	computeNativeCRC32,
	createNativePNGDecoder,
	createNativePNGEncoder,
	createNativeRasterDecoder,
	deflateNative,
	deflateNativeRaw,
	inflateNative,
	inflateNativeRaw,
	isImageFileReadOptions,
	isNativeDeflateOptions,
	isNativeInflateOptions,
	isNativePNGDecoderOptions,
	isNativePNGEncoderOptions,
	isNativeRasterDecoderOptions,
	NativePNGDecoder,
	NativePNGEncoder,
	NativeRasterDecoder,
	readDescriptorFull,
	readImageFile,
	scanNativePNGChunks,
	writeImageFile,
} from '@src/server'
import { describe, expect, it } from 'vitest'
import {
	buildImageFixtureCgBIPNG,
	buildImageFixtureGIF,
	buildImageFixtureJPEG,
	buildImageFixturePNG,
	buildImageFixtureRaster,
	buildImageFixtureZipBomb,
	captureImageFixtureError,
} from '../../setup.js'
import pngManifest from '../../fixtures/png/manifest.json' with { type: 'json' }

describe('src server image surface', () => {
	it('validates server option guards and rejects undeclared own keys', () => {
		expect(isNativeInflateOptions({ limit: 4096 })).toBe(true)
		expect(isNativeInflateOptions({ limit: 4096, extra: 1 })).toBe(false)
		expect(isNativeDeflateOptions({ level: 6 })).toBe(true)
		expect(isNativeDeflateOptions({ level: 0 })).toBe(false)
		expect(
			isNativePNGDecoderOptions({
				checksum: true,
				strict: true,
				background: [10, 20, 30],
				limits: { side: 100 },
			}),
		).toBe(true)
		expect(isNativePNGDecoderOptions({ background: [0, 256, 0] })).toBe(false)
		expect(isNativePNGDecoderOptions({ extra: 1 })).toBe(false)
		expect(isNativePNGEncoderOptions({ level: 6, filter: 0 })).toBe(true)
		expect(isNativePNGEncoderOptions({ filtered: false })).toBe(false)
		expect(
			isNativeRasterDecoderOptions({
				png: { strict: false },
				jpeg: { complete: false },
				limits: { pixels: 100 },
			}),
		).toBe(true)
		expect(isNativeRasterDecoderOptions({ complete: false })).toBe(false)
		expect(isImageFileReadOptions({ limits: { bytes: 1024 } })).toBe(true)
		expect(isImageFileReadOptions({ limits: { maxBytes: 1024 } })).toBe(false)
	})

	it('matches pure-core CRC-32 and zlib deflate/inflate and maps zip bombs to LIMIT', () => {
		const sample = new TextEncoder().encode('orkestrel native zlib parity bytes')
		expect(computeNativeCRC32(sample)).toBe(computeCRC32(sample))
		const partial = computeNativeCRC32(sample.subarray(0, 10))
		expect(computeNativeCRC32(sample.subarray(10), partial)).toBe(computeCRC32(sample))

		const z = deflateNative(sample, { level: 6 })
		const raw = deflateNativeRaw(sample, { level: 6 })
		expect(inflateNative(z)).toStrictEqual(sample)
		expect(inflateNativeRaw(raw)).toStrictEqual(sample)
		expect(new InflateDecoder(z).decompress()).toStrictEqual(sample)
		expect(inflateNative(new DeflateEncoder(sample).compress())).toStrictEqual(sample)

		const bomb = buildImageFixtureZipBomb(131_072)
		const bombError = captureImageFixtureError(() => inflateNative(bomb, { limit: 1024 }))
		expect(isImageError(bombError) && bombError.code === 'LIMIT').toBe(true)
		const corruptError = captureImageFixtureError(() =>
			inflateNative(Uint8Array.of(0x78, 0x9c, 0xff, 0xff)),
		)
		expect(isImageError(corruptError) && corruptError.code === 'FORMAT').toBe(true)

		const badCRCArg = captureImageFixtureError(() =>
			Reflect.apply(computeNativeCRC32, undefined, ['not bytes']),
		)
		expect(isImageError(badCRCArg) && badCRCArg.code === 'ARGUMENT').toBe(true)

		for (const [width, height] of [
			[4, 3],
			[64, 170],
		] as const) {
			const payload = buildImageFixtureRaster(width, height).samples
			const zOut = deflateNative(payload, { level: 6 })
			const rOut = deflateNativeRaw(payload, { level: 6 })
			const zInf = inflateNative(zOut)
			const rInf = inflateNativeRaw(rOut)
			for (const view of [zOut, rOut, zInf, rInf]) {
				expect(view.buffer).toBeInstanceOf(ArrayBuffer)
				expect(view.byteOffset).toBe(0)
				expect(view.byteLength).toBe(view.buffer.byteLength)
			}
			expect(zInf).toStrictEqual(payload)
			expect(rInf).toStrictEqual(payload)
		}
	})

	it('encodes and decodes PNGs and multi-format rasters natively on Node', () => {
		const raster = buildImageFixtureRaster(10, 7)
		const adaptive = createNativePNGEncoder(raster, { level: 6 }).encode()
		const filterZero = new NativePNGEncoder(raster, { filter: 0, level: 1 }).encode()
		const stored = new NativePNGEncoder(raster).stored()
		const corePNG = new PNGEncoder(raster).encode()
		const slowBuf = Buffer.allocUnsafeSlow(corePNG.length)
		slowBuf.set(corePNG)
		for (const pngBuf of [Buffer.from(corePNG), slowBuf]) {
			const parsed = readPNGFile(pngBuf)
			expect(Buffer.isBuffer(parsed.stream)).toBe(false)
			expect(parsed.stream.buffer).not.toBe(pngBuf.buffer)
			expect(parsed.stream.byteOffset).toBe(0)
			expect(parsed.stream.byteLength).toBe(parsed.stream.buffer.byteLength)
			parsed.stream.fill(0)
			expect(new NativePNGDecoder(pngBuf).decode()).toStrictEqual(raster)
		}
		for (const [width, height, expectedHex] of [
			[1, 1, '6a4d241f2ba54dafc619c64dc8de7035dedb310ad472be6d921e5044d0b3a6d5'],
			[1, 7, '4d5ea8ee73f72db42064c239e752219b07d45764aa24f9595eda4ee72078e9bd'],
			[7, 1, 'c900c9be8a41d556b7e9885680c9649d45cc1463bb404f28603e26f9b08b9698'],
			[10, 7, 'd91bee12da37e88dd7f22a89d558d639174a6c0ce37229c96dbed09249bd3531'],
		] as const) {
			const edgeRaster = buildImageFixtureRaster(width, height)
			const encoded = new NativePNGEncoder(edgeRaster).encode()
			expect(createHash('sha256').update(encoded).digest('hex')).toBe(expectedHex)
			expect(new NativePNGDecoder(encoded).decode()).toStrictEqual(edgeRaster)
		}

		expect(buildNativePNGChunk('IEND', new Uint8Array(0)).length).toBe(12)
		expect(scanNativePNGChunks(adaptive).map((chunk) => chunk.tag)).toStrictEqual([
			'IHDR',
			'IDAT',
			'IEND',
		])
		expect(createNativePNGDecoder(adaptive).decode()).toStrictEqual(raster)
		expect(new NativePNGDecoder(filterZero).decode()).toStrictEqual(raster)
		expect(new NativePNGDecoder(stored).decode()).toStrictEqual(raster)
		expect(new PNGDecoder(adaptive).decode()).toStrictEqual(raster)
		expect(new NativePNGDecoder(corePNG).header()).toStrictEqual({
			width: 10,
			height: 7,
			depth: 8,
			color: 2,
			interlaced: false,
		})

		const cgbi = buildImageFixtureCgBIPNG(Uint8Array.of(0, 0, 1))
		expect(
			new NativePNGDecoder(cgbi, { strict: false, checksum: false }).decode().samples,
		).toStrictEqual(Uint8Array.of(200, 100, 50, 40, 50, 60))

		const fixtureRoot = join(process.cwd(), 'tests/fixtures/png')
		for (const entry of pngManifest.images) {
			const bytes = new Uint8Array(readFileSync(join(fixtureRoot, entry.file)))
			const expected = decodeBase64(entry.samples)
			expect(
				new NativePNGDecoder(bytes, { strict: false, checksum: false }).decode().samples,
			).toStrictEqual(expected)
		}

		const multiPNG = createNativeRasterDecoder(adaptive)
		expect(multiPNG.format()).toBe('png')
		expect(multiPNG.dimensions()).toStrictEqual({ width: 10, height: 7, format: 'png' })
		expect(multiPNG.decode()).toStrictEqual(raster)

		const jpeg = buildImageFixtureJPEG({ width: 8, height: 8, omitEOI: true })
		const multiJPEG = new NativeRasterDecoder(jpeg, { jpeg: { complete: false } })
		expect(multiJPEG.format()).toBe('jpeg')
		expect(multiJPEG.decode().samples.length).toBe(192)

		const gif = new NativeRasterDecoder(buildImageFixtureGIF(4, 4))
		expect(gif.dimensions()).toStrictEqual({ width: 4, height: 4, format: 'gif' })
		const gifError = captureImageFixtureError(() => gif.decode())
		expect(isImageError(gifError) && gifError.code === 'UNSUPPORTED').toBe(true)
	})

	it('reads and writes image files with descriptor-pinned byte limits', () => {
		const scratch = createScratch({ prefix: 'image-server-io-' })
		try {
			const file = join(scratch.path, 'sample.png')
			const png = new NativePNGEncoder(buildImageFixtureRaster(4, 4)).encode()
			writeImageFile(file, png)
			expect(readImageFile(file)).toStrictEqual(png)

			const limitError = captureImageFixtureError(() =>
				readImageFile(file, { limits: { bytes: 8 } }),
			)
			expect(isImageError(limitError) && limitError.code === 'LIMIT').toBe(true)
			const missingError = captureImageFixtureError(() =>
				readImageFile(join(scratch.path, 'missing.png')),
			)
			expect(isImageError(missingError) && missingError.code === 'READ').toBe(true)
			const dirError = captureImageFixtureError(() => readImageFile(scratch.path))
			expect(isImageError(dirError) && dirError.code === 'READ').toBe(true)
			const writeError = captureImageFixtureError(() =>
				writeImageFile(join(scratch.path, 'missing-dir', 'out.png'), png),
			)
			expect(isImageError(writeError) && writeError.code === 'WRITE').toBe(true)

			// Preserve context.size on LIMIT for downstream capture invariants.
			expect(isImageError(limitError) && limitError.context?.size === png.length).toBe(true)

			// Exercise multi-chunk short reads and early EOF through readDescriptorFull on a real fd.
			const fd = openSync(file, 'r')
			try {
				const assembled = new Uint8Array(png.length)
				const readTotal = readDescriptorFull(
					fd,
					assembled,
					png.length,
					Math.max(1, Math.floor(png.length / 3)),
				)
				expect(readTotal).toBe(png.length)
				expect(assembled).toStrictEqual(png)

				const oversize = new Uint8Array(png.length + 16)
				expect(readDescriptorFull(fd, oversize, png.length + 16)).toBe(png.length)
			} finally {
				closeSync(fd)
			}
		} finally {
			scratch.destroy()
		}
	})

	it('bounds NativePNGDecoder zip bombs in strict mode with checksum true and false', () => {
		const bombPNG = buildImageFixturePNG({
			width: 1,
			height: 1,
			depth: 8,
			color: 2,
			scanlines: Uint8Array.of(0, 1, 2, 3),
			trailingInflated: new Uint8Array(65_536),
		})
		for (const checksum of [true, false]) {
			const error = captureImageFixtureError(() =>
				new NativePNGDecoder(bombPNG, { strict: true, checksum }).decode(),
			)
			expect(isImageError(error) && error.code === 'FORMAT').toBe(true)
			expect(
				isImageError(error) &&
					isImageError(error.cause) &&
					error.cause.code === 'LIMIT' &&
					error.cause.context?.limit === 4,
			).toBe(true)
		}

		// Strict checksum: false routes through native raw inflate, validating 2-byte RFC 1950 header and ignoring bad Adler-32.
		const validPNG = new NativePNGEncoder(buildImageFixtureRaster(4, 4)).encode()
		const chunks = scanNativePNGChunks(validPNG)
		const idat = chunks.find((c) => c.tag === 'IDAT')
		expect(idat).toBeDefined()
		if (idat === undefined) throw new Error('Expected IDAT chunk in NativePNGEncoder output.')
		const adlerLast = idat.offset + idat.length - 1
		const badAdler = Uint8Array.from(validPNG, (byte, index) =>
			index === adlerLast ? byte ^ 1 : byte,
		)
		expect(new NativePNGDecoder(badAdler, { strict: true, checksum: false }).decode().width).toBe(4)

		const badZlibHeader = Uint8Array.from(validPNG, (byte, index) =>
			index === idat.offset ? 0x00 : byte,
		)
		const headerError = captureImageFixtureError(() =>
			new NativePNGDecoder(badZlibHeader, { strict: true, checksum: false }).decode(),
		)
		expect(isImageError(headerError) && headerError.code === 'FORMAT').toBe(true)
	})

	it('composites background in NativePNGDecoder and NativeRasterDecoder and enforces limits before NativePNGEncoder allocation', () => {
		const rgba = buildImageFixturePNG({
			width: 2,
			height: 1,
			depth: 8,
			color: 6,
			scanlines: Uint8Array.of(0, 10, 20, 30, 0, 200, 100, 0, 128),
		})
		expect(
			new NativePNGDecoder(rgba, { background: [40, 50, 200] }).decode().samples,
		).toStrictEqual(Uint8Array.of(40, 50, 200, 120, 75, 100))
		expect(
			new NativeRasterDecoder(rgba, { png: { background: [40, 50, 200] } }).decode().samples,
		).toStrictEqual(Uint8Array.of(40, 50, 200, 120, 75, 100))

		const oversizedWidth = PNG_DIMENSION_LIMIT + 1
		const oversized = {
			width: oversizedWidth,
			height: 1,
			samples: new Uint8Array(oversizedWidth * 3),
		}
		const encoder = new NativePNGEncoder(oversized)
		const encodeErr = captureImageFixtureError(() => encoder.encode())
		const storedErr = captureImageFixtureError(() => encoder.stored())
		expect(isImageError(encodeErr) && encodeErr.code === 'LIMIT').toBe(true)
		expect(isImageError(storedErr) && storedErr.code === 'LIMIT').toBe(true)
	})
})
