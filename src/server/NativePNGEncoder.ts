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
	encodePNGRow,
	ImageError,
	isPNGFilter,
	isRaster,
	PNG_DIMENSION_LIMIT,
	PNG_SAMPLE_LIMIT,
	PNG_SIGNATURE,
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
		const scanlines =
			this.#filter !== undefined
				? this.#encodeFixedScanlines(this.#filter)
				: this.#encodeAdaptiveScanlines()
		const strategy = this.#filter === 0 ? constants.Z_DEFAULT_STRATEGY : constants.Z_FILTERED
		const compressed = this.#deflateScanlines(scanlines, this.#level, strategy)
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
		const compressed = this.#deflateScanlines(scanlines, 0, constants.Z_DEFAULT_STRATEGY)
		return this.#framePNG(compressed)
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
		const scratch = [
			new Uint8Array(0),
			new Uint8Array(stride),
			new Uint8Array(stride),
			new Uint8Array(stride),
			new Uint8Array(stride),
		] as const
		const headEnd = Math.min(3, stride)
		for (let row = 0; row < height; row += 1) {
			const rowStart = row * stride
			const prevStart = (row - 1) * stride
			const hasPrev = row > 0
			let bestFilter = 0
			let bestSad = 0x7fff_ffff
			for (let filter = 0; filter < 5; filter += 1) {
				if (filter === 0) {
					let sad = 0
					for (let index = 0; index < stride; index += 1) {
						const byte = samples[rowStart + index] ?? 0
						sad += byte < 128 ? byte : 256 - byte
						if (sad >= bestSad) break
					}
					if (sad < bestSad) {
						bestSad = sad
						bestFilter = 0
					}
				} else if (filter === 1) {
					const buf = scratch[1]
					let headSad = 0
					for (let index = 0; index < headEnd; index += 1) {
						const diff = samples[rowStart + index] ?? 0
						buf[index] = diff
						headSad += diff < 128 ? diff : 256 - diff
					}
					if (headSad < bestSad) {
						let sad = headSad
						for (let index = 3; index < stride; index += 1) {
							const diff =
								((samples[rowStart + index] ?? 0) - (samples[rowStart + index - 3] ?? 0)) & 255
							buf[index] = diff
							sad += diff < 128 ? diff : 256 - diff
							if (sad >= bestSad) break
						}
						if (sad < bestSad) {
							bestSad = sad
							bestFilter = 1
						}
					}
				} else if (filter === 2) {
					if (!hasPrev) continue
					const buf = scratch[2]
					let sad = 0
					for (let index = 0; index < stride; index += 1) {
						const diff =
							((samples[rowStart + index] ?? 0) - (samples[prevStart + index] ?? 0)) & 255
						buf[index] = diff
						sad += diff < 128 ? diff : 256 - diff
						if (sad >= bestSad) break
					}
					if (sad < bestSad) {
						bestSad = sad
						bestFilter = 2
					}
				} else if (filter === 3) {
					const buf = scratch[3]
					if (!hasPrev) {
						let headSad = 0
						for (let index = 0; index < headEnd; index += 1) {
							const diff = samples[rowStart + index] ?? 0
							buf[index] = diff
							headSad += diff < 128 ? diff : 256 - diff
						}
						if (headSad < bestSad) {
							let sad = headSad
							for (let index = 3; index < stride; index += 1) {
								const diff =
									((samples[rowStart + index] ?? 0) - ((samples[rowStart + index - 3] ?? 0) >> 1)) &
									255
								buf[index] = diff
								sad += diff < 128 ? diff : 256 - diff
								if (sad >= bestSad) break
							}
							if (sad < bestSad) {
								bestSad = sad
								bestFilter = 3
							}
						}
					} else {
						let headSad = 0
						for (let index = 0; index < headEnd; index += 1) {
							const diff =
								((samples[rowStart + index] ?? 0) - ((samples[prevStart + index] ?? 0) >> 1)) & 255
							buf[index] = diff
							headSad += diff < 128 ? diff : 256 - diff
						}
						if (headSad < bestSad) {
							let sad = headSad
							for (let index = 3; index < stride; index += 1) {
								const left = samples[rowStart + index - 3] ?? 0
								const up = samples[prevStart + index] ?? 0
								const diff = ((samples[rowStart + index] ?? 0) - ((left + up) >> 1)) & 255
								buf[index] = diff
								sad += diff < 128 ? diff : 256 - diff
								if (sad >= bestSad) break
							}
							if (sad < bestSad) {
								bestSad = sad
								bestFilter = 3
							}
						}
					}
				} else {
					if (!hasPrev) continue
					const buf = scratch[4]
					let headSad = 0
					for (let index = 0; index < headEnd; index += 1) {
						const diff =
							((samples[rowStart + index] ?? 0) - (samples[prevStart + index] ?? 0)) & 255
						buf[index] = diff
						headSad += diff < 128 ? diff : 256 - diff
					}
					if (headSad < bestSad) {
						let sad = headSad
						for (let index = 3; index < stride; index += 1) {
							const left = samples[rowStart + index - 3] ?? 0
							const up = samples[prevStart + index] ?? 0
							const corner = samples[prevStart + index - 3] ?? 0
							const estimate = left + up - corner
							const toLeft = estimate >= left ? estimate - left : left - estimate
							const toUp = estimate >= up ? estimate - up : up - estimate
							const toCorner = estimate >= corner ? estimate - corner : corner - estimate
							const predicted =
								toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner
							const diff = ((samples[rowStart + index] ?? 0) - predicted) & 255
							buf[index] = diff
							sad += diff < 128 ? diff : 256 - diff
							if (sad >= bestSad) break
						}
						if (sad < bestSad) {
							bestSad = sad
							bestFilter = 4
						}
					}
				}
			}
			const dst = row * (stride + 1)
			output[dst] = bestFilter
			if (bestFilter === 0) {
				output.set(samples.subarray(rowStart, rowStart + stride), dst + 1)
			} else {
				const chosen = scratch[bestFilter]
				if (chosen !== undefined) output.set(chosen, dst + 1)
			}
		}
		return output
	}

	#framePNG(idatBody: Uint8Array): Uint8Array<ArrayBuffer> {
		const { width, height } = this.#raster
		const idatLen = idatBody.length
		const total = 8 + 25 + 12 + idatLen + 12
		const output = new Uint8Array(total)
		const view = new DataView(output.buffer)
		output.set(PNG_SIGNATURE, 0)

		view.setUint32(8, 13, false)
		output[12] = 73
		output[13] = 72
		output[14] = 68
		output[15] = 82
		view.setUint32(16, width, false)
		view.setUint32(20, height, false)
		output[24] = 8
		output[25] = 2
		view.setUint32(29, computeNativeCRC32(output.subarray(12, 29)), false)

		const idatOffset = 33
		view.setUint32(idatOffset, idatLen, false)
		output[idatOffset + 4] = 73
		output[idatOffset + 5] = 68
		output[idatOffset + 6] = 65
		output[idatOffset + 7] = 84
		output.set(idatBody, idatOffset + 8)
		view.setUint32(
			idatOffset + 8 + idatLen,
			computeNativeCRC32(output.subarray(idatOffset + 4, idatOffset + 8 + idatLen)),
			false,
		)

		const iendOffset = idatOffset + 12 + idatLen
		output[iendOffset + 4] = 73
		output[iendOffset + 5] = 69
		output[iendOffset + 6] = 78
		output[iendOffset + 7] = 68
		view.setUint32(iendOffset + 8, 0xae42_6082, false)
		return output
	}
}
