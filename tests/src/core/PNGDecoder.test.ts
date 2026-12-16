import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { decodeBase64 } from '@orkestrel/codec'
import { createPNGDecoder, isImageError, PNGDecoder, PNGEncoder, readPNGFile } from '@src/core'
import { describe, expect, it } from 'vitest'
import {
	buildImageFixtureCgBIPNG,
	buildImageFixtureManyChunkPNG,
	buildImageFixturePNG,
	buildImageFixtureRaster,
	captureImageFixtureError,
} from '../../setup.js'
import pngManifest from '../../fixtures/png/manifest.json' with { type: 'json' }

describe('PNGDecoder', () => {
	it('decodes RGB, RGBA, grayscale, grayscale-alpha, palette, 16-bit, and Adam7 PNGs', () => {
		const rgb = buildImageFixtureRaster(7, 5)
		const encoded = new PNGEncoder(rgb).encode()
		const decoder = createPNGDecoder(encoded)
		expect(decoder.header()).toStrictEqual({
			width: 7,
			height: 5,
			depth: 8,
			color: 2,
			interlaced: false,
		})
		expect(decoder.chunks().map((chunk) => chunk.tag)).toStrictEqual(['IHDR', 'IDAT', 'IEND'])
		expect(decoder.decode()).toStrictEqual(rgb)

		// 1-bit grayscale 2x1: pixels 1 and 0 -> [255,255,255, 0,0,0]
		const gray1 = buildImageFixturePNG({
			width: 2,
			height: 1,
			depth: 1,
			color: 0,
			scanlines: Uint8Array.of(0, 0b1000_0000),
		})
		expect(new PNGDecoder(gray1).decode().samples).toStrictEqual(
			Uint8Array.of(255, 255, 255, 0, 0, 0),
		)

		// 16-bit RGBA 1x1 (high bytes kept, alpha dropped)
		const rgba16 = buildImageFixturePNG({
			width: 1,
			height: 1,
			depth: 16,
			color: 6,
			scanlines: Uint8Array.of(0, 12, 99, 34, 88, 56, 77, 255, 0),
		})
		expect(new PNGDecoder(rgba16).decode().samples).toStrictEqual(Uint8Array.of(12, 34, 56))

		// 8-bit Adam7 interlaced 2x2 RGB:
		// Pass 1 (0,0 step 8,8): (0,0) = [1,2,3]
		// Pass 2..5 empty for 2x2
		// Pass 6 (1,0 step 2,2): (1,0) = [4,5,6]
		// Pass 7 (0,1 step 1,2): (0,1) = [7,8,9], (1,1) = [10,11,12]
		const adam7 = buildImageFixturePNG({
			width: 2,
			height: 2,
			depth: 8,
			color: 2,
			interlaced: true,
			scanlines: Uint8Array.of(0, 1, 2, 3, 0, 4, 5, 6, 0, 7, 8, 9, 10, 11, 12),
		})
		expect(new PNGDecoder(adam7).decode().samples).toStrictEqual(
			Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12),
		)
	})

	it('supports strict W3C refusals and non-strict CgBI and trailing-stream stb_image mode', () => {
		const cgbi = buildImageFixtureCgBIPNG(Uint8Array.of(0, 0, 1))
		const cgbiError = captureImageFixtureError(() => new PNGDecoder(cgbi).decode())
		expect(isImageError(cgbiError) && cgbiError.code === 'FORMAT').toBe(true)
		const decoded = new PNGDecoder(cgbi, { strict: false, checksum: false }).decode()
		expect(decoded.samples).toStrictEqual(Uint8Array.of(200, 100, 50, 40, 50, 60))

		// Trailing inflated data past needed scanlines: refused in strict mode, ignored in non-strict mode.
		const trailing = buildImageFixturePNG({
			width: 1,
			height: 1,
			depth: 8,
			color: 2,
			scanlines: Uint8Array.of(0, 11, 22, 33),
			trailingInflated: new Uint8Array(64),
		})
		const trailingError = captureImageFixtureError(() =>
			new PNGDecoder(trailing, { strict: true }).decode(),
		)
		expect(isImageError(trailingError) && trailingError.code === 'FORMAT').toBe(true)
		expect(new PNGDecoder(trailing, { strict: false }).decode().samples).toStrictEqual(
			Uint8Array.of(11, 22, 33),
		)
	})

	it('matches all 43 golden PNG fixtures bit-for-bit and refuses all 38 malformed PNG fixtures', () => {
		const fixtureRoot = join(process.cwd(), 'tests/fixtures/png')
		const nonStrictFiles = new Set([
			'apple.png',
			'bare.png',
			'chunks.png',
			'paletteOverlay.png',
			'trailing.png',
		])
		for (const entry of pngManifest.images) {
			const bytes = new Uint8Array(readFileSync(join(fixtureRoot, entry.file)))
			const expected = decodeBase64(entry.samples)
			expect(expected).toBeDefined()
			const relaxed = new PNGDecoder(bytes, { strict: false, checksum: false }).decode()
			expect(relaxed.width).toBe(entry.width)
			expect(relaxed.height).toBe(entry.height)
			expect(relaxed.samples).toStrictEqual(expected)
		}
		for (const entry of pngManifest.images.filter((image) => !nonStrictFiles.has(image.file))) {
			const bytes = new Uint8Array(readFileSync(join(fixtureRoot, entry.file)))
			const expected = decodeBase64(entry.samples)
			expect(new PNGDecoder(bytes).decode().samples).toStrictEqual(expected)
		}
		for (const file of pngManifest.refusals) {
			const bytes = new Uint8Array(readFileSync(join(fixtureRoot, file)))
			const error = captureImageFixtureError(() => new PNGDecoder(bytes).decode())
			expect(isImageError(error) && error.code === 'FORMAT').toBe(true)
		}
	})

	it('enforces ImageLimits and rejects unknown nested limit keys', () => {
		const png = new PNGEncoder(buildImageFixtureRaster(10, 10)).encode()
		const limitError = captureImageFixtureError(() =>
			new PNGDecoder(png, { limits: { side: 8 } }).decode(),
		)
		expect(isImageError(limitError) && limitError.code === 'LIMIT').toBe(true)
		const badLimits: Record<string, unknown> = { limits: { maxSide: 8 } }
		const argError = captureImageFixtureError(() => new PNGDecoder(png, badLimits))
		expect(isImageError(argError) && argError.code === 'ARGUMENT').toBe(true)
	})

	it('bounds strict PNG inflate to required scanlines and refuses zip bombs with FORMAT', () => {
		const bombPNG = buildImageFixturePNG({
			width: 1,
			height: 1,
			depth: 8,
			color: 2,
			scanlines: Uint8Array.of(0, 1, 2, 3),
			trailingInflated: new Uint8Array(65_536),
		})
		const error = captureImageFixtureError(() => new PNGDecoder(bombPNG, { strict: true }).decode())
		expect(isImageError(error) && error.code === 'FORMAT').toBe(true)
		// Inflater must hit limit: need (4) rather than inflating all 65,540 bytes first.
		expect(
			isImageError(error) &&
				isImageError(error.cause) &&
				error.cause.code === 'LIMIT' &&
				error.cause.context?.limit === 4,
		).toBe(true)
	})

	it('scales readPNGFile linearly across thousands of ancillary chunks', () => {
		const small = buildImageFixtureManyChunkPNG(500)
		const large = buildImageFixtureManyChunkPNG(4000)
		// Warm up JIT before measuring structural doubling ratio.
		expect(readPNGFile(small, { checksum: false }).header.width).toBe(1)
		const t0 = performance.now()
		for (let i = 0; i < 5; i += 1) readPNGFile(small, { checksum: false })
		const smallMs = Math.max(0.05, performance.now() - t0)
		const t1 = performance.now()
		for (let i = 0; i < 5; i += 1) readPNGFile(large, { checksum: false })
		const largeMs = performance.now() - t1
		// 8x chunks would take ~64x under O(C^2); O(C) stays well below 20x.
		expect(largeMs / smallMs).toBeLessThan(20)
	})

	it('composites RGBA, GA, palette tRNS, and raw 1..16-bit key tRNS pixels over opt-in background', () => {
		// RGBA 8-bit: alpha=0, alpha=255, alpha=128 over [40, 50, 200]
		// Integer blend for c=200, bg=40, a=128: t=200*128+40*127+128=30808 -> (30808 + 120) >> 8 = 120
		const rgba8 = buildImageFixturePNG({
			width: 3,
			height: 1,
			depth: 8,
			color: 6,
			scanlines: Uint8Array.of(0, 10, 20, 30, 0, 11, 22, 33, 255, 200, 100, 0, 128),
		})
		expect(new PNGDecoder(rgba8).decode().samples).toStrictEqual(
			Uint8Array.of(10, 20, 30, 11, 22, 33, 200, 100, 0),
		)
		expect(new PNGDecoder(rgba8, { background: [40, 50, 200] }).decode().samples).toStrictEqual(
			Uint8Array.of(40, 50, 200, 11, 22, 33, 120, 75, 100),
		)

		// GA 8-bit and 16-bit over [10, 20, 30]
		const ga8 = buildImageFixturePNG({
			width: 2,
			height: 1,
			depth: 8,
			color: 4,
			scanlines: Uint8Array.of(0, 200, 0, 200, 128),
		})
		expect(new PNGDecoder(ga8, { background: [10, 20, 30] }).decode().samples).toStrictEqual(
			Uint8Array.of(10, 20, 30, 105, 110, 115),
		)
		const ga16 = buildImageFixturePNG({
			width: 1,
			height: 1,
			depth: 16,
			color: 4,
			scanlines: Uint8Array.of(0, 200, 0, 0, 0),
		})
		expect(new PNGDecoder(ga16, { background: [10, 20, 30] }).decode().samples).toStrictEqual(
			Uint8Array.of(10, 20, 30),
		)

		// Palette tRNS across depths 1, 4, and 8 (omitted trailing indices stay opaque 255).
		const palette = Uint8Array.of(10, 20, 30, 200, 100, 0, 50, 60, 70)
		const pal8 = buildImageFixturePNG({
			width: 3,
			height: 1,
			depth: 8,
			color: 3,
			palette,
			transparency: Uint8Array.of(0, 128),
			scanlines: Uint8Array.of(0, 0, 1, 2),
		})
		expect(new PNGDecoder(pal8, { background: [40, 50, 200] }).decode().samples).toStrictEqual(
			Uint8Array.of(40, 50, 200, 120, 75, 100, 50, 60, 70),
		)
		const pal1 = buildImageFixturePNG({
			width: 2,
			height: 1,
			depth: 1,
			color: 3,
			palette: Uint8Array.of(1, 2, 3, 200, 100, 0),
			transparency: Uint8Array.of(0),
			scanlines: Uint8Array.of(0, 0b0100_0000),
		})
		expect(new PNGDecoder(pal1, { background: [9, 8, 7] }).decode().samples).toStrictEqual(
			Uint8Array.of(9, 8, 7, 200, 100, 0),
		)

		// Grayscale tRNS keys compared against raw unscaled samples at depths 1, 2, 4, 8, and 16-bit BE.
		const gray1Key = buildImageFixturePNG({
			width: 2,
			height: 1,
			depth: 1,
			color: 0,
			transparency: Uint8Array.of(0, 1),
			scanlines: Uint8Array.of(0, 0b1000_0000),
		})
		expect(new PNGDecoder(gray1Key, { background: [5, 6, 7] }).decode().samples).toStrictEqual(
			Uint8Array.of(5, 6, 7, 0, 0, 0),
		)
		const gray4Key = buildImageFixturePNG({
			width: 2,
			height: 1,
			depth: 4,
			color: 0,
			transparency: Uint8Array.of(0, 15),
			scanlines: Uint8Array.of(0, 0xf1),
		})
		expect(new PNGDecoder(gray4Key, { background: [5, 6, 7] }).decode().samples).toStrictEqual(
			Uint8Array.of(5, 6, 7, 17, 17, 17),
		)
		// 16-bit grayscale key 0x1234 matches [0x12, 0x34] but NOT [0x12, 0x35] (even though high byte matches).
		const gray16Key = buildImageFixturePNG({
			width: 2,
			height: 1,
			depth: 16,
			color: 0,
			transparency: Uint8Array.of(0x12, 0x34),
			scanlines: Uint8Array.of(0, 0x12, 0x34, 0x12, 0x35),
		})
		expect(new PNGDecoder(gray16Key, { background: [1, 2, 3] }).decode().samples).toStrictEqual(
			Uint8Array.of(1, 2, 3, 0x12, 0x12, 0x12),
		)

		// RGB 8-bit and 16-bit tRNS keys.
		const rgb8Key = buildImageFixturePNG({
			width: 2,
			height: 1,
			depth: 8,
			color: 2,
			transparency: Uint8Array.of(0, 10, 0, 20, 0, 30),
			scanlines: Uint8Array.of(0, 10, 20, 30, 10, 20, 31),
		})
		expect(new PNGDecoder(rgb8Key, { background: [9, 8, 7] }).decode().samples).toStrictEqual(
			Uint8Array.of(9, 8, 7, 10, 20, 31),
		)
		const rgb16Key = buildImageFixturePNG({
			width: 2,
			height: 1,
			depth: 16,
			color: 2,
			transparency: Uint8Array.of(0x0a, 0x01, 0x0b, 0x02, 0x0c, 0x03),
			scanlines: Uint8Array.of(
				0,
				0x0a,
				0x01,
				0x0b,
				0x02,
				0x0c,
				0x03,
				0x0a,
				0x01,
				0x0b,
				0x02,
				0x0c,
				0x04,
			),
		})
		expect(new PNGDecoder(rgb16Key, { background: [9, 8, 7] }).decode().samples).toStrictEqual(
			Uint8Array.of(9, 8, 7, 0x0a, 0x0b, 0x0c),
		)
	})
})
