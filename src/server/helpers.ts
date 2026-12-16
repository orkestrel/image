import type { PNGChunk } from '@src/core'
import type { ImageFileReadOptions, NativeDeflateOptions, NativeInflateOptions } from './types.js'
import { closeSync, fstatSync, openSync, readSync, writeFileSync } from 'node:fs'
import { crc32, deflateRawSync, deflateSync, inflateRawSync, inflateSync } from 'node:zlib'
import { isCodedError, isSafeInteger, isString, isUint8Array } from '@orkestrel/contract'
import { buildPNGChunk, ImageError, isImageError, scanPNGChunks } from '@src/core'
import {
	isImageFileReadOptions,
	isNativeDeflateOptions,
	isNativeInflateOptions,
} from './validators.js'

/**
 * Computes the unsigned 32-bit IEEE 802.3 CRC-32 checksum through `node:zlib` `crc32`.
 *
 * @param bytes - Input byte sequence
 * @param seed - Optional prior CRC-32 accumulator for incremental updates. Default: `0`
 * @returns Unsigned 32-bit CRC-32 checksum
 *
 * @example
 * ```ts
 * computeNativeCRC32(Uint8Array.of(73, 69, 78, 68)) // 2923585666
 * ```
 */
export function computeNativeCRC32(bytes: Uint8Array, seed = 0): number {
	if (!isUint8Array(bytes)) {
		throw new ImageError('computeNativeCRC32 requires a Uint8Array input.', { code: 'ARGUMENT' })
	}
	return crc32(bytes, seed >>> 0) >>> 0
}

/**
 * Inflates an RFC 1950 zlib byte stream synchronously through `node:zlib` `inflateSync`.
 *
 * @param bytes - Compressed zlib bytes
 * @param options - Optional output byte limit mapped to `maxOutputLength`
 * @returns Decompressed bytes
 *
 * @example
 * ```ts
 * const output = inflateNative(compressedBytes, { limit: 1_048_576 })
 * ```
 */
export function inflateNative(
	bytes: Uint8Array,
	options?: NativeInflateOptions,
): Uint8Array<ArrayBuffer> {
	if (!isUint8Array(bytes)) {
		throw new ImageError('inflateNative requires a Uint8Array input.', { code: 'ARGUMENT' })
	}
	if (options !== undefined && !isNativeInflateOptions(options)) {
		throw new ImageError('inflateNative options must satisfy NativeInflateOptions.', {
			code: 'ARGUMENT',
		})
	}
	try {
		const buffer = inflateSync(
			bytes,
			options?.limit !== undefined ? { maxOutputLength: options.limit } : undefined,
		)
		if (
			buffer.byteOffset === 0 &&
			buffer.byteLength === buffer.buffer.byteLength &&
			buffer.buffer instanceof ArrayBuffer
		) {
			return new Uint8Array(buffer.buffer)
		}
		const output = new Uint8Array(buffer.length)
		output.set(buffer)
		return output
	} catch (cause) {
		if (isCodedError(cause) && cause.code === 'ERR_BUFFER_TOO_LARGE') {
			throw new ImageError(
				`Native zlib inflate exceeded maxOutputLength (${String(options?.limit)} bytes).`,
				{ code: 'LIMIT', context: { limit: options?.limit }, cause },
			)
		}
		throw new ImageError('Native zlib inflate failed on malformed compressed bytes.', {
			code: 'FORMAT',
			cause,
		})
	}
}

/**
 * Inflates an RFC 1951 raw deflate byte stream synchronously through `node:zlib` `inflateRawSync`.
 *
 * @param bytes - Compressed raw deflate bytes
 * @param options - Optional output byte limit mapped to `maxOutputLength`
 * @returns Decompressed bytes
 *
 * @example
 * ```ts
 * const output = inflateNativeRaw(rawBytes, { limit: 1_048_576 })
 * ```
 */
export function inflateNativeRaw(
	bytes: Uint8Array,
	options?: NativeInflateOptions,
): Uint8Array<ArrayBuffer> {
	if (!isUint8Array(bytes)) {
		throw new ImageError('inflateNativeRaw requires a Uint8Array input.', { code: 'ARGUMENT' })
	}
	if (options !== undefined && !isNativeInflateOptions(options)) {
		throw new ImageError('inflateNativeRaw options must satisfy NativeInflateOptions.', {
			code: 'ARGUMENT',
		})
	}
	try {
		const buffer = inflateRawSync(
			bytes,
			options?.limit !== undefined ? { maxOutputLength: options.limit } : undefined,
		)
		if (
			buffer.byteOffset === 0 &&
			buffer.byteLength === buffer.buffer.byteLength &&
			buffer.buffer instanceof ArrayBuffer
		) {
			return new Uint8Array(buffer.buffer)
		}
		const output = new Uint8Array(buffer.length)
		output.set(buffer)
		return output
	} catch (cause) {
		if (isCodedError(cause) && cause.code === 'ERR_BUFFER_TOO_LARGE') {
			throw new ImageError(
				`Native raw inflate exceeded maxOutputLength (${String(options?.limit)} bytes).`,
				{ code: 'LIMIT', context: { limit: options?.limit }, cause },
			)
		}
		throw new ImageError('Native raw inflate failed on malformed compressed bytes.', {
			code: 'FORMAT',
			cause,
		})
	}
}

