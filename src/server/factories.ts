import type { Raster } from '@src/core'
import type {
	NativePNGDecoderInterface,
	NativePNGDecoderOptions,
	NativePNGEncoderInterface,
	NativePNGEncoderOptions,
	NativeRasterDecoderInterface,
	NativeRasterDecoderOptions,
} from './types.js'
import { NativePNGDecoder } from './NativePNGDecoder.js'
import { NativePNGEncoder } from './NativePNGEncoder.js'
import { NativeRasterDecoder } from './NativeRasterDecoder.js'

/**
 * Creates a Node-native {@link NativePNGDecoder} bound to a PNG byte sequence.
 *
 * @param bytes - PNG file bytes
 * @param options - Optional checksum verification, strict framing, and allocation limits
 * @returns A {@link NativePNGDecoderInterface} instance
 *
 * @example
 * ```ts
 * const decoder = createNativePNGDecoder(pngBytes)
 * ```
 */
export function createNativePNGDecoder(
	bytes: Uint8Array,
	options?: NativePNGDecoderOptions,
): NativePNGDecoderInterface {
	return new NativePNGDecoder(bytes, options)
}

/**
 * Creates a Node-native {@link NativePNGEncoder} bound to an 8-bit RGB24 {@link Raster}.
 *
 * @param raster - Source RGB24 raster
 * @param options - Optional zlib compression level and fixed scanline filter code
 * @returns A {@link NativePNGEncoderInterface} instance
 *
 * @example
 * ```ts
 * const encoder = createNativePNGEncoder(raster, { level: 6 })
 * ```
 */
export function createNativePNGEncoder(
	raster: Raster,
	options?: NativePNGEncoderOptions,
): NativePNGEncoderInterface {
	return new NativePNGEncoder(raster, options)
}

/**
 * Creates a Node-native multi-format {@link NativeRasterDecoder} bound to an encoded image byte sequence.
 *
 * @param bytes - Encoded image bytes
 * @param options - Optional grouped PNG options, grouped JPEG options, and top-level allocation limits
 * @returns A {@link NativeRasterDecoderInterface} instance
 *
 * @example
 * ```ts
 * const decoder = createNativeRasterDecoder(imageBytes)
 * ```
 */
export function createNativeRasterDecoder(
	bytes: Uint8Array,
	options?: NativeRasterDecoderOptions,
): NativeRasterDecoderInterface {
	return new NativeRasterDecoder(bytes, options)
}
