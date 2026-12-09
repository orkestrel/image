import { describe, expect, it } from 'vitest'
import {
	buildImageFixtureBadTableJPEG,
	buildImageFixtureCgBIPNG,
	buildImageFixtureGIF,
	buildImageFixtureJPEG,
	buildImageFixtureManyChunkPNG,
	buildImageFixtureMultiBlockDeflate,
	buildImageFixtureOverflowJPEG,
	buildImageFixturePNG,
	buildImageFixtureRaster,
	buildImageFixtureRawChunk,
	buildImageFixtureShortProgressiveJPEG,
	buildImageFixtureWebP,
	buildImageFixtureZipBomb,
	captureImageFixtureError,
	joinImageFixtureBytes,
	yieldImageFixtureStrips,
} from './setup.js'

describe('image test fixtures', () => {
	it('builds deterministic RGB24 rasters', () => {
		const first = buildImageFixtureRaster(4, 3)
		const second = buildImageFixtureRaster(4, 3)
		expect(first.samples).toStrictEqual(second.samples)
		expect(first.samples.length).toBe(36)
	})

	it('builds valid PNG, CgBI, GIF, WebP, JPEG, and zip-bomb fixtures', () => {
		const png = buildImageFixturePNG({
			width: 1,
			height: 1,
			depth: 8,
			color: 2,
			scanlines: Uint8Array.of(0, 10, 20, 30),
		})
		expect(png.subarray(0, 8)).toStrictEqual(Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10))
		expect(buildImageFixtureCgBIPNG(Uint8Array.of(0, 0, 1)).length).toBeGreaterThan(20)
		expect(buildImageFixtureGIF(8, 6).length).toBe(14)
		expect(buildImageFixtureWebP('vp8', 16, 12).length).toBe(30)
		expect(buildImageFixtureWebP('vp8l', 16, 12).length).toBe(25)
		expect(buildImageFixtureWebP('vp8x', 16, 12).length).toBe(30)
		expect(buildImageFixtureJPEG().subarray(0, 2)).toStrictEqual(Uint8Array.of(0xff, 0xd8))
		expect(buildImageFixtureRawChunk('IEND', new Uint8Array(0), 0).length).toBe(12)
		expect(joinImageFixtureBytes([Uint8Array.of(1), Uint8Array.of(2)])).toStrictEqual(
			Uint8Array.of(1, 2),
		)
		expect(buildImageFixtureZipBomb(4096).length).toBeLessThan(128)
		expect(buildImageFixtureMultiBlockDeflate(4, 8).length).toBe(4 * (5 + 8))
		expect(buildImageFixtureManyChunkPNG(3).length).toBeGreaterThan(60)
		expect(buildImageFixtureOverflowJPEG().subarray(0, 2)).toStrictEqual(Uint8Array.of(0xff, 0xd8))
		expect(buildImageFixtureShortProgressiveJPEG().subarray(0, 2)).toStrictEqual(
			Uint8Array.of(0xff, 0xd8),
		)
		expect(buildImageFixtureBadTableJPEG('dqt').subarray(0, 2)).toStrictEqual(
			Uint8Array.of(0xff, 0xd8),
		)
		expect(captureImageFixtureError(() => 1)).toBeUndefined()
		expect(
			captureImageFixtureError(() => {
				throw new Error('boom')
			}),
		).toBeInstanceOf(Error)
	})

	it('yields fixture strips asynchronously', async () => {
		const strip = buildImageFixtureRaster(2, 1)
		const seen: number[] = []
		for await (const next of yieldImageFixtureStrips([strip])) {
			seen.push(next.width)
		}
		expect(seen).toStrictEqual([2])
	})
})
