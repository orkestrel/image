import { createHash } from 'node:crypto'
import {
	createPNGEncoder,
	ImageError,
	InflateDecoder,
	isImageError,
	PNG_DIMENSION_LIMIT,
	PNGDecoder,
	PNGEncoder,
	readPNGFile,
	scanPNGChunks,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import { buildImageFixtureRaster, captureImageFixtureError } from '../../setup.js'

describe('PNGEncoder', () => {
	it('encodes compressed and stored PNGs that round-trip strictly through PNGDecoder', () => {
		const raster = buildImageFixtureRaster(11, 9)
		const encoder = createPNGEncoder(raster)
		const compressed = encoder.encode()
		const stored = encoder.stored()

		expect(scanPNGChunks(compressed).map((chunk) => chunk.tag)).toStrictEqual([
			'IHDR',
			'IDAT',
			'IEND',
		])
		expect(scanPNGChunks(stored).map((chunk) => chunk.tag)).toStrictEqual(['IHDR', 'IDAT', 'IEND'])
		expect(new PNGDecoder(compressed).decode()).toStrictEqual(raster)
		expect(new PNGDecoder(stored).decode()).toStrictEqual(raster)
	})

	it('refuses invalid rasters at construction with ARGUMENT', () => {
		expect(() => new PNGEncoder({ width: 2, height: 2, samples: new Uint8Array(3) })).toThrow(
			ImageError,
		)
	})

	it('pins deterministic output digests and skips Up/Paeth filters on row 0 across 1x1, 1xN, Nx1, and gradient rasters', () => {
		for (const [width, height, expectedHex] of [
			[1, 1, '6a4d241f2ba54dafc619c64dc8de7035dedb310ad472be6d921e5044d0b3a6d5'],
			[1, 7, '4d5ea8ee73f72db42064c239e752219b07d45764aa24f9595eda4ee72078e9bd'],
			[7, 1, 'c900c9be8a41d556b7e9885680c9649d45cc1463bb404f28603e26f9b08b9698'],
			[11, 9, '193f3416490d2689e032e2687b2d04f8df948d8440ab06721ea71902b6a86fdc'],
		] as const) {
			const raster = buildImageFixtureRaster(width, height)
			const png = new PNGEncoder(raster).encode()
			expect(createHash('sha256').update(png).digest('hex')).toBe(expectedHex)
			expect(new PNGDecoder(png).decode()).toStrictEqual(raster)
			const scanlines = new InflateDecoder(readPNGFile(png).stream).decompress()
			expect([0, 1, 3]).toContain(scanlines[0])
		}
	})

	it('enforces PNG_DIMENSION_LIMIT before scanline allocation in encode and stored', () => {
		const oversizedWidth = PNG_DIMENSION_LIMIT + 1
		const oversized = {
			width: oversizedWidth,
			height: 1,
			samples: new Uint8Array(oversizedWidth * 3),
		}
		const encoder = new PNGEncoder(oversized)
		const encodeErr = captureImageFixtureError(() => encoder.encode())
		const storedErr = captureImageFixtureError(() => encoder.stored())
		expect(isImageError(encodeErr) && encodeErr.code === 'LIMIT').toBe(true)
		expect(isImageError(storedErr) && storedErr.code === 'LIMIT').toBe(true)
	})
})
