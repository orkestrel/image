import type { PNGFilter, Raster } from '@src/core'
import type { NativePNGEncoderInterface, NativePNGEncoderOptions } from './types.js'
import { deflateSync } from 'node:zlib'
import {
	isSafeInteger,
	optionalOption,
	optionFaultToError,
	pickDefined,
	resolveOptionFields,
} from '@orkestrel/contract'
import {
	encodePNGRow,
	ImageError,
	isPNGFilter,
	isRaster,
	PNG_DIMENSION_LIMIT,
	PNG_FILTERS,
	PNG_SAMPLE_LIMIT,
	PNG_SIGNATURE,
} from '@src/core'
import { buildNativePNGChunk, deflateNative } from './helpers.js'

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
		const scanlines =
			this.#filter !== undefined
				? this.#encodeFixedScanlines(this.#filter)
				: this.#encodeAdaptiveScanlines()
		const compressed = deflateNative(scanlines, pickDefined({ level: this.#level }))
		return this.#framePNG(compressed)
	}

	/**
	 * Encodes the raster into an uncompressed stored-block PNG byte stream (`level: 0`).
	 *
	 * @returns Uncompressed PNG file bytes
	 */
	stored(): Uint8Array<ArrayBuffer> {
		this.#checkLimits()
		const scanlines = this.#encodeFixedScanlines(0)
		const raw = deflateSync(scanlines, { level: 0 })
		const body = new Uint8Array(raw.length)
		body.set(raw)
		return this.#framePNG(body)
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

	#encodeFixedScanlines(filter: PNGFilter): Uint8Array<ArrayBuffer> {
		const { width, height, samples } = this.#raster
		const stride = width * 3
		const output = new Uint8Array(height * (stride + 1))
		for (let row = 0; row < height; row += 1) {
			const current = samples.subarray(row * stride, (row + 1) * stride)
			const previous = row > 0 ? samples.subarray((row - 1) * stride, row * stride) : undefined
			const dst = row * (stride + 1)
			output[dst] = filter
			output.set(filter === 0 ? current : encodePNGRow(filter, current, previous, 3), dst + 1)
		}
		return output
	}

	#encodeAdaptiveScanlines(): Uint8Array<ArrayBuffer> {
		const { width, height, samples } = this.#raster
		const stride = width * 3
		const output = new Uint8Array(height * (stride + 1))
		for (let row = 0; row < height; row += 1) {
			const current = samples.subarray(row * stride, (row + 1) * stride)
			const previous = row > 0 ? samples.subarray((row - 1) * stride, row * stride) : undefined
			const candidates = PNG_FILTERS.map((filter) => {
				const encoded = encodePNGRow(filter, current, previous, 3)
				let sad = 0
				for (let index = 0; index < encoded.length; index += 1) {
					const byte = encoded[index] ?? 0
					sad += byte < 128 ? byte : 256 - byte
				}
				return [filter, sad, encoded] as const
			})
			const best = candidates.reduce((winner, entry) => (entry[1] < winner[1] ? entry : winner))
			const dst = row * (stride + 1)
			output[dst] = best[0]
			output.set(best[2], dst + 1)
		}
		return output
	}

	#framePNG(idatBody: Uint8Array): Uint8Array<ArrayBuffer> {
		const { width, height } = this.#raster
		const ihdr = new Uint8Array(13)
		const view = new DataView(ihdr.buffer)
		view.setUint32(0, width, false)
		view.setUint32(4, height, false)
		ihdr[8] = 8
		ihdr[9] = 2
		const ihdrChunk = buildNativePNGChunk('IHDR', ihdr)
		const idatChunk = buildNativePNGChunk('IDAT', idatBody)
		const iendChunk = buildNativePNGChunk('IEND', new Uint8Array(0))
		const output = new Uint8Array(
			PNG_SIGNATURE.length + ihdrChunk.length + idatChunk.length + iendChunk.length,
		)
		output.set(PNG_SIGNATURE, 0)
		output.set(ihdrChunk, PNG_SIGNATURE.length)
		output.set(idatChunk, PNG_SIGNATURE.length + ihdrChunk.length)
		output.set(iendChunk, PNG_SIGNATURE.length + ihdrChunk.length + idatChunk.length)
		return output
	}
}