/**
 * Compresses a byte sequence into an RFC 1950 zlib stream synchronously through `node:zlib` `deflateSync`.
 *
 * @param bytes - Uncompressed input bytes
 * @param options - Optional compression level (`1` through `9`)
 * @returns Compressed zlib bytes
 *
 * @example
 * ```ts
 * const compressed = deflateNative(rawBytes, { level: 6 })
 * ```
 */
export function deflateNative(
	bytes: Uint8Array,
	options?: NativeDeflateOptions,
): Uint8Array<ArrayBuffer> {
	if (!isUint8Array(bytes)) {
		throw new ImageError('deflateNative requires a Uint8Array input.', { code: 'ARGUMENT' })
	}
	if (options !== undefined && !isNativeDeflateOptions(options)) {
		throw new ImageError('deflateNative options must satisfy NativeDeflateOptions.', {
			code: 'ARGUMENT',
		})
	}
	try {
		const buffer = deflateSync(
			bytes,
			options?.level !== undefined ? { level: options.level } : undefined,
		)
		if (
			buffer.byteOffset === 0 &&
			buffer.byteLength === buffer.buffer.byteLength &&
			buffer.buffer instanceof ArrayBuffer
		) {
			return new Uint8Array(buffer.buffer)
		}
		const output = new Uint8Array(buffer.length)
		output.set(buffer)
		return output
	} catch (cause) {
		throw new ImageError('Native zlib deflate failed.', {
			code: 'WRITE',
			cause,
		})
	}
}

/**
 * Compresses a byte sequence into an RFC 1951 raw deflate stream synchronously through `node:zlib` `deflateRawSync`.
 *
 * @param bytes - Uncompressed input bytes
 * @param options - Optional compression level (`1` through `9`)
 * @returns Compressed raw deflate bytes
 *
 * @example
 * ```ts
 * const compressed = deflateNativeRaw(rawBytes, { level: 6 })
 * ```
 */
export function deflateNativeRaw(
	bytes: Uint8Array,
	options?: NativeDeflateOptions,
): Uint8Array<ArrayBuffer> {
	if (!isUint8Array(bytes)) {
		throw new ImageError('deflateNativeRaw requires a Uint8Array input.', { code: 'ARGUMENT' })
	}
	if (options !== undefined && !isNativeDeflateOptions(options)) {
		throw new ImageError('deflateNativeRaw options must satisfy NativeDeflateOptions.', {
			code: 'ARGUMENT',
		})
	}
	try {
		const buffer = deflateRawSync(
			bytes,
			options?.level !== undefined ? { level: options.level } : undefined,
		)
		if (
			buffer.byteOffset === 0 &&
			buffer.byteLength === buffer.buffer.byteLength &&
			buffer.buffer instanceof ArrayBuffer
		) {
			return new Uint8Array(buffer.buffer)
		}
		const output = new Uint8Array(buffer.length)
		output.set(buffer)
		return output
	} catch (cause) {
		throw new ImageError('Native raw deflate failed.', {
			code: 'WRITE',
			cause,
		})
	}
}

/**
 * Assembles one length-prefixed PNG chunk using native `node:zlib` CRC-32 calculation.
 *
 * @param tag - Four-character ASCII chunk identifier
 * @param body - Chunk body bytes
 * @returns Complete framed PNG chunk bytes
 *
 * @example
 * ```ts
 * buildNativePNGChunk('IEND', new Uint8Array(0)).length // 12
 * ```
 */
export function buildNativePNGChunk(tag: string, body: Uint8Array): Uint8Array<ArrayBuffer> {
	return buildPNGChunk(tag, body, computeNativeCRC32)
}

/**
 * Walks every chunk of a PNG byte sequence, verifying framing, `IEND` termination, and native CRC-32 checksums.
 *
 * @param bytes - PNG file bytes
 * @returns Ordered list of verified {@link PNGChunk} records
 *
 * @example
 * ```ts
 * const chunks = scanNativePNGChunks(pngBytes)
 * ```
 */
export function scanNativePNGChunks(bytes: Uint8Array): readonly PNGChunk[] {
	return scanPNGChunks(bytes, computeNativeCRC32)
}

