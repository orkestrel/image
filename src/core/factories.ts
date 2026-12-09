import type {
	DeflateEncoderInterface,
	InflateDecoderInterface,
	InflateDecoderOptions,
	JPEGDecoderInterface,
	JPEGDecoderOptions,
	PNGDecoderInterface,
	PNGDecoderOptions,
	PNGEncoderInterface,
	Raster,
	RasterDecoderInterface,
	RasterDecoderOptions,
} from './types.js'
import { DeflateEncoder } from './DeflateEncoder.js'
import { InflateDecoder } from './InflateDecoder.js'
import { JPEGDecoder } from './JPEGDecoder.js'
import { PNGDecoder } from './PNGDecoder.js'
import { PNGEncoder } from './PNGEncoder.js'
import { RasterDecoder } from './RasterDecoder.js'

/**
 * Creates a pure-TypeScript {@link InflateDecoder} bound to compressed zlib or raw deflate bytes.
 *
 * @param bytes - Compressed zlib or raw deflate bytes
 * @param options - Optional output byte limit and Adler-32 checksum toggle
 * @returns An {@link InflateDecoderInterface} instance
 *
 * @example
 * ```ts
 * const decoder = createInflateDecoder(bytes, { limit: 1_048_576 })
 * ```
 */
export function createInflateDecoder(
	bytes: Uint8Array,
	options?: InflateDecoderOptions,
): InflateDecoderInterface {
	return new InflateDecoder(bytes, options)
}

/**
 * Creates a pure-TypeScript {@link DeflateEncoder} bound to uncompressed bytes.
 *
 * @param bytes - Uncompressed input bytes
 * @returns A {@link DeflateEncoderInterface} instance
 *
 * @example
 * ```ts
 * const encoder = createDeflateEncoder(bytes)
 * ```
 */
export function createDeflateEncoder(bytes: Uint8Array): DeflateEncoderInterface {
	return new DeflateEncoder(bytes)
}

/**
 * Creates a pure-TypeScript {@link PNGDecoder} bound to a PNG byte sequence.
 *
 * @param bytes - PNG file bytes
 * @param options - Optional checksum verification, strict framing, and allocation limits
 * @returns A {@link PNGDecoderInterface} instance
 *
 * @example
 * ```ts
 * const decoder = createPNGDecoder(pngBytes)
 * ```
 */
export function createPNGDecoder(
	bytes: Uint8Array,
	options?: PNGDecoderOptions,
): PNGDecoderInterface {
	return new PNGDecoder(bytes, options)
}

/**
 * Creates a pure-TypeScript {@link PNGEncoder} bound to an 8-bit RGB24 {@link Raster}.
 *
 * @param raster - Source RGB24 raster
 * @returns A {@link PNGEncoderInterface} instance
 *
 * @example
 * ```ts
 * const encoder = createPNGEncoder(raster)
 * ```
 */
export function createPNGEncoder(raster: Raster): PNGEncoderInterface {
	return new PNGEncoder(raster)
}

/**
 * Creates a pure-TypeScript {@link JPEGDecoder} bound to a JPEG byte sequence.
 *
 * @param bytes - JPEG stream bytes
 * @param options - Optional EOI requirement, four-channel fallback, and allocation limits
 * @returns A {@link JPEGDecoderInterface} instance
 *
 * @example
 * ```ts
 * const decoder = createJPEGDecoder(jpegBytes)
 * ```
 */
export function createJPEGDecoder(
	bytes: Uint8Array,
	options?: JPEGDecoderOptions,
): JPEGDecoderInterface {
	return new JPEGDecoder(bytes, options)
}

/**
 * Creates a multi-format {@link RasterDecoder} bound to an encoded image byte sequence.
 *
 * @param bytes - Encoded image bytes
 * @param options - Optional grouped PNG options, grouped JPEG options, and top-level allocation limits
 * @returns A {@link RasterDecoderInterface} instance
 *
 * @example
 * ```ts
 * const decoder = createRasterDecoder(imageBytes)
 * ```
 */
export function createRasterDecoder(
	bytes: Uint8Array,
	options?: RasterDecoderOptions,
): RasterDecoderInterface {
	return new RasterDecoder(bytes, options)
}
