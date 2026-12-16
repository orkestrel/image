import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createJPEGDecoder, isImageError, isJPEGRaster, JPEGDecoder } from '@src/core'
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

	it('decodes 1-channel, 3-channel, and 4-channel baseline and progressive JPEGs through raster() with strict CMYK polarity and byte limits', () => {
		const gray = buildImageFixtureJPEG({ width: 8, height: 8 })
		const grayRaster = createJPEGDecoder(gray).raster()
		expect(isJPEGRaster(grayRaster)).toBe(true)
		expect(grayRaster.channels).toBe(1)
		expect(grayRaster.inverted).toBe(false)
		expect(grayRaster.samples.length).toBe(64)
		expect(grayRaster.samples[0]).toBe(128)

		// 1-channel and 3-channel streams keep inverted: false even with APP14 transform 0 or 2.
		const grayWithAdobe = buildImageFixtureJPEG({ width: 8, height: 8, adobeTransform: 0 })
		expect(new JPEGDecoder(grayWithAdobe).raster().inverted).toBe(false)
		const threeComp = [
			{ id: 1, h: 1, v: 1 },
			{ id: 2, h: 1, v: 1 },
			{ id: 3, h: 1, v: 1 },
		] as const
		const ycbcrWithAdobe = buildImageFixtureJPEG({
			width: 8,
			height: 8,
			components: threeComp,
			adobeTransform: 2,
		})
		const threeRaster = new JPEGDecoder(ycbcrWithAdobe).raster()
		expect(threeRaster.channels).toBe(3)
		expect(threeRaster.inverted).toBe(false)
		expect(threeRaster.samples).toStrictEqual(new JPEGDecoder(ycbcrWithAdobe).decode().samples)

		// 4-channel baseline and progressive with APP14 transforms 0, 1, 2, and absent.
		const fourComp = [
			{ id: 1, h: 1, v: 1 },
			{ id: 2, h: 1, v: 1 },
			{ id: 3, h: 1, v: 1 },
			{ id: 4, h: 1, v: 1 },
		] as const
		for (const progressive of [false, true]) {
			const cmyk = buildImageFixtureJPEG({
				width: 8,
				height: 8,
				components: fourComp,
				adobeTransform: 0,
				progressive,
			})
			const cmykRaster = new JPEGDecoder(cmyk).raster()
			expect(isJPEGRaster(cmykRaster)).toBe(true)
			expect(cmykRaster.channels).toBe(4)
			expect(cmykRaster.inverted).toBe(true)
			expect(cmykRaster.samples.subarray(0, 4)).toStrictEqual(Uint8Array.of(128, 128, 128, 128))

			const ycck = buildImageFixtureJPEG({
				width: 8,
				height: 8,
				components: fourComp,
				adobeTransform: 2,
				progressive,
			})
			const ycckRaster = new JPEGDecoder(ycck).raster()
			expect(ycckRaster.channels).toBe(4)
			expect(ycckRaster.inverted).toBe(true)
			expect(ycckRaster.samples.subarray(0, 4)).toStrictEqual(Uint8Array.of(127, 127, 127, 128))

			const bareFour = buildImageFixtureJPEG({
				width: 8,
				height: 8,
				components: fourComp,
				progressive,
			})
			const bareYcbcr = new JPEGDecoder(bareFour).raster()
			const bareCmyk = new JPEGDecoder(bareFour, { fallback: 'cmyk' }).raster()
			expect(bareYcbcr.channels).toBe(4)
			expect(bareYcbcr.inverted).toBe(false)
			expect(bareCmyk.inverted).toBe(false)
			expect(bareYcbcr.samples.subarray(0, 4)).toStrictEqual(Uint8Array.of(128, 128, 128, 128))
		}

		// Non-gray 4-component streams with transform=1 or undefined stay raw CMYK (never YCbCr->RGB).
		const dqt = new Uint8Array(69)
		dqt[0] = 0xff
		dqt[1] = 0xdb
		dqt[2] = 0x00
		dqt[3] = 67
		dqt[4] = 0x00
		dqt.fill(1, 5, 69)
		const dhtDC7 = Uint8Array.of(
			0xff,
			0xc4,
			0x00,
			20,
			0x00,
			1,
			0,
			0,
			0,
			0,
			0,
			0,
			0,
			0,
			0,
			0,
			0,
			0,
			0,
			0,
			0,
			0x07,
		)
		const dhtAC = Uint8Array.of(
			0xff,
			0xc4,
			0x00,
			20,
			0x10,
			1,
			0,
			0,
			0,
			0,
			0,
			0,
			0,
			0,
			0,
			0,
			0,
			0,
			0,
			0,
			0,
			0x00,
		)
		const sof = Uint8Array.of(
			0xff,
			0xc0,
			0x00,
			20,
			8,
			0,
			8,
			0,
			8,
			4,
			1,
			0x11,
			0,
			2,
			0x11,
			0,
			3,
			0x11,
			0,
			4,
			0x11,
			0,
		)
		const sos = Uint8Array.of(0xff, 0xda, 0x00, 14, 4, 1, 0, 2, 0, 3, 0, 4, 0, 0, 63, 0)
		// 4 blocks x (1-bit DC sym7=0, 7-bit DC diff, 1-bit AC EOB=0) = 36 bits, scaled by 1/8 IDCT DC factor:
		// Comp 0 diff=+64 -> 136, Comp 1 diff=+100 -> 141, Comp 2 diff=-100 -> 116, Comp 3 diff=-127 -> 112
		// Bitstream: 0 1000000 0 | 0 1100100 0 | 0 0011011 0 | 0 0000000 0 | 0000
		const entropy = Uint8Array.of(0x40, 0x32, 0x06, 0xc0, 0x00)
		const rawOneStream = joinImageFixtureBytes([
			Uint8Array.of(0xff, 0xd8),
			Uint8Array.of(0xff, 0xee, 0x00, 14, 0x41, 0x64, 0x6f, 0x62, 0x65, 0, 0, 100, 0, 0, 0, 1),
			dqt,
			dhtDC7,
			dhtAC,
			sof,
			sos,
			entropy,
			Uint8Array.of(0xff, 0xd9),
		])
		const rawOneRaster = new JPEGDecoder(rawOneStream).raster()
		expect(rawOneRaster.channels).toBe(4)
		expect(rawOneRaster.inverted).toBe(false)
		expect(rawOneRaster.samples.subarray(0, 4)).toStrictEqual(Uint8Array.of(136, 141, 116, 112))

		const rawAbsentStream = joinImageFixtureBytes([
			Uint8Array.of(0xff, 0xd8),
			dqt,
			dhtDC7,
			dhtAC,
			sof,
			sos,
			entropy,
			Uint8Array.of(0xff, 0xd9),
		])
		const rawAbsentRaster = new JPEGDecoder(rawAbsentStream).raster()
		expect(rawAbsentRaster.channels).toBe(4)
		expect(rawAbsentRaster.inverted).toBe(false)
		expect(rawAbsentRaster.samples.subarray(0, 4)).toStrictEqual(Uint8Array.of(136, 141, 116, 112))
		// Default decode() still follows fallback: 'ycbcr' (3-channel RGB) without routing through 4-channel raster().
		expect(new JPEGDecoder(rawAbsentStream).decode().samples.length).toBe(192)

		// Real-world cmyk.jpg fixture preserves 4 channels in raster().
		const fixtureRoot = join(process.cwd(), 'tests/fixtures/jpeg')
		const cmykBytes = new Uint8Array(readFileSync(join(fixtureRoot, 'cmyk.jpg')))
		const cmykFileRaster = new JPEGDecoder(cmykBytes).raster()
		expect(isJPEGRaster(cmykFileRaster)).toBe(true)
		expect(cmykFileRaster.channels).toBe(4)
		expect(cmykFileRaster.inverted).toBe(true)

		// Tight limits.bytes: 16x16 4-ch 4:2:0 fits 3-ch decode() (768 bytes, coeffBytes=896<=1600) while raster() (1024 bytes) throws LIMIT.
		const subsampledFour = buildImageFixtureJPEG({
			width: 16,
			height: 16,
			components: [
				{ id: 1, h: 2, v: 2 },
				{ id: 2, h: 1, v: 1 },
				{ id: 3, h: 1, v: 1 },
				{ id: 4, h: 1, v: 1 },
			],
		})
		const tightDecoder = new JPEGDecoder(subsampledFour, { limits: { bytes: 800 } })
		expect(tightDecoder.decode().samples.length).toBe(768)
		const rasterLimitErr = captureImageFixtureError(() => tightDecoder.raster())
		expect(isImageError(rasterLimitErr) && rasterLimitErr.code === 'LIMIT').toBe(true)

		// 1-ch 8x8 fits 64-byte raster() budget even when < 192 bytes.
		expect(new JPEGDecoder(gray, { limits: { bytes: 64 } }).raster().samples.length).toBe(64)
	})
})
