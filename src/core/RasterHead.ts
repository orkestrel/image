import type { RasterHeadInterface, RasterHeadOptions, RasterHeadPolarity } from './types.js'
import {
	defaultOption,
	isSafeInteger,
	optionalOption,
	optionFaultToError,
	requiredOption,
	resolveOptionFields,
} from '@orkestrel/contract'
import { RASTER_HEAD_EXPONENT, RASTER_HEAD_SLICE } from './constants.js'
import { ImageError } from './errors.js'
import {
	expandCodebookWeights,
	foldRasterWeights,
	scoreRasterHead,
	selectRasterLabel,
} from './helpers.js'
import { isRasterCodebook, isRasterHeadLabels, isRasterHeadPolarity } from './validators.js'

/**
 * Classifies single-channel raster pixel arrays using folded 6-channel curvature linear weights.
 *
 * @remarks
 * Precomputes the folded `[classes, width * height * 6]` weight matrix once at construction so
 * repeated `score` and `classify` calls skip any inverse transform and stay sparse over non-zero
 * pixels. Caller-owned `labels`, `weights`, and `bias` inputs are copied defensively.
 *
 * @example
 * ```ts
 * const head = new RasterHead({
 * 	labels: ['a', 'b'],
 * 	width: 4,
 * 	height: 4,
 * 	weights: new Float64Array(2 * 6),
 * 	modes: 6,
 * })
 * head.classify(new Uint8Array(16)) // 'a'
 * ```
 */
export class RasterHead implements RasterHeadInterface {
	readonly #labels: readonly string[]
	readonly #width: number
	readonly #height: number
	readonly #polarity: RasterHeadPolarity
	readonly #matrix: Float64Array
	readonly #bias: Float64Array | undefined

	/**
	 * Validates options and precomputes the folded curvature weight matrix.
	 *
	 * @param options - Labels, dimensions, polarity, optional bias, and either `codebook` or `weights`
	 */
	constructor(options: RasterHeadOptions) {
		const resolved = resolveOptionFields(
			options,
			{
				labels: requiredOption(isRasterHeadLabels),
				width: requiredOption(
					(value: unknown): value is number => isSafeInteger(value) && value >= 2,
				),
				height: requiredOption(
					(value: unknown): value is number => isSafeInteger(value) && value >= 2,
				),
				codebook: optionalOption(isRasterCodebook),
				weights: optionalOption(
					(value: unknown): value is Float64Array => value instanceof Float64Array,
				),
				modes: optionalOption(
					(value: unknown): value is number => isSafeInteger(value) && value >= 1,
				),
				slice: defaultOption(
					(value: unknown): value is number => isSafeInteger(value) && value >= 1,
					RASTER_HEAD_SLICE,
				),
				exponent: defaultOption(
					(value: unknown): value is number => isSafeInteger(value) && value >= 1,
					RASTER_HEAD_EXPONENT,
				),
				bias: optionalOption(
					(value: unknown): value is Float64Array => value instanceof Float64Array,
				),
				polarity: defaultOption(isRasterHeadPolarity, 'min'),
			},
			{
				door: 'RasterHead',
				refuse: (fault) =>
					new ImageError(optionFaultToError(fault, 'RasterHead').message, {
						code: 'ARGUMENT',
						context: { path: fault.path, reason: fault.reason },
					}),
			},
		)
		const hasCodebook = resolved.codebook !== undefined
		const hasWeights = resolved.weights !== undefined
		if (hasCodebook === hasWeights) {
			throw new ImageError('RasterHead requires either codebook or weights, never both.', {
				code: 'ARGUMENT',
			})
		}
		const classes = resolved.labels.length
		if (resolved.bias !== undefined) {
			if (resolved.bias.length !== classes) {
				throw new ImageError(
					`Bias length ${resolved.bias.length} does not match class count ${classes}.`,
					{ code: 'ARGUMENT', context: { length: resolved.bias.length, classes } },
				)
			}
			for (let index = 0; index < resolved.bias.length; index += 1) {
				if (!Number.isFinite(resolved.bias[index] ?? NaN)) {
					throw new ImageError(`Bias entry at index ${index} must be finite.`, {
						code: 'ARGUMENT',
						context: { index },
					})
				}
			}
		}
		const modes =
			resolved.codebook !== undefined
				? (resolved.modes ?? resolved.codebook.length)
				: resolved.modes
		if (modes === undefined) {
			throw new ImageError('RasterHead requires modes when weights are supplied.', {
				code: 'ARGUMENT',
			})
		}
		if (resolved.codebook !== undefined && modes !== resolved.codebook.length) {
			throw new ImageError(
				`Modes (${modes}) must equal codebook length (${resolved.codebook.length}).`,
				{ code: 'ARGUMENT', context: { modes, length: resolved.codebook.length } },
			)
		}
		const raw =
			resolved.codebook !== undefined
				? expandCodebookWeights(resolved.codebook, classes, resolved.exponent)
				: new Float64Array(resolved.weights ?? [])
		this.#labels = Object.freeze([...resolved.labels])
		this.#width = resolved.width
		this.#height = resolved.height
		this.#polarity = resolved.polarity
		this.#matrix = foldRasterWeights(
			raw,
			classes,
			modes,
			resolved.width,
			resolved.height,
			resolved.slice,
		)
		this.#bias = resolved.bias !== undefined ? new Float64Array(resolved.bias) : undefined
	}

	/** Holds the ordered immutable class labels corresponding to each score row. */
	get labels(): readonly string[] {
		return this.#labels
	}

	/** Holds the expected input raster width in pixels. */
	get width(): number {
		return this.#width
	}

	/** Holds the expected input raster height in pixels. */
	get height(): number {
		return this.#height
	}

	/** Holds the score selection polarity (`'min'` or `'max'`). */
	get polarity(): RasterHeadPolarity {
		return this.#polarity
	}

	/**
	 * Computes raw class scores for one flattened `width * height` pixel array.
	 *
	 * @param pixels - Flattened single-channel pixels of length `width * height`
	 * @returns `Float64Array` of length `labels.length`
	 */
	score(pixels: ArrayLike<number>): Float64Array {
		return scoreRasterHead(
			pixels,
			this.#matrix,
			this.#bias,
			this.#labels.length,
			this.#width,
			this.#height,
		)
	}

	/**
	 * Returns the winning class label for one flattened `width * height` pixel array.
	 *
	 * @param pixels - Flattened single-channel pixels of length `width * height`
	 * @returns Winning class label under {@link polarity}
	 */
	classify(pixels: ArrayLike<number>): string {
		return selectRasterLabel(this.score(pixels), this.#labels, this.#polarity)
	}
}
