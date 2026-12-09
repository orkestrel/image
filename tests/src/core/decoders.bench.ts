import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import {
	buildPNGChunk,
	composeRasters,
	computeCRC32,
	DeflateEncoder,
	InflateDecoder,
	JPEGDecoder,
	PNGEncoder,
	readPNGFile,
	resizeRasterArea,
	resizeRasterBicubic,
} from '@src/core'
import { describe, it } from 'vitest'
import { buildImageFixtureRaster, joinImageFixtureBytes } from '../../setup.js'

const raster1024 = buildImageFixtureRaster(1024, 1024)
const bytes3MiB = raster1024.samples
const compressed3MiB = new Uint8Array(deflateSync(bytes3MiB))

const fixtureRoot = join(process.cwd(), 'tests/fixtures/jpeg')
const baselineJPEG = new Uint8Array(readFileSync(join(fixtureRoot, 'baseline.jpg')))
const progressiveJPEG = new Uint8Array(readFileSync(join(fixtureRoot, 'progressive444.jpg')))

const tile256 = buildImageFixtureRaster(256, 256)
const composeLayers = Array.from({ length: 16 }, (_, index) => ({
	raster: tile256,
	x: (index % 4) * 256,
	y: Math.floor(index / 4) * 256,
}))

const minimalPNG = new PNGEncoder(buildImageFixtureRaster(4, 4)).encode()
const iendOffset = minimalPNG.length - 12
const textChunk = buildPNGChunk('tEXt', new TextEncoder().encode('Comment\0bench'))
const manyChunkPNG = joinImageFixtureBytes([
	minimalPNG.subarray(0, iendOffset),
	...Array.from({ length: 1000 }, () => textChunk),
	minimalPNG.subarray(iendOffset),
])

describe('core image codec and raster benchmarks', () => {
	it('measures InflateDecoder on 3 MiB zlib payload', async ({ bench }) => {
		await bench('InflateDecoder 3 MiB', () => {
			new InflateDecoder(compressed3MiB).decompress()
		}).run({ time: 200, warmupIterations: 1 })
	})

	it('measures DeflateEncoder on 3 MiB payload', async ({ bench }) => {
		await bench('DeflateEncoder 3 MiB', () => {
			new DeflateEncoder(bytes3MiB).compress()
		}).run({ time: 200, warmupIterations: 0, iterations: 2 })
	})

	it('measures computeCRC32 on 3 MiB payload', async ({ bench }) => {
		await bench('computeCRC32 3 MiB', () => {
			computeCRC32(bytes3MiB)
		}).run({ time: 200, warmupIterations: 1 })
	})

	it('measures JPEGDecoder on 150x103 baseline and progressive fixtures', async ({ bench }) => {
		await bench.compare(
			bench('JPEGDecoder baseline 150x103', () => {
				new JPEGDecoder(baselineJPEG).decode()
			}),
			bench('JPEGDecoder progressive 150x103', () => {
				new JPEGDecoder(progressiveJPEG).decode()
			}),
			{ time: 200, warmupIterations: 1 },
		)
	})

	it('measures composeRasters on 1024x1024 with 16 layers', async ({ bench }) => {
		await bench('composeRasters 1024^2 x 16 layers', () => {
			composeRasters({ width: 1024, height: 1024, layers: composeLayers })
		}).run({ time: 200, warmupIterations: 1 })
	})

	it('measures resizeRasterBicubic and resizeRasterArea from 1024x1024 to 512x512', async ({
		bench,
	}) => {
		await bench.compare(
			bench('resizeRasterBicubic 1024 -> 512', () => {
				resizeRasterBicubic(raster1024, 512, 512)
			}),
			bench('resizeRasterArea 1024 -> 512', () => {
				resizeRasterArea(raster1024, 512, 512)
			}),
			{ time: 200, warmupIterations: 1 },
		)
	})

	it('measures readPNGFile on 1,000 ancillary chunks', async ({ bench }) => {
		await bench('readPNGFile 1000 tEXt chunks', () => {
			readPNGFile(manyChunkPNG, { checksum: false })
		}).run({ time: 200, warmupIterations: 1 })
	})
})
