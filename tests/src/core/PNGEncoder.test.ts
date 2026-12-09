import { createPNGEncoder, ImageError, PNGDecoder, PNGEncoder, scanPNGChunks } from '@src/core'
import { describe, expect, it } from 'vitest'
import { buildImageFixtureRaster } from '../../setup.js'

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
})
