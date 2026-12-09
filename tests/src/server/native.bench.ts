import { NativePNGDecoder, NativePNGEncoder } from '@src/server'
import { describe, it } from 'vitest'
import { buildImageFixtureRaster } from '../../setup.js'

const raster1024 = buildImageFixtureRaster(1024, 1024)
const png1024 = new NativePNGEncoder(raster1024, { level: 6 }).encode()

describe('server native PNG codec benchmarks', () => {
	it('measures NativePNGDecoder 1024x1024 with checksum true vs false', async ({ bench }) => {
		await bench.compare(
			bench('NativePNGDecoder 1024^2 (checksum: true)', () => {
				new NativePNGDecoder(png1024, { checksum: true }).decode()
			}),
			bench('NativePNGDecoder 1024^2 (checksum: false)', () => {
				new NativePNGDecoder(png1024, { checksum: false }).decode()
			}),
			{ time: 200, warmupIterations: 1 },
		)
	})

	it('measures NativePNGDecoder chunks + header + decode reuse on 1024x1024', async ({ bench }) => {
		await bench('NativePNGDecoder chunks+header+decode 1024^2', () => {
			const decoder = new NativePNGDecoder(png1024)
			decoder.chunks()
			decoder.header()
			decoder.decode()
		}).run({ time: 200, warmupIterations: 1 })
	})

	it('measures NativePNGEncoder 1024x1024 encode', async ({ bench }) => {
		await bench('NativePNGEncoder 1024^2 encode', () => {
			new NativePNGEncoder(raster1024, { level: 6 }).encode()
		}).run({ time: 200, warmupIterations: 1 })
	})
})
