import type { PNGEncoderInterface, Raster } from './types.js'
import { PNG_DIMENSION_LIMIT, PNG_SAMPLE_LIMIT } from './constants.js'
import { DeflateEncoder } from './DeflateEncoder.js'
import { ImageError } from './errors.js'
import { buildPNGImage, computeAdler32, encodePNGScanlines } from './helpers.js'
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
		const scanlines = encodePNGScanlines(this.#raster)
		const compressed = new DeflateEncoder(scanlines).compress()
		return buildPNGImage(this.#raster.width, this.#raster.height, compressed)
	}

	/**
	 * Encodes the raster into an uncompressed stored-block PNG byte stream.
	 *
	 * @returns Uncompressed PNG file bytes
	 */
	stored(): Uint8Array<ArrayBuffer> {
		this.#checkLimits()
		const scanlines = encodePNGScanlines(this.#raster, 0)
		const rawStored = new DeflateEncoder(scanlines).stored(true)
		const zlibBody = new Uint8Array(2 + rawStored.length + 4)
		zlibBody[0] = 0x78
		zlibBody[1] = 0x01
		zlibBody.set(rawStored, 2)
		new DataView(zlibBody.buffer).setUint32(2 + rawStored.length, computeAdler32(scanlines), false)
		return buildPNGImage(this.#raster.width, this.#raster.height, zlibBody)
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
