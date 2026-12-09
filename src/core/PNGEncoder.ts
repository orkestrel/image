import type { PNGEncoderInterface, Raster } from './types.js'
import { PNG_DIMENSION_LIMIT, PNG_FILTERS, PNG_SAMPLE_LIMIT, PNG_SIGNATURE } from './constants.js'
import { DeflateEncoder } from './DeflateEncoder.js'
import { ImageError } from './errors.js'
import { buildPNGChunk, computeAdler32, encodePNGRow } from './helpers.js'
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
		const ihdrChunk = buildPNGChunk('IHDR', ihdr)
		const idatChunk = buildPNGChunk('IDAT', idatBody)
		const iendChunk = buildPNGChunk('IEND', new Uint8Array(0))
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
