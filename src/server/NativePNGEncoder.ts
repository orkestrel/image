import type { PNGFilter, Raster } from '@src/core'
import type { NativePNGEncoderInterface, NativePNGEncoderOptions } from './types.js'
import { constants, deflateSync } from 'node:zlib'
import {
	isSafeInteger,
	optionalOption,
	optionFaultToError,
	resolveOptionFields,
} from '@orkestrel/contract'
import {
	buildPNGImage,
	encodePNGScanlines,
	ImageError,
	isPNGFilter,
	isRaster,
	PNG_DIMENSION_LIMIT,
	PNG_SAMPLE_LIMIT,
} from '@src/core'
import { computeNativeCRC32 } from './helpers.js'

/**
 * Encodes 8-bit RGB24 {@link Raster} images into PNG byte streams using native `node:zlib` routines.
 *
 * @example
 * ```ts
 * const encoder = new NativePNGEncoder(raster, { level: 6 })
 * const png = encoder.encode()
 * ```
 */
export class NativePNGEncoder implements NativePNGEncoderInterface {
	readonly #raster: Raster
	readonly #level: number | undefined
	readonly #filter: PNGFilter | undefined

	/**
	 * Creates one native PNG encoder bound to an RGB24 raster.
	 *
	 * @param raster - Source RGB24 raster
	 * @param options - Optional zlib compression level and fixed scanline filter code
	 */
	constructor(raster: Raster, options?: NativePNGEncoderOptions) {
		if (!isRaster(raster)) {
			throw new ImageError('NativePNGEncoder requires a valid RGB24 Raster.', { code: 'ARGUMENT' })
		}
		const resolved = resolveOptionFields(
			options ?? {},
			{
				level: optionalOption(
					(value: unknown): value is number => isSafeInteger(value) && value >= 1 && value <= 9,
				),
				filter: optionalOption(isPNGFilter),
			},
			{
				door: 'NativePNGEncoder',
				refuse: (fault) =>
					new ImageError(optionFaultToError(fault, 'NativePNGEncoder').message, {
						code: 'ARGUMENT',
						context: { path: fault.path, reason: fault.reason },
					}),
			},
		)
		this.#raster = raster
		this.#level = resolved.level
		this.#filter = resolved.filter
	}

	/**
	 * Encodes the raster into a compressed PNG byte stream using native `node:zlib` deflate.
	 *
	 * @returns Compressed PNG file bytes
	 */
	encode(): Uint8Array<ArrayBuffer> {
		this.#checkLimits()
		const scanlines = encodePNGScanlines(this.#raster, this.#filter)
		const strategy = this.#filter === 0 ? constants.Z_DEFAULT_STRATEGY : constants.Z_FILTERED
		const compressed = this.#deflateScanlines(scanlines, this.#level, strategy)
		return buildPNGImage(this.#raster.width, this.#raster.height, compressed, computeNativeCRC32)
	}

	/**
	 * Encodes the raster into an uncompressed stored-block PNG byte stream (`level: 0`).
	 *
	 * @returns Uncompressed PNG file bytes
	 */
	stored(): Uint8Array<ArrayBuffer> {
		this.#checkLimits()
		const scanlines = encodePNGScanlines(this.#raster, 0)
		const compressed = this.#deflateScanlines(scanlines, 0, constants.Z_DEFAULT_STRATEGY)
		return buildPNGImage(this.#raster.width, this.#raster.height, compressed, computeNativeCRC32)
	}

	#deflateScanlines(
		scanlines: Uint8Array,
		level: number | undefined,
		strategy: number,
	): Uint8Array {
		try {
			return deflateSync(scanlines, level !== undefined ? { level, strategy } : { strategy })
		} catch (cause) {
			throw new ImageError('Native zlib PNG deflate failed.', {
				code: 'WRITE',
				cause,
			})
		}
	}

	#checkLimits(): void {
		const { width, height, samples } = this.#raster
		if (
			width > PNG_DIMENSION_LIMIT ||
			height > PNG_DIMENSION_LIMIT ||
			samples.length > PNG_SAMPLE_LIMIT
		) {
			throw new ImageError(
				`PNG raster ${width}x${height} (${samples.length} bytes) exceeds PNG specification limits.`,
				{ code: 'LIMIT', context: { width, height, samples: samples.length } },
			)
		}
	}
}
