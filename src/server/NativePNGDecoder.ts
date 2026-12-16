import type { ImageLimits, PNGChunk, PNGFile, PNGHeader, Raster, RGBColor } from '@src/core'
import type { NativePNGDecoderInterface, NativePNGDecoderOptions } from './types.js'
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
import {
	computePNGScanlineBytes,
	ImageError,
	InflateDecoder,
	isImageError,
	isRGBColor,
	readPNGFile,
	readPNGHeader,
	readPNGRaster,
} from '@src/core'
import {
	computeNativeCRC32,
	inflateNative,
	inflateNativeRaw,
	scanNativePNGChunks,
} from './helpers.js'

/**
 * Decodes PNG byte streams into 8-bit RGB24 {@link Raster} images using native `node:zlib` routines.
 *
 * @example
 * ```ts
 * const decoder = new NativePNGDecoder(pngBytes, { limits: { side: 16_384 } })
 * const raster = decoder.decode()
 * ```
 */
export class NativePNGDecoder implements NativePNGDecoderInterface {
	readonly #bytes: Uint8Array
	readonly #checksum: boolean
	readonly #strict: boolean
	readonly #background: RGBColor | undefined
	readonly #limits: ImageLimits | undefined
	#chunks: readonly PNGChunk[] | undefined
	#file: PNGFile | undefined

	/**
	 * Creates one native PNG decoder bound to a PNG byte sequence.
	 *
	 * @param bytes - PNG file bytes
	 * @param options - Optional checksum verification, strict framing, background compositing, and allocation limits
	 */
	constructor(bytes: Uint8Array, options?: NativePNGDecoderOptions) {
		if (!isUint8Array(bytes)) {
			throw new ImageError('NativePNGDecoder requires a Uint8Array input.', { code: 'ARGUMENT' })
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
				door: 'NativePNGDecoder',
				refuse: (fault) =>
					new ImageError(optionFaultToError(fault, 'NativePNGDecoder').message, {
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
	 * Scans all PNG chunks and verifies chunk framing, native CRC-32 checksums, and `IEND` termination.
	 *
	 * @returns Verified {@link PNGChunk} list
	 */
	chunks(): readonly PNGChunk[] {
		if (this.#chunks !== undefined) return this.#chunks
		const scanned = scanNativePNGChunks(this.#bytes)
		this.#chunks = scanned
		return scanned
	}

	/**
	 * Decodes the PNG byte stream into an 8-bit RGB24 {@link Raster} using `node:zlib`.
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
			computeNativeCRC32,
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
		if (this.#checksum) {
			try {
				return inflateNative(file.stream, { limit: need })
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
		// Strict mode without checksum verification: validate 2-byte RFC 1950 header then route to native raw inflate.
		const method = file.stream[0] ?? 0
		const flags = file.stream[1] ?? 0
		if (
			file.stream.length <= 2 ||
			(method * 256 + flags) % 31 !== 0 ||
			(flags & 32) !== 0 ||
			(method & 15) !== 8 ||
			method >>> 4 > 7
		) {
			throw new ImageError(
				`Invalid RFC 1950 zlib header bytes (0x${method.toString(16)}, 0x${flags.toString(16)}).`,
				{ code: 'FORMAT', context: { method, flags, length: file.stream.length } },
			)
		}
		try {
			return inflateNativeRaw(file.stream.subarray(2), { limit: need })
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