/**
 * Reads up to `size` bytes from an open file descriptor into `output` across short reads until filled or EOF.
 *
 * @param descriptor - Open Node file descriptor
 * @param output - Destination byte buffer
 * @param size - Total expected byte count
 * @param chunkLimit - Optional per-call read cap for bounded incremental reads
 * @returns Total bytes read before filling `size` or hitting EOF
 *
 * @example
 * ```ts
 * const bytesRead = readDescriptorFull(descriptor, output, output.length)
 * ```
 */
export function readDescriptorFull(
	descriptor: number,
	output: Uint8Array,
	size: number,
	chunkLimit?: number,
): number {
	if (
		!isSafeInteger(descriptor) ||
		descriptor < 0 ||
		!isUint8Array(output) ||
		!isSafeInteger(size) ||
		size < 0 ||
		size > output.length ||
		(chunkLimit !== undefined && (!isSafeInteger(chunkLimit) || chunkLimit <= 0))
	) {
		throw new ImageError('readDescriptorFull requires valid descriptor, output buffer, and size.', {
			code: 'ARGUMENT',
			context: { descriptor, size, length: output.length },
		})
	}
	const stepCap = chunkLimit ?? size
	let offset = 0
	for (let step = 0; step < size && offset < size; step += 1) {
		const request = Math.min(size - offset, stepCap)
		const read = readSync(descriptor, output, offset, request, offset)
		if (read <= 0) break
		offset += read
	}
	return offset
}

/**
 * Reads an image file from disk using a descriptor-pinned size check before allocating the byte buffer.
 *
 * @param path - Host filesystem path to read
 * @param options - Optional byte cap enforced against the open file descriptor
 * @returns File contents as an owned `Uint8Array<ArrayBuffer>`
 *
 * @example
 * ```ts
 * const bytes = readImageFile('frame.png', { limits: { bytes: 16_777_216 } })
 * ```
 */
export function readImageFile(
	path: string,
	options?: ImageFileReadOptions,
): Uint8Array<ArrayBuffer> {
	if (!isString(path) || path.length === 0) {
		throw new ImageError('readImageFile requires a non-empty file path string.', {
			code: 'ARGUMENT',
		})
	}
	if (options !== undefined && !isImageFileReadOptions(options)) {
		throw new ImageError('readImageFile options must satisfy ImageFileReadOptions.', {
			code: 'ARGUMENT',
		})
	}
	try {
		const descriptor = openSync(path, 'r')
		try {
			const stat = fstatSync(descriptor)
			if (!stat.isFile()) {
				throw new ImageError(`Path "${path}" is not a regular file.`, {
					code: 'READ',
					context: { path },
				})
			}
			const size = stat.size
			if (options?.limits?.bytes !== undefined && size > options.limits.bytes) {
				throw new ImageError(
					`Image file "${path}" (${size} bytes) exceeds limits.bytes (${options.limits.bytes}).`,
					{ code: 'LIMIT', context: { path, size, limit: options.limits.bytes } },
				)
			}
			const output = new Uint8Array(size)
			const bytesRead = size === 0 ? 0 : readDescriptorFull(descriptor, output, size)
			if (bytesRead !== size) {
				throw new ImageError(`Image file "${path}" ended early at ${bytesRead} of ${size} bytes.`, {
					code: 'FORMAT',
					context: { path, size, bytesRead },
				})
			}
			const probe = readSync(descriptor, new Uint8Array(1), 0, 1, size)
			if (probe !== 0) {
				throw new ImageError(`Image file "${path}" grew concurrently during read.`, {
					code: 'READ',
					context: { path, size, bytesRead, extra: probe },
				})
			}
			return output
		} finally {
			closeSync(descriptor)
		}
	} catch (cause) {
		if (isImageError(cause)) throw cause
		throw new ImageError(`Failed to read image file "${path}".`, {
			code: 'READ',
			context: { path },
			cause,
		})
	}
}

/**
 * Writes encoded image bytes to disk synchronously, raising `ImageError('WRITE')` on filesystem failure.
 *
 * @param path - Host filesystem destination path
 * @param bytes - Encoded image bytes to write
 *
 * @example
 * ```ts
 * writeImageFile('output.png', pngBytes)
 * ```
 */
export function writeImageFile(path: string, bytes: Uint8Array): void {
	if (!isString(path) || path.length === 0) {
		throw new ImageError('writeImageFile requires a non-empty file path string.', {
			code: 'ARGUMENT',
		})
	}
	if (!isUint8Array(bytes)) {
		throw new ImageError('writeImageFile requires a Uint8Array byte sequence.', {
			code: 'ARGUMENT',
		})
	}
	try {
		writeFileSync(path, bytes)
	} catch (cause) {
		throw new ImageError(`Failed to write image file "${path}".`, {
			code: 'WRITE',
			context: { path, length: bytes.length },
			cause,
		})
	}
}
