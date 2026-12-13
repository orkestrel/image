import type { PNGEncoderInterface, Raster } from './types.js'
import { PNG_DIMENSION_LIMIT, PNG_SAMPLE_LIMIT, PNG_SIGNATURE } from './constants.js'
import { DeflateEncoder } from './DeflateEncoder.js'
import { ImageError } from './errors.js'
import { computeAdler32, computeCRC32 } from './helpers.js'
import { isRaster } from './validators.js'

/**
 * Encodes 8-bit RGB24 {@link Raster} images into PNG byte streams in pure TypeScript.
 *
 * @example
 * ```ts
 * const encoder = new PNGEncoder(raster)
 * const png = encoder.encode()
 * ```
 */
export class PNGEncoder implements PNGEncoderInterface {
	readonly #raster: Raster

	/**
	 * Creates one PNG encoder bound to an RGB24 raster.
	 *
	 * @param raster - Source RGB24 raster
	 */
	constructor(raster: Raster) {
		if (!isRaster(raster)) {
			throw new ImageError('PNGEncoder requires a valid RGB24 Raster.', { code: 'ARGUMENT' })
		}
		this.#raster = raster
	}

	/**
	 * Encodes the raster into a compressed PNG byte stream using adaptive scanline filters.
	 *
	 * @returns Compressed PNG file bytes
	 */
	encode(): Uint8Array<ArrayBuffer> {
		this.#checkLimits()
		const scanlines = this.#encodeAdaptiveScanlines()
		const compressed = new DeflateEncoder(scanlines).compress()
		return this.#framePNG(compressed)
	}

	/**
	 * Encodes the raster into an uncompressed stored-block PNG byte stream.
	 *
	 * @returns Uncompressed PNG file bytes
	 */
	stored(): Uint8Array<ArrayBuffer> {
		this.#checkLimits()
		const scanlines = this.#encodeUnfilteredScanlines()
		const rawStored = new DeflateEncoder(scanlines).stored(true)
		const zlibBody = new Uint8Array(2 + rawStored.length + 4)
		zlibBody[0] = 0x78
		zlibBody[1] = 0x01
		zlibBody.set(rawStored, 2)
		new DataView(zlibBody.buffer).setUint32(2 + rawStored.length, computeAdler32(scanlines), false)
		return this.#framePNG(zlibBody)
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

	#encodeUnfilteredScanlines(): Uint8Array<ArrayBuffer> {
		const { width, height, samples } = this.#raster
		const stride = width * 3
		const output = new Uint8Array(height * (stride + 1))
		for (let row = 0; row < height; row += 1) {
			const dst = row * (stride + 1)
			output[dst] = 0
			output.set(samples.subarray(row * stride, (row + 1) * stride), dst + 1)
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

		// IHDR chunk at offset 8 (length 13)
		view.setUint32(8, 13, false)
		output[12] = 73
		output[13] = 72
		output[14] = 68
		output[15] = 82
		view.setUint32(16, width, false)
		view.setUint32(20, height, false)
		output[24] = 8
		output[25] = 2
		view.setUint32(29, computeCRC32(output.subarray(12, 29)), false)

		// IDAT chunk at offset 33
		const idatOffset = 33
		view.setUint32(idatOffset, idatLen, false)
		output[idatOffset + 4] = 73
		output[idatOffset + 5] = 68
		output[idatOffset + 6] = 65
		output[idatOffset + 7] = 84
		output.set(idatBody, idatOffset + 8)
		view.setUint32(
			idatOffset + 8 + idatLen,
			computeCRC32(output.subarray(idatOffset + 4, idatOffset + 8 + idatLen)),
			false,
		)

		// IEND chunk at end (constant 12-byte sequence with CRC 0xae426082)
		const iendOffset = idatOffset + 12 + idatLen
		output[iendOffset + 4] = 73
		output[iendOffset + 5] = 69
		output[iendOffset + 6] = 78
		output[iendOffset + 7] = 68
		view.setUint32(iendOffset + 8, 0xae42_6082, false)
		return output
	}
}
