import type {
	ImageLimits,
	PNGChunk,
	PNGDecoderInterface,
	PNGDecoderOptions,
	PNGFile,
	PNGHeader,
	Raster,
	RGBColor,
} from './types.js'
import {
	defaultOption,
	isBoolean,
	isSafeInteger,
	isUint8Array,
	optionalGroupOption,
	optionalOption,
	optionFaultToError,
	pickDefined,
	resolveOptionFields,
} from '@orkestrel/contract'
import { ImageError, isImageError } from './errors.js'
import {
	computePNGScanlineBytes,
	readPNGFile,
	readPNGHeader,
	readPNGRaster,
	scanPNGChunks,
} from './helpers.js'
import { InflateDecoder } from './InflateDecoder.js'
import { isRGBColor } from './validators.js'

/**
 * Decodes PNG byte streams into 8-bit RGB24 {@link Raster} images in pure TypeScript.
 *
 * @example
 * ```ts
 * const decoder = new PNGDecoder(pngBytes, { limits: { side: 4096 } })
 * const raster = decoder.decode()
 * ```
 */
export class PNGDecoder implements PNGDecoderInterface {
	readonly #bytes: Uint8Array
	readonly #checksum: boolean
	readonly #strict: boolean
	readonly #background: RGBColor | undefined
	readonly #limits: ImageLimits | undefined
	#file: PNGFile | undefined

	/**
	 * Creates one PNG decoder bound to a PNG byte sequence.
	 *
	 * @param bytes - PNG file bytes
	 * @param options - Optional checksum verification, strict framing, background compositing, and allocation limits
	 */
	constructor(bytes: Uint8Array, options?: PNGDecoderOptions) {
		if (!isUint8Array(bytes)) {
			throw new ImageError('PNGDecoder requires a Uint8Array input.', { code: 'ARGUMENT' })
		}
		const resolved = resolveOptionFields(
			options ?? {},
			{
				checksum: defaultOption(isBoolean, true),
				strict: defaultOption(isBoolean, true),
				background: optionalOption(isRGBColor),
				limits: optionalGroupOption({
					side: optionalOption(
						(value: unknown): value is number => isSafeInteger(value) && value > 0,
					),
					pixels: optionalOption(
						(value: unknown): value is number => isSafeInteger(value) && value > 0,
					),
					bytes: optionalOption(
						(value: unknown): value is number => isSafeInteger(value) && value > 0,
					),
				}),
			},
			{
				door: 'PNGDecoder',
				refuse: (fault) =>
					new ImageError(optionFaultToError(fault, 'PNGDecoder').message, {
						code: 'ARGUMENT',
						context: { path: fault.path, reason: fault.reason },
					}),
			},
		)
		this.#bytes = bytes
		this.#checksum = resolved.checksum
		this.#strict = resolved.strict
		this.#background = resolved.background
		this.#limits = resolved.limits
	}

	/**
	 * Reads the PNG `IHDR` header without decompressing scanlines.
	 *
	 * @returns Parsed {@link PNGHeader}
	 */
	header(): PNGHeader {
		if (this.#file !== undefined) return this.#file.header
		return readPNGHeader(this.#bytes, this.#limits)
	}

	/**
	 * Scans all PNG chunks and verifies chunk framing, CRC-32 checksums, and `IEND` termination.
	 *
	 * @returns Verified {@link PNGChunk} list
	 */
	chunks(): readonly PNGChunk[] {
		return scanPNGChunks(this.#bytes)
	}

	/**
	 * Decodes the PNG byte stream into an 8-bit RGB24 {@link Raster}.
	 *
	 * @returns Decoded RGB24 raster
	 */
	decode(): Raster<ArrayBuffer> {
		const file = this.#readCachedFile()
		const { width, height } = file.header
		const need = computePNGScanlineBytes(file.header)
		if (this.#limits?.bytes !== undefined && need > this.#limits.bytes) {
			throw new ImageError(
				`PNG inflated scanlines (${need} bytes) exceed limits.bytes (${this.#limits.bytes}).`,
				{ code: 'LIMIT', context: { needed: need, limit: this.#limits.bytes } },
			)
		}
		const inflated = this.#inflateScanlines(file, need, width, height)
		return readPNGRaster(
			inflated,
			file,
			pickDefined({ strict: this.#strict, background: this.#background }),
		)
	}

	#readCachedFile(): PNGFile {
		if (this.#file !== undefined) return this.#file
		const parsed = readPNGFile(
			this.#bytes,
			pickDefined({
				checksum: this.#checksum,
				strict: this.#strict,
				limits: this.#limits,
			}),
		)
		this.#file = parsed
		return parsed
	}

	#inflateScanlines(
		file: PNGFile,
		need: number,
		width: number,
		height: number,
	): Uint8Array<ArrayBuffer> {
		if (!this.#strict) {
			const inflater = new InflateDecoder(file.stream, { checksum: this.#checksum })
			return file.wrapped ? inflater.prefix(need) : inflater.rawPrefix(need)
		}
		const inflater = new InflateDecoder(file.stream, { checksum: this.#checksum, limit: need })
		try {
			return inflater.decompress()
		} catch (cause) {
			if (isImageError(cause) && cause.code === 'LIMIT') {
				throw new ImageError(
					`PNG image data inflated past expected ${need} bytes for ${width}x${height}.`,
					{ code: 'FORMAT', context: { needed: need }, cause },
				)
			}
			throw cause
		}
	}
}
