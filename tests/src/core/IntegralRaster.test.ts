import {
	binarizeSauvola,
	computeDifferenceHash,
	computeOtsuThreshold,
	createIntegralRaster,
	IntegralRaster,
	isImageError,
	rasterToLuma,
	segmentRasterLayout,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import { captureImageFixtureError } from '../../setup.js'

describe('IntegralRaster and document layout helpers', () => {
	it('computes exact Float64 sums and variances without overflow on 3000x4000 rasters', () => {
		const small = Uint8Array.of(10, 20, 30, 40)
		const integral = createIntegralRaster(small, 2, 2)
		expect(integral.width).toBe(2)
		expect(integral.height).toBe(2)
		expect(integral.sum(0, 0, 2, 2)).toBe(100)
		expect(integral.sum(1, 0, 1, 2)).toBe(60)
		expect(integral.variance(0, 0, 2, 2)).toBe(125)
		expect(integral.variance(0, 0, 1, 1)).toBe(0)

		const hugeWidth = 3000
		const hugeHeight = 4000
		const huge = new Uint8Array(hugeWidth * hugeHeight)
		huge.fill(255)
		const hugeIntegral = new IntegralRaster(huge, hugeWidth, hugeHeight)
		const expectedSum = hugeWidth * hugeHeight * 255
		expect(hugeIntegral.sum(0, 0, hugeWidth, hugeHeight)).toBe(expectedSum)
		expect(Number.isSafeInteger(hugeIntegral.sum(0, 0, hugeWidth, hugeHeight))).toBe(true)
		expect(hugeIntegral.variance(0, 0, hugeWidth, hugeHeight)).toBe(0)
	})

	it('computes plateau-midpoint Otsu thresholds matching bimodal red-on-white pages', () => {
		const red = rasterToLuma({
			width: 1,
			height: 1,
			samples: Uint8Array.of(255, 0, 0),
		})[0]
		expect(red).toBe(76)

		const bimodal = new Uint8Array(100)
		bimodal.fill(255)
		bimodal.fill(76, 0, 25)
		const threshold = computeOtsuThreshold(bimodal)
		expect(threshold).toBe(165)

		let foreground = 0
		for (let index = 0; index < bimodal.length; index += 1) {
			foreground += (bimodal[index] ?? 255) <= threshold ? 1 : 0
		}
		expect(foreground).toBe(25)
		expect(computeOtsuThreshold(new Uint8Array(16).fill(255))).toBe(127)
	})

	it('binarizes uneven illumination cleanly with Sauvola adaptive thresholding', () => {
		const width = 48
		const height = 24
		const luma = new Uint8Array(width * height)
		for (let y = 0; y < height; y += 1) {
			for (let x = 0; x < width; x += 1) {
				const bg = 120 + Math.floor((x / width) * 120)
				luma[y * width + x] = y >= 8 && y <= 14 && x >= 10 && x <= 38 ? bg - 80 : bg
			}
		}
		const mask = binarizeSauvola(createIntegralRaster(luma, width, height), {
			window: 11,
			weight: 0.35,
			range: 128,
		})
		expect(mask[10 * width + 12]).toBe(1)
		expect(mask[10 * width + 36]).toBe(1)
		expect(mask[2 * width + 2]).toBe(0)
		expect(mask[2 * width + 44]).toBe(0)
	})

	it('segments a 1000x1400 synthetic two-column and table scan within 15 ms and >= 95% IoU', () => {
		const width = 1000
		const height = 1400
		const luma = new Uint8Array(width * height)
		luma.fill(255)
		const expected = [
			{ x: 80, y: 60, width: 840, height: 120 },
			{ x: 80, y: 240, width: 390, height: 520 },
			{ x: 530, y: 240, width: 390, height: 520 },
			{ x: 80, y: 840, width: 840, height: 420 },
		]
		for (const box of expected) {
			for (let y = box.y; y < box.y + box.height; y += 1) {
				const inked = (y - box.y) % 24 < 6
				luma.fill(inked ? 20 : 255, y * width + box.x, y * width + box.x + box.width)
			}
			// Keep the bottom row of each box inked so the expected bounding box matches cleanly.
			luma.fill(
				20,
				(box.y + box.height - 1) * width + box.x,
				(box.y + box.height - 1) * width + box.x + box.width,
			)
		}
		const integral = createIntegralRaster(luma, width, height)
		const threshold = computeOtsuThreshold(luma)
		const start = performance.now()
		const blocks = segmentRasterLayout(integral, { threshold, gap: 40, floor: 20 })
		const elapsed = performance.now() - start

		expect(blocks.length).toBe(4)
		expect(elapsed).toBeLessThan(15)
		for (let index = 0; index < expected.length; index += 1) {
			const truth = expected[index]
			const found = blocks[index]
			expect(truth).toBeDefined()
			expect(found).toBeDefined()
			if (truth === undefined || found === undefined) {
				throw new Error(`Missing block pair at index ${index}.`)
			}
			const ix0 = Math.max(truth.x, found.x)
			const iy0 = Math.max(truth.y, found.y)
			const ix1 = Math.min(truth.x + truth.width, found.x + found.width)
			const iy1 = Math.min(truth.y + truth.height, found.y + found.height)
			const intersection = Math.max(0, ix1 - ix0) * Math.max(0, iy1 - iy0)
			const union = truth.width * truth.height + found.width * found.height - intersection
			expect(intersection / union).toBeGreaterThanOrEqual(0.95)
		}

		// Also exercise default Otsu threshold derivation on a compact image.
		const tiny = new Uint8Array(64 * 64).fill(255)
		for (let y = 10; y < 30; y += 1) tiny.fill(40, y * 64 + 10, y * 64 + 34)
		const tinyBlocks = segmentRasterLayout(createIntegralRaster(tiny, 64, 64))
		expect(tinyBlocks.length).toBe(1)
		expect(tinyBlocks[0]?.density ?? 0).toBeGreaterThan(0.5)
	})

	it('keeps dHash Hamming distance <= 2 under minor noise and >= 15 on distinct images', () => {
		const width = 36
		const height = 32
		const gradientA = new Uint8Array(width * height)
		const noisyA = new Uint8Array(width * height)
		const patternB = new Uint8Array(width * height)
		for (let y = 0; y < height; y += 1) {
			for (let x = 0; x < width; x += 1) {
				const base = Math.floor((x * 200) / width + (y * 50) / height)
				gradientA[y * width + x] = base
				const jitter = ((x * 7 + y * 13) % 5) - 2
				noisyA[y * width + x] = Math.min(255, Math.max(0, base + jitter))
				patternB[y * width + x] = (Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0 ? 240 : 15
			}
		}
		const hashA = computeDifferenceHash(gradientA, width, height)
		const hashNoisy = computeDifferenceHash(noisyA, width, height)
		const hashB = computeDifferenceHash(patternB, width, height)

		let diffNoise = hashA ^ hashNoisy
		let distNoise = 0
		for (let bit = 0; bit < 64; bit += 1) {
			distNoise += Number(diffNoise & 1n)
			diffNoise >>= 1n
		}
		let diffDistinct = hashA ^ hashB
		let distDistinct = 0
		for (let bit = 0; bit < 64; bit += 1) {
			distDistinct += Number(diffDistinct & 1n)
			diffDistinct >>= 1n
		}
		expect(distNoise).toBeLessThanOrEqual(2)
		expect(distDistinct).toBeGreaterThanOrEqual(15)
	})

	it('refuses invalid bounds and options with ImageError ARGUMENT', () => {
		const luma = new Uint8Array(16).fill(100)
		const integral = createIntegralRaster(luma, 4, 4)
		const errors = [
			captureImageFixtureError(() => createIntegralRaster(luma, 3, 4)),
			captureImageFixtureError(() => createIntegralRaster(luma, 0, 4)),
			captureImageFixtureError(() => integral.sum(-1, 0, 1, 1)),
			captureImageFixtureError(() => integral.sum(3, 0, 2, 1)),
			captureImageFixtureError(() => integral.variance(0, 0, 0, 1)),
			captureImageFixtureError(() => computeOtsuThreshold(new Uint8Array(0))),
			captureImageFixtureError(() => binarizeSauvola(integral, { window: 4 })),
			captureImageFixtureError(() => binarizeSauvola(integral, { weight: -1 })),
			captureImageFixtureError(() => binarizeSauvola(integral, { range: 0 })),
			captureImageFixtureError(() => segmentRasterLayout(integral, { gap: 0 })),
			captureImageFixtureError(() => segmentRasterLayout(integral, { floor: 0 })),
			captureImageFixtureError(() => segmentRasterLayout(integral, { depth: -1 })),
			captureImageFixtureError(() => segmentRasterLayout(integral, { density: 1.5 })),
			captureImageFixtureError(() => segmentRasterLayout(integral, { threshold: 256 })),
			captureImageFixtureError(() => computeDifferenceHash(luma, 3, 4)),
			captureImageFixtureError(() => computeDifferenceHash(luma, 0, 4)),
		]
		for (const error of errors) {
			expect(isImageError(error) && error.code === 'ARGUMENT').toBe(true)
		}
	})
})
