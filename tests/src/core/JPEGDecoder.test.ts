import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createJPEGDecoder, isImageError, JPEGDecoder } from '@src/core'
import { describe, expect, it } from 'vitest'
import {
	buildImageFixtureBadTableJPEG,
	buildImageFixtureJPEG,
	buildImageFixtureOverflowJPEG,
	buildImageFixtureShortProgressiveJPEG,
	captureImageFixtureError,
	joinImageFixtureBytes,
} from '../../setup.js'
import jpegManifest from '../../fixtures/jpeg/manifest.json' with { type: 'json' }

describe('JPEGDecoder', () => {
	it('decodes baseline gray, 4:2:0 YCbCr, RGB-tagged, progressive, and restart-interval JPEGs', () => {
		const gray = buildImageFixtureJPEG({ width: 8, height: 8 })
		const decodedGray = createJPEGDecoder(gray).decode()
		expect(decodedGray.width).toBe(8)
		expect(decodedGray.height).toBe(8)
		expect(decodedGray.samples.every((sample) => sample === 128)).toBe(true)

		const ycbcr420 = buildImageFixtureJPEG({
			width: 16,
			height: 16,
			jfif: true,
			components: [
				{ id: 1, h: 2, v: 2 },
				{ id: 2, h: 1, v: 1 },
				{ id: 3, h: 1, v: 1 },
			],
		})
		const decoded420 = new JPEGDecoder(ycbcr420).decode()
		expect(decoded420.samples.length).toBe(16 * 16 * 3)
		expect(decoded420.samples.every((sample) => sample === 128)).toBe(true)

		const rgbTagged = buildImageFixtureJPEG({
			width: 8,
			height: 8,
			components: [
				{ id: 0x52, h: 1, v: 1 },
				{ id: 0x47, h: 1, v: 1 },
				{ id: 0x42, h: 1, v: 1 },
			],
		})
		expect(new JPEGDecoder(rgbTagged).decode().samples.every((sample) => sample === 128)).toBe(true)

		const progressive = buildImageFixtureJPEG({ width: 8, height: 8, progressive: true })
		expect(new JPEGDecoder(progressive).header().progressive).toBe(true)
		expect(new JPEGDecoder(progressive).decode().samples.every((sample) => sample === 128)).toBe(
			true,
		)

		const restarted = buildImageFixtureJPEG({ width: 16, height: 8, restartInterval: 1 })
		expect(new JPEGDecoder(restarted).decode().samples.every((sample) => sample === 128)).toBe(true)
	})

	it('supports complete EOI toggle and four-channel Adobe CMYK, YCCK, and fallback modes', () => {
		const noEOI = buildImageFixtureJPEG({ width: 8, height: 8, omitEOI: true })
		const eoiError = captureImageFixtureError(() =>
			new JPEGDecoder(noEOI, { complete: true }).decode(),
		)
		expect(isImageError(eoiError) && eoiError.code === 'FORMAT').toBe(true)
		expect(new JPEGDecoder(noEOI, { complete: false }).decode().samples.length).toBe(192)

		const fourComp = [
			{ id: 1, h: 1, v: 1 },
			{ id: 2, h: 1, v: 1 },
			{ id: 3, h: 1, v: 1 },
			{ id: 4, h: 1, v: 1 },
		] as const
		const cmyk = buildImageFixtureJPEG({
			width: 8,
			height: 8,
			components: fourComp,
			adobeTransform: 0,
		})
		const ycck = buildImageFixtureJPEG({
			width: 8,
			height: 8,
			components: fourComp,
			adobeTransform: 2,
		})
		const bareFour = buildImageFixtureJPEG({ width: 8, height: 8, components: fourComp })

		// 128 * 128 / 255 rounded using stbi__blinn_8x8 = 64
		expect(new JPEGDecoder(cmyk).decode().samples[0]).toBe(64)
		// (255 - 128) * 128 / 255 rounded = 64
		expect(new JPEGDecoder(ycck).decode().samples[0]).toBe(64)
		// Default fallback is YCbCr (128); fallback: 'cmyk' converts as CMYK (64).
		expect(new JPEGDecoder(bareFour).decode().samples[0]).toBe(128)
		expect(new JPEGDecoder(bareFour, { fallback: 'cmyk' }).decode().samples[0]).toBe(64)
	})

	it('matches all 26 real-world baseline, progressive, restart, CMYK, and RGB JPEG fixtures bit-for-bit', () => {
		const fixtureRoot = join(process.cwd(), 'tests/fixtures/jpeg')
		for (const entry of jpegManifest.files) {
			const bytes = new Uint8Array(readFileSync(join(fixtureRoot, entry.file)))
			const decoded = new JPEGDecoder(bytes).decode()
			expect(decoded.width).toBe(entry.frame.width)
			expect(decoded.height).toBe(entry.frame.height)
			const digest = createHash('sha256').update(decoded.samples).digest('hex')
			expect(digest).toBe(entry.decoded)
		}
		for (const unsupported of ['arithmetic.jpg', 'precision.jpg']) {
			const bytes = new Uint8Array(readFileSync(join(fixtureRoot, unsupported)))
			const error = captureImageFixtureError(() => new JPEGDecoder(bytes).decode())
			expect(isImageError(error) && error.code === 'UNSUPPORTED').toBe(true)
		}
	})

	it('refuses duplicate SOF, duplicate SOS component IDs, zero-scan EOI, unsupported coding, and oversized SOF caps before allocation', () => {
		const dupSOF = buildImageFixtureJPEG({ duplicateSOF: true })
		const dupError = captureImageFixtureError(() => new JPEGDecoder(dupSOF).decode())
		expect(isImageError(dupError) && dupError.code === 'FORMAT').toBe(true)

		// Zero-scan SOI + SOF0 + EOI must be refused with FORMAT rather than returning gray.
		const zeroScan = joinImageFixtureBytes([
			Uint8Array.of(0xff, 0xd8),
			Uint8Array.of(0xff, 0xc0, 0x00, 11, 8, 0, 8, 0, 8, 1, 1, 0x11, 0),
			Uint8Array.of(0xff, 0xd9),
		])
		const zeroScanError = captureImageFixtureError(() => new JPEGDecoder(zeroScan).decode())
		expect(isImageError(zeroScanError) && zeroScanError.code === 'FORMAT').toBe(true)

		// Duplicate component ID inside one SOS header must be refused with FORMAT.
		const dupSOS = buildImageFixtureJPEG({
			width: 8,
			height: 8,
			components: [
				{ id: 1, h: 1, v: 1 },
				{ id: 2, h: 1, v: 1 },
				{ id: 3, h: 1, v: 1 },
			],
		})
		const sosIndex = dupSOS.findIndex((byte, index) => byte === 0xff && dupSOS[index + 1] === 0xda)
		const patchedDupSOS = dupSOS.slice()
		patchedDupSOS[sosIndex + 7] = 1
		const dupSOSError = captureImageFixtureError(() => new JPEGDecoder(patchedDupSOS).decode())
		expect(isImageError(dupSOSError) && dupSOSError.code === 'FORMAT').toBe(true)

		for (const bad of [
			buildImageFixtureJPEG({ precision: 12 }),
			buildImageFixtureJPEG({ sofMarker: 0xc9 }),
			buildImageFixtureJPEG({ sofMarker: 0xc3 }),
		]) {
			const badError = captureImageFixtureError(() => new JPEGDecoder(bad).decode())
			expect(isImageError(badError) && badError.code === 'UNSUPPORTED').toBe(true)
		}

		// Oversized 65535x65535 4-component SOF refused with LIMIT prior to coefficient allocation.
		const giantSOF = buildImageFixtureJPEG({
			width: 65_535,
			height: 65_535,
			headerOnly: true,
			components: [
				{ id: 1, h: 1, v: 1 },
				{ id: 2, h: 1, v: 1 },
				{ id: 3, h: 1, v: 1 },
				{ id: 4, h: 1, v: 1 },
			],
		})
		const giantError = captureImageFixtureError(() => new JPEGDecoder(giantSOF).decode())
		expect(isImageError(giantError) && giantError.code === 'LIMIT').toBe(true)

		// Oversized 4700x4700 4-comp 0x44: rgbBytes = 66.27 MB <= 67 MB, coeffBytes = 177 MB > 134 MB.
		const coeffBomb = buildImageFixtureJPEG({
			width: 4700,
			height: 4700,
			headerOnly: true,
			components: [
				{ id: 1, h: 4, v: 4 },
				{ id: 2, h: 4, v: 4 },
				{ id: 3, h: 4, v: 4 },
				{ id: 4, h: 4, v: 4 },
			],
		})
		const coeffError = captureImageFixtureError(() =>
			new JPEGDecoder(coeffBomb, { limits: { bytes: 67_108_864 } }).decode(),
		)
		expect(isImageError(coeffError) && coeffError.code === 'LIMIT').toBe(true)
	})

	it('decodes lossless progressive twins bit-identically and drains trailing buffered bits before EOI', () => {
		const fixtureRoot = join(process.cwd(), 'tests/fixtures/jpeg')
		const pairs: ReadonlyArray<readonly [string, string]> = [
			['progressive.jpg', 'baseline.jpg'],
			['progressive444.jpg', 'baseline444.jpg'],
			['progressive422.jpg', 'baseline422.jpg'],
			['progressive420.jpg', 'baseline420.jpg'],
			['progressive440.jpg', 'baseline440.jpg'],
			['progressive411.jpg', 'baseline411.jpg'],
			['progressive410.jpg', 'baseline410.jpg'],
			['separate.jpg', 'interleaved.jpg'],
			['grayProgressive.jpg', 'grayQuality.jpg'],
			['grayBlocksProgressive.jpg', 'grayBlocks.jpg'],
		]
		for (const [progressiveFile, baselineFile] of pairs) {
			const progressive = new JPEGDecoder(
				new Uint8Array(readFileSync(join(fixtureRoot, progressiveFile))),
			).decode()
			const baseline = new JPEGDecoder(
				new Uint8Array(readFileSync(join(fixtureRoot, baselineFile))),
			).decode()
			expect(progressive.samples).toStrictEqual(baseline.samples)
		}

		// Synthetic 24x8 progressive JPEG whose 1-byte DC refinement scan triggers ended=true on prefetch.
		const shortProg = buildImageFixtureShortProgressiveJPEG()
		const decodedShort = new JPEGDecoder(shortProg).decode()
		// Every block receives +8 DC refinement -> 128 + 8 / 8 = 129 across all 3 blocks (columns 0..23).
		expect(decodedShort.samples[0]).toBe(129)
		expect(decodedShort.samples[8 * 3]).toBe(129)
		expect(decodedShort.samples[16 * 3]).toBe(129)
	})

	it('prevents 16-bit dequantize overflow and refuses missing DQT, missing DHT, or invalid SOS spectral bounds', () => {
		// q[0]=300 * DC=200 = 60,000 > 32,767 must clamp to 255 rather than wrapping Int16Array negative.
		const overflow = buildImageFixtureOverflowJPEG()
		const decoded = new JPEGDecoder(overflow).decode()
		expect(decoded.samples.every((sample) => sample === 255)).toBe(true)

		for (const defect of ['dqt', 'dc', 'ac', 'spectral'] as const) {
			const bad = buildImageFixtureBadTableJPEG(defect)
			const error = captureImageFixtureError(() => new JPEGDecoder(bad).decode())
			expect(isImageError(error) && error.code === 'FORMAT').toBe(true)
		}
	})
})
