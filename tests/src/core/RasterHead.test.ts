import { createHostileValues } from '@orkestrel/test'
import {
	computeRasterGradient,
	createRasterHead,
	expandCodebookWeights,
	foldRasterWeights,
	isImageError,
	isRasterCodebook,
	isRasterHeadLabels,
	isRasterHeadPolarity,
	RASTER_HEAD_CHANNELS,
	RASTER_HEAD_EXPONENT,
	RASTER_HEAD_POLARITIES,
	RASTER_HEAD_SLICE,
	RasterHead,
	rasterToLuma,
	scoreRasterHead,
	selectRasterLabel,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import { MNIST154_CODEBOOK, MNIST154_SAMPLES } from '../../fixtures/mnist/mnist154.js'
import { captureImageFixtureError } from '../../setup.js'

const DIGIT_LABELS: readonly string[] = Object.freeze([
	'0',
	'1',
	'2',
	'3',
	'4',
	'5',
	'6',
	'7',
	'8',
	'9',
])

describe('RasterHead', () => {
	it('matches all 20 real MNIST t10k reference predictions and preserves Uint8Array vs Float64Array scale invariance', () => {
		expect(RASTER_HEAD_EXPONENT).toBe(11)
		expect(RASTER_HEAD_CHANNELS).toBe(6)
		expect(RASTER_HEAD_SLICE).toBe(3)
		expect(RASTER_HEAD_POLARITIES).toStrictEqual(['min', 'max'])

		const head = createRasterHead({
			labels: DIGIT_LABELS,
			width: 28,
			height: 28,
			codebook: MNIST154_CODEBOOK,
		})
		expect(head.width).toBe(28)
		expect(head.height).toBe(28)
		expect(head.polarity).toBe('min')
		expect(head.labels).toStrictEqual(DIGIT_LABELS)

		for (const sample of MNIST154_SAMPLES) {
			const pixels = Uint8Array.from(atob(sample.base64), (ch) => ch.charCodeAt(0))
			const u8Scores = head.score(pixels)
			expect(head.classify(pixels)).toBe(sample.expected)

			const scaled = new Float64Array(pixels.length)
			for (let index = 0; index < pixels.length; index += 1) {
				scaled[index] = (pixels[index] ?? 0) / 255
			}
			const f64Scores = head.score(scaled)
			expect(head.classify(scaled)).toBe(sample.expected)
			for (let cls = 0; cls < DIGIT_LABELS.length; cls += 1) {
				const expected = (u8Scores[cls] ?? 0) / (255 * 255)
				const actual = f64Scores[cls] ?? 0
				const tolerance = Math.max(1e-6, Math.abs(expected) * 1e-12)
				expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance)
			}
		}
	})

	it('supports explicit weights, custom square and non-square dimensions, bias, polarity, and defensive copies', () => {
		const labels = ['cat', 'dog']
		const modes = 6
		const weights = new Float64Array([1, 0, -1, 0.5, 0, 0, -1, 0, 1, -0.5, 0, 0])
		const bias = new Float64Array([0, 0])

		const square = new RasterHead({
			labels,
			width: 8,
			height: 8,
			weights,
			modes,
			bias,
			polarity: 'min',
		})
		const rect = createRasterHead({
			labels,
			width: 16,
			height: 12,
			weights,
			modes,
			bias,
			polarity: 'max',
		})

		const squarePixels = new Uint8Array(8 * 8)
		squarePixels[9] = 120
		squarePixels[10] = 240
		squarePixels[17] = 60
		const beforeSquare = square.score(squarePixels)

		labels[0] = 'mutated'
		weights.fill(999)
		bias[0] = 1e9
		expect(square.labels).toStrictEqual(['cat', 'dog'])
		expect(square.score(squarePixels)).toStrictEqual(beforeSquare)

		const rectPixels = new Uint8Array(16 * 12)
		rectPixels[18] = 200
		rectPixels[35] = 100
		const rectScores = rect.score(rectPixels)
		const expectedMax = (rectScores[1] ?? 0) > (rectScores[0] ?? 0) ? 'dog' : 'cat'
		expect(rect.classify(rectPixels)).toBe(expectedMax)

		const biased = new RasterHead({
			labels: ['a', 'b'],
			width: 4,
			height: 4,
			weights: new Float64Array(2 * 6),
			modes: 6,
			bias: new Float64Array([10, -10]),
			polarity: 'min',
		})
		expect(biased.classify(new Uint8Array(16))).toBe('b')
		expect(selectRasterLabel(Float64Array.of(5, 5), ['first', 'second'], 'min')).toBe('first')
		expect(selectRasterLabel(Float64Array.of(5, 5), ['first', 'second'], 'max')).toBe('first')
	})

	it('expands codebooks, folds weights, computes gradients, and converts RGB24 rasters to luma', () => {
		const expanded = expandCodebookWeights('AB', 2, 11)
		expect(expanded.length).toBe(4)
		expect(expandCodebookWeights(MNIST154_CODEBOOK, 10).length).toBe(570)

		const folded = foldRasterWeights(new Float64Array(2 * 6), 2, 6, 4, 4)
		expect(folded.length).toBe(2 * 16 * 6)
		expect(scoreRasterHead(new Uint8Array(16), folded, undefined, 2, 4, 4)).toStrictEqual(
			Float64Array.of(0, 0),
		)

		expect(computeRasterGradient(Uint8Array.of(0, 10, 20, 30), 2, 2, 0, 1, 0)).toBe(20)
		expect(computeRasterGradient(Uint8Array.of(0, 10, 20, 30), 2, 2, 0, 2, 0)).toBe(40)

		const luma = rasterToLuma({
			width: 2,
			height: 1,
			samples: Uint8Array.of(255, 255, 255, 0, 0, 0),
		})
		expect(luma).toStrictEqual(Uint8Array.of(255, 0))
	})

	it('keeps validators total over hostile values and rejects invalid arguments with ImageError ARGUMENT', () => {
		for (const hostile of createHostileValues()) {
			expect(isRasterHeadPolarity(hostile)).toBe(false)
			expect(isRasterCodebook(hostile)).toBe(false)
			expect(isRasterHeadLabels(hostile)).toBe(false)
		}
		expect(isRasterHeadPolarity('min')).toBe(true)
		expect(isRasterHeadPolarity('max')).toBe(true)
		expect(isRasterCodebook('AB')).toBe(true)
		expect(isRasterCodebook('')).toBe(false)
		expect(isRasterCodebook('\n')).toBe(false)
		expect(isRasterHeadLabels(['0', '1'])).toBe(true)
		expect(isRasterHeadLabels([])).toBe(false)
		expect(isRasterHeadLabels(['0', '0'])).toBe(false)
		expect(isRasterHeadLabels([''])).toBe(false)

		const cases = [
			captureImageFixtureError(() =>
				createRasterHead({ labels: ['0'], width: 1, height: 4, codebook: 'A' }),
			),
			captureImageFixtureError(() =>
				createRasterHead({ labels: ['0'], width: 4, height: -0, codebook: 'A' }),
			),
			captureImageFixtureError(() => createRasterHead({ labels: ['0'], width: 4, height: 4 })),
			captureImageFixtureError(() =>
				createRasterHead({
					labels: ['0'],
					width: 4,
					height: 4,
					codebook: 'A',
					weights: new Float64Array(1),
					modes: 1,
				}),
			),
			captureImageFixtureError(() =>
				createRasterHead({
					labels: ['0'],
					width: 4,
					height: 4,
					weights: new Float64Array(1),
				}),
			),
			captureImageFixtureError(() =>
				createRasterHead({
					labels: ['0'],
					width: 4,
					height: 4,
					codebook: 'AB',
					modes: 1,
				}),
			),
			captureImageFixtureError(() =>
				createRasterHead({
					labels: ['0'],
					width: 4,
					height: 4,
					codebook: 'A',
					slice: 0,
				}),
			),
			captureImageFixtureError(() =>
				createRasterHead({
					labels: ['0'],
					width: 4,
					height: 4,
					codebook: 'A',
					exponent: 0,
				}),
			),
			captureImageFixtureError(() =>
				createRasterHead({
					labels: ['0', '1'],
					width: 4,
					height: 4,
					codebook: 'A',
					bias: new Float64Array(1),
				}),
			),
			captureImageFixtureError(() =>
				createRasterHead({
					labels: ['0'],
					width: 4,
					height: 4,
					codebook: 'A',
					bias: new Float64Array([NaN]),
				}),
			),
			captureImageFixtureError(() =>
				createRasterHead({
					labels: ['0'],
					width: 4,
					height: 4,
					weights: new Float64Array([Infinity]),
					modes: 1,
				}),
			),
			captureImageFixtureError(() => computeRasterGradient(new Uint8Array(16), 4, 4, 0, 3, 0)),
			captureImageFixtureError(() => computeRasterGradient(new Uint8Array(16), 4, 4, 0, 1, 3)),
			captureImageFixtureError(() => expandCodebookWeights('', 2)),
			captureImageFixtureError(() => expandCodebookWeights('A', 0)),
			captureImageFixtureError(() => expandCodebookWeights('A', 2, 0)),
			captureImageFixtureError(() => foldRasterWeights(new Float64Array(2), 2, 2, 4, 4)),
			captureImageFixtureError(() => selectRasterLabel(Float64Array.of(1), ['a', 'b'], 'min')),
			captureImageFixtureError(() => selectRasterLabel(Float64Array.of(NaN, 1), ['a', 'b'], 'min')),
			captureImageFixtureError(() =>
				rasterToLuma({
					width: 2,
					height: 1,
					samples: new Uint8Array(2),
				}),
			),
		]
		for (const error of cases) {
			expect(isImageError(error) && error.code === 'ARGUMENT').toBe(true)
		}

		const head = createRasterHead({
			labels: ['a', 'b'],
			width: 4,
			height: 4,
			codebook: 'A',
		})
		const shortError = captureImageFixtureError(() => head.score(new Uint8Array(8)))
		expect(isImageError(shortError) && shortError.code === 'ARGUMENT').toBe(true)
		const nonFinite = new Float64Array(16)
		nonFinite[3] = Number.POSITIVE_INFINITY
		const finiteError = captureImageFixtureError(() => head.score(nonFinite))
		expect(isImageError(finiteError) && finiteError.code === 'ARGUMENT').toBe(true)
	})
})
