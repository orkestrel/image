import type {
	ImageDimensions,
	ImageFormat,
	ImageLimits,
	ImageMIME,
	ImageRegion,
	JPEGComponent,
	JPEGFrame,
	PNGChunk,
	PNGDecoderOptions,
	PNGFile,
	PNGFilter,
	PNGHeader,
	Raster,
	RasterComposeOptions,
	ResampleKernel,
} from './types.js'
import { encodeHex } from '@orkestrel/codec'
import { isSafeInteger, isUint8Array } from '@orkestrel/contract'
import {
	CRC32_TABLE,
	GIF87A_SIGNATURE,
	GIF89A_SIGNATURE,
	IMAGE_MIMES,
	JPEG_ARITHMETIC,
	JPEG_IDCT,
	JPEG_LOSSLESS,
	JPEG_MARKERS,
	JPEG_SAMPLE_LIMIT,
	JPEG_SIGNATURE,
	PNG_CHANNELS,
	PNG_DEPTH_SCALES,
	PNG_DIMENSION_LIMIT,
	PNG_SAMPLE_LIMIT,
	PNG_SIGNATURE,
	RESAMPLE_LIMIT,
	RESAMPLE_PRECISION,
	WEBP_FORMAT_SIGNATURE,
	WEBP_RIFF_SIGNATURE,
	ZLIB_ADLER_BASE,
} from './constants.js'
import { ImageError } from './errors.js'
import {
	isImageLimits,
	isImageRegion,
	isPNGDecoderOptions,
	isPNGFilter,
	isRaster,
	isRasterComposeOptions,
} from './validators.js'

/**
 * Checks whether a byte sequence opens with the eight-byte PNG file signature.
 *
 * @param bytes - Input byte sequence
 * @returns True if the leading bytes match `PNG_SIGNATURE`; false otherwise
 *
 * @example
 * ```ts
 * matchesPNG(Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)) // true
 * ```
 */
export function matchesPNG(bytes: Uint8Array): boolean {
	return (
		bytes.length >= PNG_SIGNATURE.length &&
		PNG_SIGNATURE.every((expected, index) => bytes[index] === expected)
	)
}

/**
 * Checks whether a byte sequence opens with the three-byte JPEG start-of-image signature.
 *
 * @param bytes - Input byte sequence
 * @returns True if the leading bytes match `JPEG_SIGNATURE`; false otherwise
 *
 * @example
 * ```ts
 * matchesJPEG(Uint8Array.of(0xff, 0xd8, 0xff)) // true
 * ```
 */
export function matchesJPEG(bytes: Uint8Array): boolean {
	return (
		bytes.length >= JPEG_SIGNATURE.length &&
		JPEG_SIGNATURE.every((expected, index) => bytes[index] === expected)
	)
}

/**
 * Checks whether a byte sequence opens with a GIF87a or GIF89a header signature.
 *
 * @param bytes - Input byte sequence
 * @returns True if the leading bytes match a GIF signature; false otherwise
 *
 * @example
 * ```ts
 * matchesGIF(Uint8Array.of(0x47, 0x49, 0x46, 0x38, 0x39, 0x61)) // true
 * ```
 */
export function matchesGIF(bytes: Uint8Array): boolean {
	return (
		bytes.length >= GIF87A_SIGNATURE.length &&
		(GIF87A_SIGNATURE.every((expected, index) => bytes[index] === expected) ||
			GIF89A_SIGNATURE.every((expected, index) => bytes[index] === expected))
	)
}

/**
 * Checks whether a byte sequence opens with a RIFF/WEBP container signature.
 *
 * @param bytes - Input byte sequence
 * @returns True if the leading bytes match a WebP signature; false otherwise
 *
 * @example
 * ```ts
 * matchesWebP(Uint8Array.of(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50)) // true
 * ```
 */
export function matchesWebP(bytes: Uint8Array): boolean {
	return (
		bytes.length >= 12 &&
		WEBP_RIFF_SIGNATURE.every((expected, index) => bytes[index] === expected) &&
		WEBP_FORMAT_SIGNATURE.every((expected, index) => bytes[8 + index] === expected)
	)
}

/**
 * Detects the container format of an image byte sequence from its magic bytes.
 *
 * @param bytes - Input byte sequence
 * @returns The detected {@link ImageFormat}, or `undefined` when unrecognized
 *
 * @example
 * ```ts
 * detectImageFormat(Uint8Array.of(0xff, 0xd8, 0xff)) // 'jpeg'
 * ```
 */
export function detectImageFormat(bytes: Uint8Array): ImageFormat | undefined {
	if (matchesPNG(bytes)) return 'png'
	if (matchesJPEG(bytes)) return 'jpeg'
	if (matchesGIF(bytes)) return 'gif'
	if (matchesWebP(bytes)) return 'webp'
	return undefined
}

/**
 * Detects the canonical MIME media type of an image byte sequence from its magic bytes.
 *
 * @param bytes - Input byte sequence
 * @returns The detected {@link ImageMIME}, or `undefined` when unrecognized
 *
 * @example
 * ```ts
 * detectImageMIME(Uint8Array.of(0xff, 0xd8, 0xff)) // 'image/jpeg'
 * ```
 */
export function detectImageMIME(bytes: Uint8Array): ImageMIME | undefined {
	const format = detectImageFormat(bytes)
	return format === undefined ? undefined : IMAGE_MIMES[format]
}

/**
 * Reads a PNG file's `IHDR` image header without decompressing scanlines.
 *
 * @param bytes - PNG file bytes
 * @param limits - Optional dimension, pixel, and byte caps enforced against the header
 * @returns The parsed {@link PNGHeader}
 *
 * @example
 * ```ts
 * const header = readPNGHeader(pngBytes)
 * ```
 */
export function readPNGHeader(bytes: Uint8Array, limits?: ImageLimits): PNGHeader {
	if (limits !== undefined && !isImageLimits(limits)) {
		throw new ImageError('PNG header limits must be a valid ImageLimits record.', {
			code: 'ARGUMENT',
		})
	}
	if (!matchesPNG(bytes)) {
		throw new ImageError(
			`The input does not open with the PNG file signature (found 0x${encodeHex(bytes.subarray(0, 8))}).`,
			{
				code: 'FORMAT',
				context: { length: bytes.length },
			},
		)
	}
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	if (bytes.length < 16) {
		throw new ImageError('The PNG input ends before its opening chunk header.', {
			code: 'FORMAT',
			context: { length: bytes.length },
		})
	}
	const firstLength = view.getUint32(8, false)
	const firstTag = String.fromCharCode(
		bytes[12] ?? 0,
		bytes[13] ?? 0,
		bytes[14] ?? 0,
		bytes[15] ?? 0,
	)
	const ihdrChunkOffset = firstTag === 'CgBI' ? 20 + firstLength : 8
	if (ihdrChunkOffset + 25 > bytes.length) {
		throw new ImageError('The PNG input ends inside its IHDR chunk.', {
			code: 'FORMAT',
			context: { offset: ihdrChunkOffset, length: bytes.length },
		})
	}
	const length = view.getUint32(ihdrChunkOffset, false)
	const tag = String.fromCharCode(
		bytes[ihdrChunkOffset + 4] ?? 0,
		bytes[ihdrChunkOffset + 5] ?? 0,
		bytes[ihdrChunkOffset + 6] ?? 0,
		bytes[ihdrChunkOffset + 7] ?? 0,
	)
	if (tag !== 'IHDR' || length !== 13) {
		throw new ImageError(
			`The PNG file opens with ${tag} of length ${length}, not a 13-byte IHDR chunk.`,
			{ code: 'FORMAT', context: { tag, length, offset: ihdrChunkOffset } },
		)
	}
	const dataOffset = ihdrChunkOffset + 8
	const width = view.getUint32(dataOffset, false)
	const height = view.getUint32(dataOffset + 4, false)
	const depth = bytes[dataOffset + 8] ?? 0
	const color = bytes[dataOffset + 9] ?? 0
	const compression = bytes[dataOffset + 10] ?? 0
	const filter = bytes[dataOffset + 11] ?? 0
	const interlace = bytes[dataOffset + 12] ?? 0
	const channels = color === 3 ? 4 : (PNG_CHANNELS[color] ?? 0)
	const faults: readonly string[] = [
		...(width > 0 && width <= PNG_DIMENSION_LIMIT
			? []
			: [`width ${width} is outside 1..${PNG_DIMENSION_LIMIT}`]),
		...(height > 0 && height <= PNG_DIMENSION_LIMIT
			? []
			: [`height ${height} is outside 1..${PNG_DIMENSION_LIMIT}`]),
		...([1, 2, 4, 8, 16].includes(depth) ? [] : [`bit depth ${depth} is invalid`]),
		...([0, 2, 3, 4, 6].includes(color) ? [] : [`colour type ${color} is invalid`]),
		...(color === 3 && depth === 16 ? ['16-bit palette indices are undefined in PNG'] : []),
		...(depth < 8 && color !== 0 && color !== 3
			? [`bit depth ${depth} is invalid for colour type ${color}`]
			: []),
		...(compression === 0 ? [] : [`compression method ${compression} is not 0`]),
		...(filter === 0 ? [] : [`filter method ${filter} is not 0`]),
		...(interlace <= 1 ? [] : [`interlace method ${interlace} is not 0 or 1`]),
		...(width === 0 ||
		channels === 0 ||
		Math.floor(Math.floor(PNG_SAMPLE_LIMIT / width) / channels) >= height
			? []
			: [`${width}x${height}x${channels} exceeds PNG_SAMPLE_LIMIT (${PNG_SAMPLE_LIMIT})`]),
	]
	if (faults.length > 0) {
		throw new ImageError(`The PNG IHDR chunk is refused: ${faults.join('; ')}.`, {
			code: 'FORMAT',
			context: { width, height, depth, color, compression, filter, interlace },
		})
	}
	if (limits !== undefined) {
		const pixels = width * height
		const rgbBytes = pixels * 3
		if (
			(limits.side !== undefined && (width > limits.side || height > limits.side)) ||
			(limits.pixels !== undefined && pixels > limits.pixels) ||
			(limits.bytes !== undefined && (!Number.isSafeInteger(rgbBytes) || rgbBytes > limits.bytes))
		) {
			throw new ImageError(
				`PNG dimensions ${width}x${height} exceed the configured ImageLimits budget.`,
				{ code: 'LIMIT', context: { width, height, limits } },
			)
		}
	}
	return { width, height, depth, color, interlaced: interlace === 1 }
}

/**
 * Reads a GIF file's logical screen width and height from its header.
 *
 * @param bytes - GIF file bytes
 * @param limits - Optional dimension, pixel, and byte caps enforced against the header
 * @returns The parsed {@link ImageDimensions} with format `'gif'`
 *
 * @example
 * ```ts
 * const dimensions = readGIFHeader(gifBytes)
 * ```
 */
export function readGIFHeader(bytes: Uint8Array, limits?: ImageLimits): ImageDimensions {
	if (limits !== undefined && !isImageLimits(limits)) {
		throw new ImageError('GIF header limits must be a valid ImageLimits record.', {
			code: 'ARGUMENT',
		})
	}
	if (!matchesGIF(bytes) || bytes.length < 10) {
		throw new ImageError('The input does not carry a complete GIF header.', {
			code: 'FORMAT',
			context: { length: bytes.length },
		})
	}
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const width = view.getUint16(6, true)
	const height = view.getUint16(8, true)
	if (width <= 0 || height <= 0) {
		throw new ImageError(`The GIF header declares invalid dimensions ${width}x${height}.`, {
			code: 'FORMAT',
			context: { width, height },
		})
	}
	if (limits !== undefined) {
		const pixels = width * height
		const rgbBytes = pixels * 3
		if (
			(limits.side !== undefined && (width > limits.side || height > limits.side)) ||
			(limits.pixels !== undefined && pixels > limits.pixels) ||
			(limits.bytes !== undefined && (!Number.isSafeInteger(rgbBytes) || rgbBytes > limits.bytes))
		) {
			throw new ImageError(
				`GIF dimensions ${width}x${height} exceed the configured ImageLimits budget.`,
				{ code: 'LIMIT', context: { width, height, limits } },
			)
		}
	}
	return { width, height, format: 'gif' }
}

/**
 * Reads a WebP file's canvas width and height from its `VP8 `, `VP8L`, or `VP8X` header chunk.
 *
 * @param bytes - WebP file bytes
 * @param limits - Optional dimension, pixel, and byte caps enforced against the header
 * @returns The parsed {@link ImageDimensions} with format `'webp'`
 *
 * @example
 * ```ts
 * const dimensions = readWebPHeader(webpBytes)
 * ```
 */
export function readWebPHeader(bytes: Uint8Array, limits?: ImageLimits): ImageDimensions {
	if (limits !== undefined && !isImageLimits(limits)) {
		throw new ImageError('WebP header limits must be a valid ImageLimits record.', {
			code: 'ARGUMENT',
		})
	}
	if (!matchesWebP(bytes) || bytes.length < 16) {
		throw new ImageError('The input does not carry a complete WebP RIFF header.', {
			code: 'FORMAT',
			context: { length: bytes.length },
		})
	}
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const chunkTag = String.fromCharCode(
		bytes[12] ?? 0,
		bytes[13] ?? 0,
		bytes[14] ?? 0,
		bytes[15] ?? 0,
	)
	const pair: readonly [width: number, height: number] =
		chunkTag === 'VP8 '
			? bytes.length >= 30 && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a
				? [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff]
				: [0, 0]
			: chunkTag === 'VP8L'
				? bytes.length >= 25 && bytes[20] === 0x2f
					? [
							(view.getUint32(21, true) & 0x3fff) + 1,
							((view.getUint32(21, true) >>> 14) & 0x3fff) + 1,
						]
					: [0, 0]
				: chunkTag === 'VP8X'
					? bytes.length >= 30
						? [
								((bytes[24] ?? 0) | ((bytes[25] ?? 0) << 8) | ((bytes[26] ?? 0) << 16)) + 1,
								((bytes[27] ?? 0) | ((bytes[28] ?? 0) << 8) | ((bytes[29] ?? 0) << 16)) + 1,
							]
						: [0, 0]
					: [0, 0]
	const [width, height] = pair
	if (width <= 0 || height <= 0) {
		throw new ImageError(
			`The WebP ${chunkTag} header is malformed or truncated (${bytes.length} bytes).`,
			{ code: 'FORMAT', context: { chunkTag, length: bytes.length } },
		)
	}
	if (limits !== undefined) {
		const pixels = width * height
		const rgbBytes = pixels * 3
		if (
			(limits.side !== undefined && (width > limits.side || height > limits.side)) ||
			(limits.pixels !== undefined && pixels > limits.pixels) ||
			(limits.bytes !== undefined && (!Number.isSafeInteger(rgbBytes) || rgbBytes > limits.bytes))
		) {
			throw new ImageError(
				`WebP dimensions ${width}x${height} exceed the configured ImageLimits budget.`,
				{ code: 'LIMIT', context: { width, height, limits } },
			)
		}
	}
	return { width, height, format: 'webp' }
}

/**
 * Reads a JPEG stream's start-of-frame header without decoding entropy scans.
 *
 * @param bytes - JPEG stream bytes
 * @param limits - Optional dimension, pixel, and byte caps enforced against the frame header
 * @returns The parsed {@link JPEGFrame}
 *
 * @example
 * ```ts
 * const frame = readJPEGHeader(jpegBytes)
 * ```
 */
export function readJPEGHeader(bytes: Uint8Array, limits?: ImageLimits): JPEGFrame {
	if (limits !== undefined && !isImageLimits(limits)) {
		throw new ImageError('JPEG header limits must be a valid ImageLimits record.', {
			code: 'ARGUMENT',
		})
	}
	if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== JPEG_MARKERS.start) {
		throw new ImageError(
			`The JPEG input opens with no start-of-image marker (found 0x${encodeHex(bytes.subarray(0, 4))}).`,
			{
				code: 'FORMAT',
				context: { offset: 0 },
			},
		)
	}
	if (bytes[2] !== 0xff) {
		throw new ImageError('The JPEG input holds non-marker bytes after its start-of-image marker.', {
			code: 'FORMAT',
			context: { offset: 2 },
		})
	}
	let offset = 2
	for (let step = 0; step < bytes.length; step += 1) {
		const prefix = step === 0 ? 2 : bytes.indexOf(0xff, offset)
		if (prefix < 0) break
		let cursor = prefix + 1
		for (let fill = prefix + 1; fill < bytes.length && bytes[fill] === 0xff; fill += 1) {
			cursor = fill + 1
		}
		if (cursor >= bytes.length) break
		const marker = bytes[cursor] ?? 0
		const body = cursor + 1
		if (marker === JPEG_MARKERS.end) {
			throw new ImageError('The JPEG input ends before its start-of-frame marker.', {
				code: 'FORMAT',
				context: { offset: body },
			})
		}
		if (JPEG_ARITHMETIC.some((value) => value === marker)) {
			throw new ImageError(
				`JPEG marker 0x${marker.toString(16)} uses arithmetic coding, which is unsupported.`,
				{ code: 'UNSUPPORTED', context: { offset: body, marker } },
			)
		}
		if (JPEG_LOSSLESS.some((value) => value === marker)) {
			throw new ImageError(
				`JPEG marker 0x${marker.toString(16)} uses lossless or hierarchical coding, which is unsupported.`,
				{ code: 'UNSUPPORTED', context: { offset: body, marker } },
			)
		}
		if (
			marker === JPEG_MARKERS.baseline ||
			marker === JPEG_MARKERS.extended ||
			marker === JPEG_MARKERS.progressive
		) {
			if (body + 8 > bytes.length) {
				throw new ImageError('The JPEG start-of-frame segment is truncated.', {
					code: 'FORMAT',
					context: { offset: body, length: bytes.length },
				})
			}
			const length = ((bytes[body] ?? 0) << 8) | (bytes[body + 1] ?? 0)
			const precision = bytes[body + 2] ?? 0
			const height = ((bytes[body + 3] ?? 0) << 8) | (bytes[body + 4] ?? 0)
			const width = ((bytes[body + 5] ?? 0) << 8) | (bytes[body + 6] ?? 0)
			const count = bytes[body + 7] ?? 0
			if (length < 11) {
				throw new ImageError(`The JPEG frame header declares invalid length ${length}.`, {
					code: 'FORMAT',
					context: { offset: body, length },
				})
			}
			if (precision !== 8) {
				throw new ImageError(
					`The JPEG frame stores ${precision}-bit samples; only 8-bit precision is supported.`,
					{ code: 'UNSUPPORTED', context: { offset: body + 2, precision } },
				)
			}
			if (width === 0 || height === 0) {
				throw new ImageError(`The JPEG frame declares invalid dimensions ${width}x${height}.`, {
					code: 'FORMAT',
					context: { offset: body + 3, width, height },
				})
			}
			if ((count !== 1 && count !== 3 && count !== 4) || length !== 8 + 3 * count) {
				throw new ImageError(
					`The JPEG frame declares ${count} components in length ${length}; expected 1, 3, or 4.`,
					{ code: 'FORMAT', context: { offset: body + 7, components: count, length } },
				)
			}
			if (body + 8 + 3 * count > bytes.length) {
				throw new ImageError('The JPEG frame component table is truncated.', {
					code: 'FORMAT',
					context: { offset: body, components: count, length: bytes.length },
				})
			}
			const progressive = marker === JPEG_MARKERS.progressive
			const parsed = Array.from({ length: count }, (_, index) => {
				const base = body + 8 + index * 3
				const sampling = bytes[base + 1] ?? 0
				return {
					id: bytes[base] ?? 0,
					horizontal: sampling >> 4,
					vertical: sampling & 15,
					quantizer: bytes[base + 2] ?? 0,
				}
			})
			const horizontal = Math.max(1, ...parsed.map((component) => component.horizontal))
			const vertical = Math.max(1, ...parsed.map((component) => component.vertical))
			const invalid = parsed.findIndex(
				(component) =>
					component.horizontal < 1 ||
					component.horizontal > 4 ||
					component.vertical < 1 ||
					component.vertical > 4 ||
					component.quantizer > 3 ||
					horizontal % component.horizontal !== 0 ||
					vertical % component.vertical !== 0,
			)
			if (invalid >= 0) {
				throw new ImageError(
					`JPEG component ${invalid} declares invalid sampling factors or quantization table index.`,
					{ code: 'FORMAT', context: { offset: body + 8, component: invalid } },
				)
			}
			const columns = Math.floor((width + horizontal * 8 - 1) / (horizontal * 8))
			const rows = Math.floor((height + vertical * 8 - 1) / (vertical * 8))
			const components: readonly JPEGComponent[] = parsed.map((component) => ({
				...component,
				width: Math.floor((width * component.horizontal + horizontal - 1) / horizontal),
				height: Math.floor((height * component.vertical + vertical - 1) / vertical),
				stride: columns * component.horizontal * 8,
				rows: rows * component.vertical * 8,
			}))
			const rgbBytes = width * height * 3
			const coeffBytes = components.reduce(
				(total, component) => total + component.stride * component.rows * 2,
				0,
			)
			const exceedsCeiling =
				!Number.isSafeInteger(rgbBytes) ||
				!Number.isSafeInteger(coeffBytes) ||
				width * height > JPEG_SAMPLE_LIMIT ||
				count * width * height > JPEG_SAMPLE_LIMIT ||
				rgbBytes + 1 > JPEG_SAMPLE_LIMIT ||
				components.some(
					(component) =>
						component.stride * component.rows * (progressive ? 2 : 1) + 15 > JPEG_SAMPLE_LIMIT,
				)
			if (exceedsCeiling) {
				throw new ImageError(
					`JPEG dimensions ${width}x${height} exceed the 32-bit sample limit (${JPEG_SAMPLE_LIMIT}).`,
					{ code: 'LIMIT', context: { width, height } },
				)
			}
			if (limits !== undefined) {
				if (
					(limits.side !== undefined && (width > limits.side || height > limits.side)) ||
					(limits.pixels !== undefined && width * height > limits.pixels) ||
					(limits.bytes !== undefined && (rgbBytes > limits.bytes || coeffBytes > limits.bytes * 2))
				) {
					throw new ImageError(
						`JPEG dimensions ${width}x${height} exceed the configured ImageLimits budget.`,
						{ code: 'LIMIT', context: { width, height, rgbBytes, coeffBytes, limits } },
					)
				}
			}
			return { width, height, progressive, components, horizontal, vertical, columns, rows }
		}
		const recognizedPreFrame =
			marker === JPEG_MARKERS.interval ||
			marker === JPEG_MARKERS.quantization ||
			marker === JPEG_MARKERS.huffman ||
			marker === JPEG_MARKERS.comment ||
			(marker >= 0xe0 && marker <= 0xef)
		if (!recognizedPreFrame) {
			throw new ImageError(
				`JPEG stream holds unsupported or unexpected marker 0x${marker.toString(16)} before start-of-frame.`,
				{ code: 'FORMAT', context: { offset: body, marker } },
			)
		}
		if (body + 2 > bytes.length) {
			throw new ImageError('The JPEG marker segment length is truncated.', {
				code: 'FORMAT',
				context: { offset: body, marker },
			})
		}
		const segLength = ((bytes[body] ?? 0) << 8) | (bytes[body + 1] ?? 0)
		if (
			(marker === JPEG_MARKERS.interval && segLength !== 4) ||
			segLength < 2 ||
			body + segLength > bytes.length
		) {
			throw new ImageError(
				`JPEG marker 0x${marker.toString(16)} declares invalid segment length ${segLength}.`,
				{ code: 'FORMAT', context: { offset: body, marker, length: segLength } },
			)
		}
		offset = body + segLength
	}
	throw new ImageError('The JPEG input ends before its start-of-frame marker.', {
		code: 'FORMAT',
		context: { offset },
	})
}

/**
 * Reads width, height, and format from any supported PNG, JPEG, GIF, or WebP header without decoding pixels.
 *
 * @param bytes - Image file bytes
 * @param limits - Optional dimension, pixel, and byte caps enforced against the header
 * @returns The parsed {@link ImageDimensions}
 *
 * @example
 * ```ts
 * const dimensions = readImageDimensions(imageBytes)
 * ```
 */
export function readImageDimensions(bytes: Uint8Array, limits?: ImageLimits): ImageDimensions {
	const format = detectImageFormat(bytes)
	if (format === 'png') {
		const header = readPNGHeader(bytes, limits)
		return { width: header.width, height: header.height, format: 'png' }
	}
	if (format === 'jpeg') {
		const frame = readJPEGHeader(bytes, limits)
		return { width: frame.width, height: frame.height, format: 'jpeg' }
	}
	if (format === 'gif') return readGIFHeader(bytes, limits)
	if (format === 'webp') return readWebPHeader(bytes, limits)
	throw new ImageError('Unrecognized image signature; expected PNG, JPEG, GIF, or WebP.', {
		code: 'FORMAT',
		context: { length: bytes.length },
	})
}

/**
 * Computes the unsigned 32-bit IEEE 802.3 CRC-32 checksum over a byte sequence.
 *
 * @param bytes - Input bytes
 * @param seed - Optional prior CRC-32 accumulator for incremental updates. Default: `0`
 * @returns Unsigned 32-bit CRC-32 value
 *
 * @example
 * ```ts
 * computeCRC32(Uint8Array.of(73, 69, 78, 68)) // 2923585666
 * ```
 */
export function computeCRC32(bytes: Uint8Array, seed = 0): number {
	let crc = (seed ^ 0xffff_ffff) >>> 0
	for (let index = 0; index < bytes.length; index += 1) {
		const entry = CRC32_TABLE[(crc ^ (bytes[index] ?? 0)) & 0xff] ?? 0
		crc = (entry ^ (crc >>> 8)) >>> 0
	}
	return (crc ^ 0xffff_ffff) >>> 0
}

/**
 * Computes the unsigned 32-bit RFC 1950 Adler-32 checksum over a byte sequence.
 *
 * @param bytes - Input bytes
 * @returns Unsigned 32-bit Adler-32 value
 *
 * @example
 * ```ts
 * computeAdler32(Uint8Array.of(97, 98, 99)) // 38600999
 * ```
 */
export function computeAdler32(bytes: Uint8Array): number {
	let s1 = 1
	let s2 = 0
	for (let index = 0; index < bytes.length; index += 1) {
		s1 += bytes[index] ?? 0
		s2 += s1
		if ((index & 2047) === 2047) {
			s1 %= ZLIB_ADLER_BASE
			s2 %= ZLIB_ADLER_BASE
		}
	}
	return (((s2 % ZLIB_ADLER_BASE) << 16) | (s1 % ZLIB_ADLER_BASE)) >>> 0
}

/**
 * Assembles one length-prefixed, CRC-32-terminated PNG chunk from its four-character tag and body bytes.
 *
 * @param tag - Four-character ASCII chunk identifier
 * @param body - Chunk body bytes
 * @returns Complete framed PNG chunk bytes
 *
 * @example
 * ```ts
 * buildPNGChunk('IEND', new Uint8Array(0)).length // 12
 * ```
 */
export function buildPNGChunk(tag: string, body: Uint8Array): Uint8Array<ArrayBuffer> {
	if (tag.length !== 4) {
		throw new ImageError(`PNG chunk tag must be 4 ASCII characters; received "${tag}".`, {
			code: 'ARGUMENT',
			context: { tag },
		})
	}
	const chunk = new Uint8Array(12 + body.length)
	const view = new DataView(chunk.buffer)
	view.setUint32(0, body.length, false)
	for (let index = 0; index < 4; index += 1) {
		const code = tag.charCodeAt(index)
		if (code > 0x7f) {
			throw new ImageError(`PNG chunk tag "${tag}" must contain ASCII characters only.`, {
				code: 'ARGUMENT',
				context: { tag },
			})
		}
		chunk[4 + index] = code
	}
	chunk.set(body, 8)
	const crc = computeCRC32(chunk.subarray(4, 8 + body.length))
	view.setUint32(8 + body.length, crc, false)
	return chunk
}

/**
 * Walks every chunk of a PNG byte sequence, verifying framing, CRC-32 checksums, and `IEND` termination.
 *
 * @param bytes - PNG file bytes
 * @returns Ordered list of verified {@link PNGChunk} records
 *
 * @example
 * ```ts
 * const chunks = scanPNGChunks(pngBytes)
 * ```
 */
export function scanPNGChunks(bytes: Uint8Array): readonly PNGChunk[] {
	if (!matchesPNG(bytes)) {
		throw new ImageError(
			`The input does not open with the PNG file signature (found 0x${encodeHex(bytes.subarray(0, 8))}).`,
			{
				code: 'FORMAT',
				context: { length: bytes.length },
			},
		)
	}
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const chunks: PNGChunk[] = []
	let offset = 8
	for (let step = 0; step <= bytes.length; step += 1) {
		if (offset + 12 > bytes.length) {
			throw new ImageError(
				`The PNG input ends at byte ${offset}, before a complete chunk header.`,
				{
					code: 'FORMAT',
					context: { offset, length: bytes.length },
				},
			)
		}
		const length = view.getUint32(offset, false)
		const tag = String.fromCharCode(
			bytes[offset + 4] ?? 0,
			bytes[offset + 5] ?? 0,
			bytes[offset + 6] ?? 0,
			bytes[offset + 7] ?? 0,
		)
		const end = offset + 12 + length
		if (length > 0x7fff_ffff || end > bytes.length) {
			throw new ImageError(
				`PNG chunk "${tag}" at byte ${offset} declares length ${length}, past ${bytes.length} bytes.`,
				{ code: 'FORMAT', context: { tag, offset, length } },
			)
		}
		const expected = view.getUint32(offset + 8 + length, false)
		const actual = computeCRC32(bytes.subarray(offset + 4, offset + 8 + length))
		if (actual !== expected) {
			throw new ImageError(
				`PNG chunk "${tag}" CRC-32 mismatch: expected 0x${expected.toString(16)}, computed 0x${actual.toString(16)}.`,
				{ code: 'FORMAT', context: { tag, offset, expected, actual } },
			)
		}
		chunks.push({ tag, offset: offset + 8, length, crc: expected })
		offset = end
		if (tag === 'IEND') {
			if (length !== 0) {
				throw new ImageError(`PNG IEND chunk holds ${length} bytes, not 0.`, {
					code: 'FORMAT',
					context: { length },
				})
			}
			if (offset !== bytes.length) {
				throw new ImageError(
					`PNG stream contains ${bytes.length - offset} trailing bytes after IEND.`,
					{ code: 'FORMAT', context: { offset, length: bytes.length } },
				)
			}
			return chunks
		}
	}
	throw new ImageError('The PNG file ends before its IEND chunk.', {
		code: 'FORMAT',
		context: { length: bytes.length },
	})
}

/**
 * Parses a PNG byte sequence into its header, RGB palette, joined `IDAT` stream, and zlib wrap flag.
 *
 * @remarks
 * When `options.checksum` is `true` (default), verifies chunk CRC-32 values. When `options.strict`
 * is `true` (default), enforces W3C chunk ordering, consecutive `IDAT` chunks, exact `IEND` at EOF,
 * and standard zlib framing; when `false`, admits Apple `CgBI` raw-deflate streams, non-consecutive
 * `IDAT` chunks, multi-`PLTE` overlays, and bare `IEND`.
 *
 * @param bytes - PNG file bytes
 * @param options - Optional checksum, strictness, and header limit settings
 * @returns Parsed {@link PNGFile}
 *
 * @example
 * ```ts
 * const file = readPNGFile(pngBytes, { checksum: false, strict: false })
 * ```
 */
export function readPNGFile(bytes: Uint8Array, options?: PNGDecoderOptions): PNGFile {
	if (!isUint8Array(bytes)) {
		throw new ImageError('readPNGFile requires a Uint8Array input.', { code: 'ARGUMENT' })
	}
	if (options !== undefined && !isPNGDecoderOptions(options)) {
		throw new ImageError('readPNGFile options must satisfy PNGDecoderOptions.', {
			code: 'ARGUMENT',
		})
	}
	const checksum = options?.checksum ?? true
	const strict = options?.strict ?? true
	const limits = options?.limits
	if (!matchesPNG(bytes)) {
		throw new ImageError(
			`The input does not open with the PNG file signature (found 0x${encodeHex(bytes.subarray(0, 8))}).`,
			{
				code: 'FORMAT',
				context: { length: bytes.length },
			},
		)
	}
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
	const chunks: PNGChunk[] = []
	let offset = 8
	for (let step = 0; step <= bytes.length; step += 1) {
		if (offset + 8 > bytes.length) {
			throw new ImageError(`The PNG file ends at byte ${offset}, before its IEND chunk.`, {
				code: 'FORMAT',
				context: { offset, length: bytes.length },
			})
		}
		const length = view.getUint32(offset, false)
		const tag = String.fromCharCode(
			bytes[offset + 4] ?? 0,
			bytes[offset + 5] ?? 0,
			bytes[offset + 6] ?? 0,
			bytes[offset + 7] ?? 0,
		)
		const bodyStart = offset + 8
		if (tag === 'IEND') {
			if (strict && length !== 0) {
				throw new ImageError(`PNG IEND chunk holds ${length} bytes, not 0.`, {
					code: 'FORMAT',
					context: { length },
				})
			}
			const hasCrc = offset + 12 + length <= bytes.length
			if ((strict || checksum) && !hasCrc) {
				throw new ImageError('PNG IEND chunk is missing its trailing 4-byte CRC-32.', {
					code: 'FORMAT',
					context: { offset, length: bytes.length },
				})
			}
			const crc = hasCrc ? view.getUint32(bodyStart + length, false) : 0
			if (checksum) {
				const actual = computeCRC32(bytes.subarray(offset + 4, bodyStart + length))
				if (actual !== crc) {
					throw new ImageError(
						`PNG chunk "IEND" CRC-32 mismatch: expected 0x${crc.toString(16)}, computed 0x${actual.toString(16)}.`,
						{ code: 'FORMAT', context: { tag, offset, expected: crc, actual } },
					)
				}
			}
			if (strict && offset + 12 + length !== bytes.length) {
				throw new ImageError(
					`PNG stream contains ${bytes.length - (offset + 12 + length)} trailing bytes after IEND.`,
					{ code: 'FORMAT', context: { offset: offset + 12 + length, length: bytes.length } },
				)
			}
			chunks.push({ tag, offset: bodyStart, length, crc })
			break
		}
		if (length > 0x7fff_ffff || offset + 12 + length > bytes.length) {
			throw new ImageError(
				`PNG chunk "${tag}" at byte ${offset} holds ${length} bytes and runs past ${bytes.length} bytes.`,
				{ code: 'FORMAT', context: { tag, offset, length } },
			)
		}
		const crc = view.getUint32(bodyStart + length, false)
		if (checksum) {
			const actual = computeCRC32(bytes.subarray(offset + 4, bodyStart + length))
			if (actual !== crc) {
				throw new ImageError(
					`PNG chunk "${tag}" CRC-32 mismatch: expected 0x${crc.toString(16)}, computed 0x${actual.toString(16)}.`,
					{ code: 'FORMAT', context: { tag, offset, expected: crc, actual } },
				)
			}
		}
		chunks.push({ tag, offset: bodyStart, length, crc })
		offset += 12 + length
	}
	if (chunks.at(-1)?.tag !== 'IEND') {
		throw new ImageError('The PNG file ends before its IEND chunk.', {
			code: 'FORMAT',
			context: { length: bytes.length },
		})
	}
	const hasCgBI = chunks.some((chunk) => chunk.tag === 'CgBI')
	if (strict && hasCgBI) {
		throw new ImageError('Strict PNG decoding refuses proprietary CgBI chunks.', {
			code: 'FORMAT',
			context: { tag: 'CgBI' },
		})
	}
	const ordered = chunks.filter((chunk) => chunk.tag !== 'CgBI')
	const first = ordered[0]
	if (first === undefined || first.tag !== 'IHDR') {
		throw new ImageError(`The PNG file opens with "${first?.tag ?? ''}", not IHDR.`, {
			code: 'FORMAT',
			context: { tag: first?.tag },
		})
	}
	const header = readPNGHeader(bytes, limits)
	const indexed = header.color === 3
	const channels = PNG_CHANNELS[header.color] ?? 0
	const firstData = ordered.findIndex((chunk) => chunk.tag === 'IDAT' && chunk.length > 0)
	const firstIDAT = ordered.findIndex((chunk) => chunk.tag === 'IDAT')
	const lastIDAT = ordered.findLastIndex((chunk) => chunk.tag === 'IDAT')
	const paletteCount = ordered.filter((chunk) => chunk.tag === 'PLTE').length
	const entriesBefore = ordered.map(
		(_, index) =>
			(ordered.slice(0, index).findLast((chunk) => chunk.tag === 'PLTE')?.length ?? 0) / 3,
	)
	const faults = ordered.flatMap((chunk, index): readonly string[] => {
		const paletteEntries = entriesBefore[index] ?? 0
		if (chunk.tag === 'IHDR')
			return index === 0 ? [] : [`a second IHDR chunk at byte ${chunk.offset}`]
		if (chunk.tag === 'PLTE') {
			const invalidLen =
				chunk.length > 768 || chunk.length % 3 !== 0 || (strict && chunk.length === 0)
			if (invalidLen) {
				return [`a PLTE chunk of ${chunk.length} bytes, not a valid multiple of 3 up to 768`]
			}
			if (strict && paletteCount > 1) return ['multiple PLTE chunks in strict mode']
			if (strict && firstIDAT !== -1 && index > firstIDAT) return ['a PLTE chunk after IDAT']
			if (strict && (header.color === 0 || header.color === 4)) {
				return [`a PLTE chunk for grayscale colour type ${header.color}`]
			}
			return []
		}
		if (chunk.tag === 'tRNS') {
			if (firstData !== -1 && index > firstData) return ['a tRNS chunk after image data']
			if (indexed) {
				return paletteEntries === 0
					? ['a tRNS chunk before PLTE']
					: chunk.length > paletteEntries
						? [`a tRNS chunk of ${chunk.length} values for ${paletteEntries} palette entries`]
						: []
			}
			return channels % 2 === 0
				? ['a tRNS chunk beside an alpha channel']
				: chunk.length !== channels * 2
					? [`a tRNS chunk of ${chunk.length} bytes for ${channels} channels`]
					: []
		}
		if (chunk.tag === 'IDAT') {
			return indexed && paletteEntries === 0
				? ['palette image data before any PLTE entry']
				: chunk.length > PNG_SAMPLE_LIMIT
					? [`an IDAT chunk of ${chunk.length} bytes past ${PNG_SAMPLE_LIMIT}`]
					: []
		}
		if (chunk.tag === 'IEND') {
			return firstData === -1 ? ['no IDAT chunk holding image data'] : []
		}
		if (strict && firstIDAT !== -1 && index > firstIDAT && index < lastIDAT) {
			return [`non-consecutive IDAT chunks interrupted by "${chunk.tag}"`]
		}
		return (chunk.tag.charCodeAt(0) & 32) === 0 ? [`unknown critical chunk "${chunk.tag}"`] : []
	})
	if (faults.length > 0) {
		throw new ImageError(`The PNG file chunks are refused: ${faults.join('; ')}.`, {
			code: 'FORMAT',
			context: { faults },
		})
	}
	const palettes = ordered.filter((chunk) => chunk.tag === 'PLTE')
	const palette = Uint8Array.from({ length: 768 }, (_, index) => {
		const source = palettes.findLast((chunk) => chunk.length / 3 > Math.floor(index / 3))
		return source === undefined ? 0 : (bytes[source.offset + index] ?? 0)
	})
	const parts = ordered.filter((chunk) => chunk.tag === 'IDAT')
	const streamLength = parts.reduce((sum, chunk) => sum + chunk.length, 0)
	if (limits?.bytes !== undefined && streamLength > limits.bytes) {
		throw new ImageError(
			`PNG IDAT stream (${streamLength} bytes) exceeds limits.bytes (${limits.bytes}).`,
			{ code: 'LIMIT', context: { streamLength, limit: limits.bytes } },
		)
	}
	const stream = new Uint8Array(streamLength)
	let written = 0
	for (let index = 0; index < parts.length; index += 1) {
		const part = parts[index]
		if (part !== undefined) {
			stream.set(bytes.subarray(part.offset, part.offset + part.length), written)
			written += part.length
		}
	}
	return { header, palette, stream, wrapped: !hasCgBI }
}

/**
 * Computes the W3C PNG Paeth predictor byte from the left, upper, and upper-left neighbor samples.
 *
 * @param left - Sample to the left (`a`)
 * @param up - Sample above (`b`)
 * @param corner - Sample to the upper left (`c`)
 * @returns Selected neighbor byte
 *
 * @example
 * ```ts
 * predictPNGPaeth(10, 20, 15) // 10
 * ```
 */
export function predictPNGPaeth(left: number, up: number, corner: number): number {
	const estimate = left + up - corner
	const toLeft = Math.abs(estimate - left)
	const toUp = Math.abs(estimate - up)
	const toCorner = Math.abs(estimate - corner)
	return toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner
}

/**
 * Encodes one unfiltered PNG scanline using a W3C PNG scanline filter code.
 *
 * @param filter - PNG filter code (`0` through `4`)
 * @param row - Unfiltered scanline bytes
 * @param previous - Preceding unfiltered scanline bytes, or `undefined` on the first row
 * @param step - Byte stride between corresponding channels of adjacent pixels
 * @returns Filtered scanline bytes (excluding the leading filter code byte)
 *
 * @example
 * ```ts
 * const encoded = encodePNGRow(1, Uint8Array.of(10, 12, 15), undefined, 1)
 * ```
 */
export function encodePNGRow(
	filter: PNGFilter,
	row: Uint8Array,
	previous: Uint8Array | undefined,
	step: number,
): Uint8Array<ArrayBuffer> {
	if (!isPNGFilter(filter) || !isSafeInteger(step) || step <= 0) {
		throw new ImageError(
			`Invalid PNG filter (${String(filter)}) or pixel step (${String(step)}).`,
			{
				code: 'ARGUMENT',
				context: { filter, step },
			},
		)
	}
	const output = new Uint8Array(row.length)
	if (filter === 0) {
		output.set(row)
		return output
	}
	if (filter === 1) {
		for (let index = 0; index < row.length; index += 1) {
			const left = index >= step ? (row[index - step] ?? 0) : 0
			output[index] = ((row[index] ?? 0) - left) & 255
		}
		return output
	}
	if (filter === 2) {
		for (let index = 0; index < row.length; index += 1) {
			output[index] = ((row[index] ?? 0) - (previous?.[index] ?? 0)) & 255
		}
		return output
	}
	if (filter === 3) {
		for (let index = 0; index < row.length; index += 1) {
			const left = index >= step ? (row[index - step] ?? 0) : 0
			const up = previous?.[index] ?? 0
			output[index] = ((row[index] ?? 0) - ((left + up) >> 1)) & 255
		}
		return output
	}
	for (let index = 0; index < row.length; index += 1) {
		const left = index >= step ? (row[index - step] ?? 0) : 0
		const up = previous?.[index] ?? 0
		const corner = index >= step ? (previous?.[index - step] ?? 0) : 0
		output[index] = ((row[index] ?? 0) - predictPNGPaeth(left, up, corner)) & 255
	}
	return output
}

/**
 * Reverses one W3C PNG scanline filter over a single filtered row.
 *
 * @param filter - PNG filter code (`0` through `4`)
 * @param encoded - Filtered scanline bytes (excluding the leading filter code byte)
 * @param previous - Preceding unfiltered scanline bytes, or `undefined` on the first row
 * @param step - Byte stride between corresponding channels of adjacent pixels
 * @returns Reconstructed unfiltered scanline bytes
 *
 * @example
 * ```ts
 * const row = unfilterPNGRow(1, Uint8Array.of(10, 2, 3), undefined, 1)
 * ```
 */
export function unfilterPNGRow(
	filter: PNGFilter,
	encoded: Uint8Array,
	previous: Uint8Array | undefined,
	step: number,
): Uint8Array<ArrayBuffer> {
	if (!isPNGFilter(filter) || !isSafeInteger(step) || step <= 0) {
		throw new ImageError(
			`Invalid PNG filter (${String(filter)}) or pixel step (${String(step)}).`,
			{
				code: 'ARGUMENT',
				context: { filter, step },
			},
		)
	}
	const output = new Uint8Array(encoded.length)
	if (filter === 0) {
		output.set(encoded)
		return output
	}
	if (filter === 1) {
		for (let index = 0; index < encoded.length; index += 1) {
			const left = index >= step ? (output[index - step] ?? 0) : 0
			output[index] = ((encoded[index] ?? 0) + left) & 255
		}
		return output
	}
	if (filter === 2) {
		for (let index = 0; index < encoded.length; index += 1) {
			output[index] = ((encoded[index] ?? 0) + (previous?.[index] ?? 0)) & 255
		}
		return output
	}
	if (filter === 3) {
		for (let index = 0; index < encoded.length; index += 1) {
			const left = index >= step ? (output[index - step] ?? 0) : 0
			const up = previous?.[index] ?? 0
			output[index] = ((encoded[index] ?? 0) + ((left + up) >> 1)) & 255
		}
		return output
	}
	for (let index = 0; index < encoded.length; index += 1) {
		const left = index >= step ? (output[index - step] ?? 0) : 0
		const up = previous?.[index] ?? 0
		const corner = index >= step ? (previous?.[index - step] ?? 0) : 0
		output[index] = ((encoded[index] ?? 0) + predictPNGPaeth(left, up, corner)) & 255
	}
	return output
}

/**
 * Reconstructs contiguous filtered PNG scanlines starting at a byte offset into raw unfiltered rows.
 *
 * @param bytes - Inflated scanline buffer carrying leading filter bytes
 * @param offset - Starting byte offset within `bytes`
 * @param rows - Number of scanlines to reconstruct
 * @param stride - Unfiltered byte length of each scanline
 * @param step - Byte stride between corresponding channels of adjacent pixels
 * @returns Reconstructed unfiltered row bytes
 *
 * @example
 * ```ts
 * unfilterPNG(Uint8Array.of(1, 5, 1, 2, 3, 1), 0, 2, 2, 1) // Uint8Array [5, 6, 8, 7]
 * ```
 */
export function unfilterPNG(
	bytes: Uint8Array,
	offset: number,
	rows: number,
	stride: number,
	step: number,
): Uint8Array<ArrayBuffer> {
	if (
		!isSafeInteger(offset) ||
		offset < 0 ||
		!isSafeInteger(rows) ||
		rows < 0 ||
		!isSafeInteger(stride) ||
		stride < 0 ||
		!isSafeInteger(step) ||
		step <= 0
	) {
		throw new ImageError('unfilterPNG requires non-negative integer bounds and positive step.', {
			code: 'ARGUMENT',
			context: { offset, rows, stride, step },
		})
	}
	const output = new Uint8Array(rows * stride)
	for (let row = 0; row < rows; row += 1) {
		const source = offset + row * (stride + 1)
		const filter = bytes[source] ?? 0
		if (!isPNGFilter(filter)) {
			throw new ImageError(`PNG scanline ${row} names invalid filter code ${filter}, past 4.`, {
				code: 'FORMAT',
				context: { row, filter },
			})
		}
		const previous = row > 0 ? output.subarray((row - 1) * stride, row * stride) : undefined
		const reconstructed = unfilterPNGRow(
			filter,
			bytes.subarray(source + 1, source + 1 + stride),
			previous,
			step,
		)
		output.set(reconstructed, row * stride)
	}
	return output
}

/**
 * Reads one sample from an unfiltered PNG scanline as an 8-bit or sub-8-bit value.
 *
 * @param row - Unfiltered scanline buffer
 * @param offset - Byte offset where the row begins
 * @param index - Zero-based sample index within the row
 * @param depth - Bits per sample (`1`, `2`, `4`, `8`, or `16`)
 * @returns Sample value (`0..255` for 8/16-bit, unscaled bit field for sub-8-bit)
 *
 * @example
 * ```ts
 * readPNGSample(Uint8Array.of(0b1101_0010), 0, 1, 2) // 1
 * ```
 */
export function readPNGSample(
	row: Uint8Array,
	offset: number,
	index: number,
	depth: number,
): number {
	if (depth === 16) return row[offset + index * 2] ?? 0
	if (depth === 8) return row[offset + index] ?? 0
	const bit = index * depth
	return ((row[offset + Math.floor(bit / 8)] ?? 0) >> (8 - depth - (bit % 8))) & ((1 << depth) - 1)
}

/**
 * Converts unfiltered PNG scanlines of an image or interlace pass into interleaved RGB24 samples.
 *
 * @param rows - Unfiltered scanlines produced by {@link unfilterPNG}
 * @param columns - Pixel width of the pass or image
 * @param height - Row count of the pass or image
 * @param stride - Byte stride of each unfiltered row
 * @param file - Parsed {@link PNGFile} providing header metadata and palette bytes
 * @returns Interleaved RGB24 sample bytes
 *
 * @example
 * ```ts
 * const pixels = readPNGPixels(unfilteredRows, 1, 1, 1, file)
 * ```
 */
export function readPNGPixels(
	rows: Uint8Array,
	columns: number,
	height: number,
	stride: number,
	file: PNGFile,
): Uint8Array<ArrayBuffer> {
	const { depth, color } = file.header
	const scale = depth < 8 && color === 0 ? (PNG_DEPTH_SCALES[depth] ?? 1) : 1
	const step = PNG_CHANNELS[color] ?? 1
	const pixels = new Uint8Array(columns * height * 3)
	for (let index = 0; index < pixels.length; index += 1) {
		const channel = index % 3
		const pixel = (index - channel) / 3
		const column = pixel % columns
		const start = ((pixel - column) / columns) * stride
		pixels[index] =
			color === 3
				? (file.palette[readPNGSample(rows, start, column, depth) * 3 + channel] ?? 0)
				: color === 0 || color === 4
					? readPNGSample(rows, start, column * step, depth) * scale
					: readPNGSample(rows, start, column * step + channel, depth)
	}
	return pixels
}

/**
 * Encodes a synchronous or asynchronous sequence of RGB24 {@link Raster} strips into a compressed PNG byte stream.
 *
 * @remarks
 * Uses the host Web `CompressionStream('deflate')` pipeline so large raster streams compress
 * incrementally without holding a full uncompressed scanline frame in memory. Throws `ABORT` when
 * `signal` aborts.
 *
 * @param width - Total output image width in pixels
 * @param height - Total output image height in pixels
 * @param strips - Synchronous or asynchronous iterable yielding horizontal RGB24 strips top-to-bottom
 * @param signal - Optional cancellation signal
 * @returns Complete compressed PNG file bytes
 *
 * @example
 * ```ts
 * const png = await encodePNGStream(64, 64, strips)
 * ```
 */
export async function encodePNGStream(
	width: number,
	height: number,
	strips: Iterable<Raster> | AsyncIterable<Raster>,
	signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
	if (signal?.aborted) {
		throw new ImageError('PNG stream encoding was aborted.', {
			code: 'ABORT',
			cause: signal.reason,
		})
	}
	if (
		!isSafeInteger(width) ||
		width <= 0 ||
		width > PNG_DIMENSION_LIMIT ||
		!isSafeInteger(height) ||
		height <= 0 ||
		height > PNG_DIMENSION_LIMIT ||
		width * height * 3 > PNG_SAMPLE_LIMIT
	) {
		throw new ImageError(`Invalid PNG stream dimensions ${String(width)}x${String(height)}.`, {
			code: 'ARGUMENT',
			context: { width, height },
		})
	}
	const stride = width * 3
	const ihdr = new Uint8Array(13)
	const ihdrView = new DataView(ihdr.buffer)
	ihdrView.setUint32(0, width, false)
	ihdrView.setUint32(4, height, false)
	ihdr[8] = 8
	ihdr[9] = 2

	const compressed = new CompressionStream('deflate')
	const writer = compressed.writable.getWriter()
	const readTask = new Response(compressed.readable).arrayBuffer()
	const rowLog: number[] = []

	try {
		for await (const strip of strips) {
			if (signal?.aborted) {
				throw new ImageError('PNG stream encoding was aborted.', {
					code: 'ABORT',
					cause: signal.reason,
				})
			}
			checkRaster(strip)
			if (strip.width !== width) {
				throw new ImageError(
					`PNG strip width ${strip.width} does not match stream width ${width}.`,
					{ code: 'ARGUMENT', context: { stripWidth: strip.width, width } },
				)
			}
			const priorRows = rowLog.reduce((sum, count) => sum + count, 0)
			if (priorRows + strip.height > height) {
				throw new ImageError(
					`PNG strips produced ${priorRows + strip.height} rows, exceeding declared height ${height}.`,
					{ code: 'FORMAT', context: { writtenRows: priorRows + strip.height, height } },
				)
			}
			rowLog.push(strip.height)
			const raw = new Uint8Array(strip.height * (1 + stride))
			for (let row = 0; row < strip.height; row += 1) {
				raw[row * (1 + stride)] = 0
				raw.set(strip.samples.subarray(row * stride, (row + 1) * stride), row * (1 + stride) + 1)
			}
			await writer.write(raw)
		}
		const writtenRows = rowLog.reduce((sum, count) => sum + count, 0)
		if (writtenRows !== height) {
			throw new ImageError(
				`PNG strips produced ${writtenRows} rows, not the declared height ${height}.`,
				{ code: 'ARGUMENT', context: { writtenRows, height } },
			)
		}
		await writer.close()
	} catch (error) {
		await writer.abort(error).catch(() => undefined)
		await readTask.catch(() => undefined)
		throw error
	}
	const idatBody = new Uint8Array(await readTask)
	if (signal?.aborted) {
		throw new ImageError('PNG stream encoding was aborted.', {
			code: 'ABORT',
			cause: signal.reason,
		})
	}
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

/**
 * Computes one eight-sample 1D pass of the `stb_image` 2.32 12-bit fixed-point Loeffler IDCT.
 *
 * @param s0 - Input sample 0
 * @param s1 - Input sample 1
 * @param s2 - Input sample 2
 * @param s3 - Input sample 3
 * @param s4 - Input sample 4
 * @param s5 - Input sample 5
 * @param s6 - Input sample 6
 * @param s7 - Input sample 7
 * @returns Eight transformed fixed-point outputs `[x0, x1, x2, x3, t0, t1, t2, t3]`
 *
 * @example
 * ```ts
 * computeJPEGIDCTPass(1, 0, 0, 0, 0, 0, 0, 0) // [4096, 4096, 4096, 4096, 0, 0, 0, 0]
 * ```
 */
export function computeJPEGIDCTPass(
	s0: number,
	s1: number,
	s2: number,
	s3: number,
	s4: number,
	s5: number,
	s6: number,
	s7: number,
): readonly [number, number, number, number, number, number, number, number] {
	const [c0, c1, c2, c3, c4, c5, c6, c7, c8, c9, c10, c11] = JPEG_IDCT
	const rotated = (s2 + s6) * c0
	const even2 = rotated + s6 * c1
	const even3 = rotated + s2 * c2
	const even0 = (s0 + s4) * 4096
	const even1 = (s0 - s4) * 4096
	const shared = (s7 + s3 + s5 + s1) * c3
	const p1 = shared + (s7 + s1) * c8
	const p2 = shared + (s5 + s3) * c9
	const p3 = (s7 + s3) * c10
	const p4 = (s5 + s1) * c11
	return [
		even0 + even3,
		even1 + even2,
		even1 - even2,
		even0 - even3,
		s7 * c4 + p1 + p3,
		s5 * c5 + p2 + p4,
		s3 * c6 + p2 + p3,
		s1 * c7 + p1 + p4,
	]
}

/**
 * Computes one 8x8 JPEG block's level-shifted `[0..255]` samples through the overflow-safe integer IDCT.
 *
 * @param coefficients - 64 natural-order DCT coefficients
 * @param quantizer - 64 natural-order quantization factors
 * @returns 64 clamped 8-bit spatial samples in row-major order
 *
 * @example
 * ```ts
 * computeJPEGIDCT(new Int16Array(64), new Uint16Array(64).fill(1))[0] // 128
 * ```
 */
export function computeJPEGIDCT(
	coefficients: Int16Array,
	quantizer: Uint16Array | Int32Array,
): Uint8Array<ArrayBuffer> {
	const columns = Array.from({ length: 8 }, (_, column) => {
		const s0 = (coefficients[column] ?? 0) * (quantizer[column] ?? 0)
		const s1 = (coefficients[column + 8] ?? 0) * (quantizer[column + 8] ?? 0)
		const s2 = (coefficients[column + 16] ?? 0) * (quantizer[column + 16] ?? 0)
		const s3 = (coefficients[column + 24] ?? 0) * (quantizer[column + 24] ?? 0)
		const s4 = (coefficients[column + 32] ?? 0) * (quantizer[column + 32] ?? 0)
		const s5 = (coefficients[column + 40] ?? 0) * (quantizer[column + 40] ?? 0)
		const s6 = (coefficients[column + 48] ?? 0) * (quantizer[column + 48] ?? 0)
		const s7 = (coefficients[column + 56] ?? 0) * (quantizer[column + 56] ?? 0)
		if (s1 === 0 && s2 === 0 && s3 === 0 && s4 === 0 && s5 === 0 && s6 === 0 && s7 === 0) {
			const dc = s0 * 4
			return [dc, dc, dc, dc, dc, dc, dc, dc] as const
		}
		const [x0, x1, x2, x3, t0, t1, t2, t3] = computeJPEGIDCTPass(s0, s1, s2, s3, s4, s5, s6, s7)
		return [
			Math.floor((x0 + 512 + t3) / 1024),
			Math.floor((x1 + 512 + t2) / 1024),
			Math.floor((x2 + 512 + t1) / 1024),
			Math.floor((x3 + 512 + t0) / 1024),
			Math.floor((x3 + 512 - t0) / 1024),
			Math.floor((x2 + 512 - t1) / 1024),
			Math.floor((x1 + 512 - t2) / 1024),
			Math.floor((x0 + 512 - t3) / 1024),
		] as const
	})
	const samples = new Uint8ClampedArray(64)
	const bias = 65_536 + 128 * 131_072
	for (let row = 0; row < 8; row += 1) {
		const base = row * 8
		const [x0, x1, x2, x3, t0, t1, t2, t3] = computeJPEGIDCTPass(
			columns[0]?.[row] ?? 0,
			columns[1]?.[row] ?? 0,
			columns[2]?.[row] ?? 0,
			columns[3]?.[row] ?? 0,
			columns[4]?.[row] ?? 0,
			columns[5]?.[row] ?? 0,
			columns[6]?.[row] ?? 0,
			columns[7]?.[row] ?? 0,
		)
		samples[base] = Math.floor((x0 + bias + t3) / 131_072)
		samples[base + 1] = Math.floor((x1 + bias + t2) / 131_072)
		samples[base + 2] = Math.floor((x2 + bias + t1) / 131_072)
		samples[base + 3] = Math.floor((x3 + bias + t0) / 131_072)
		samples[base + 4] = Math.floor((x3 + bias - t0) / 131_072)
		samples[base + 5] = Math.floor((x2 + bias - t1) / 131_072)
		samples[base + 6] = Math.floor((x1 + bias - t2) / 131_072)
		samples[base + 7] = Math.floor((x0 + bias - t3) / 131_072)
	}
	return new Uint8Array(samples.buffer)
}

/**
 * Validates that a {@link Raster} carries positive integer dimensions and matching RGB24 sample length.
 *
 * @param raster - Raster to validate
 *
 * @example
 * ```ts
 * checkRaster({ width: 1, height: 1, samples: Uint8Array.of(0, 0, 0) })
 * ```
 */
export function checkRaster(raster: Raster): void {
	if (!isRaster(raster)) {
		throw new ImageError(
			'Invalid Raster: width and height must be positive safe integers and samples must hold width * height * 3 bytes.',
			{ code: 'ARGUMENT' },
		)
	}
}

/**
 * Computes the fixed-point Catmull-Rom bicubic resampling kernel along one axis.
 *
 * @param input - Source length in pixels
 * @param output - Target length in pixels
 * @returns Precomputed {@link ResampleKernel}
 *
 * @example
 * ```ts
 * computeBicubicWeights(4, 2).weights.subarray(0, 4) // Int32Array [1923834, 1923834, 502623, -155987]
 * ```
 */
export function computeBicubicWeights(input: number, output: number): ResampleKernel {
	if (!isSafeInteger(input) || input <= 0 || !isSafeInteger(output) || output <= 0) {
		throw new ImageError(
			`Resampling lengths must be positive integers; received input=${String(input)}, output=${String(output)}.`,
			{ code: 'ARGUMENT', context: { input, output } },
		)
	}
	const scale = input / output
	const filterscale = Math.max(1, scale)
	const support = 2 * filterscale
	const size = Math.ceil(support) * 2 + 1
	const bounds = new Int32Array(output * 2)
	const weights = new Int32Array(output * size)
	for (let index = 0; index < output; index += 1) {
		const center = (index + 0.5) * scale
		const first = Math.max(0, Math.trunc(center - support + 0.5))
		const count = Math.min(input, Math.trunc(center + support + 0.5)) - first
		const raw = Array.from({ length: count }, (_, position) => {
			const distance = Math.abs((position + first - center + 0.5) * (1 / filterscale))
			return distance < 1
				? (1.5 * distance - 2.5) * distance * distance + 1
				: distance < 2
					? (((distance - 5) * distance + 8) * distance - 4) * -0.5
					: 0
		})
		const total = raw.reduce((sum, weight) => sum + weight, 0)
		bounds[index * 2] = first
		bounds[index * 2 + 1] = count
		for (let position = 0; position < count; position += 1) {
			const weight = total === 0 ? (raw[position] ?? 0) : (raw[position] ?? 0) / total
			weights[index * size + position] = Math.trunc(
				weight * 2 ** RESAMPLE_PRECISION + (weight < 0 ? -0.5 : 0.5),
			)
		}
	}
	return { size, bounds, weights }
}

/**
 * Computes one clamped 8-bit resampled value from source samples and fixed-point kernel weights.
 *
 * @param samples - Source sample buffer
 * @param start - Starting index in `samples`
 * @param step - Stride between consecutive samples
 * @param weights - Fixed-point kernel weight array
 * @param offset - Starting index in `weights`
 * @param count - Number of weighted source samples to sum
 * @returns Clamped 8-bit output sample (`0..255`)
 *
 * @example
 * ```ts
 * computeResampleValue(Uint8Array.of(10, 20), 0, 1, Int32Array.of(2 ** 21, 2 ** 21), 0, 2) // 15
 * ```
 */
export function computeResampleValue(
	samples: Uint8Array,
	start: number,
	step: number,
	weights: Int32Array,
	offset: number,
	count: number,
): number {
	let total = 2 ** (RESAMPLE_PRECISION - 1)
	for (let index = 0; index < count; index += 1) {
		total += (samples[start + index * step] ?? 0) * (weights[offset + index] ?? 0)
	}
	return Math.min(255, Math.max(0, total >> RESAMPLE_PRECISION))
}

/**
 * Resizes a {@link Raster} using separable 22-bit fixed-point Catmull-Rom bicubic resampling.
 *
 * @param raster - Source RGB24 raster
 * @param width - Target width in pixels
 * @param height - Target height in pixels
 * @returns Resized RGB24 {@link Raster}
 *
 * @example
 * ```ts
 * const resized = resizeRasterBicubic(raster, 32, 32)
 * ```
 */
export function resizeRasterBicubic(
	raster: Raster,
	width: number,
	height: number,
): Raster<ArrayBuffer> {
	checkRaster(raster)
	if (!isSafeInteger(width) || width <= 0 || !isSafeInteger(height) || height <= 0) {
		throw new ImageError(
			`Target resize dimensions must be positive integers; received ${String(width)}x${String(height)}.`,
			{ code: 'ARGUMENT', context: { width, height } },
		)
	}
	if (width === raster.width && height === raster.height) {
		const copy = new Uint8Array(raster.samples.length)
		copy.set(raster.samples)
		return { width, height, samples: copy }
	}
	if (width > RESAMPLE_LIMIT || height > RESAMPLE_LIMIT) {
		throw new ImageError(
			`Target resize dimensions ${width}x${height} exceed RESAMPLE_LIMIT (${RESAMPLE_LIMIT}).`,
			{ code: 'LIMIT', context: { width, height, limit: RESAMPLE_LIMIT } },
		)
	}
	const horizontalSamples = new Uint8Array(width * raster.height * 3)
	if (width === raster.width) {
		horizontalSamples.set(raster.samples)
	} else {
		const xKernel = computeBicubicWeights(raster.width, width)
		for (let index = 0; index < horizontalSamples.length; index += 1) {
			const channel = index % 3
			const pixel = (index - channel) / 3
			const column = pixel % width
			const row = (pixel - column) / width
			horizontalSamples[index] = computeResampleValue(
				raster.samples,
				(row * raster.width + (xKernel.bounds[column * 2] ?? 0)) * 3 + channel,
				3,
				xKernel.weights,
				column * xKernel.size,
				xKernel.bounds[column * 2 + 1] ?? 0,
			)
		}
	}
	if (height === raster.height) return { width, height, samples: horizontalSamples }
	const yKernel = computeBicubicWeights(raster.height, height)
	const stride = width * 3
	const out = new Uint8Array(stride * height)
	for (let index = 0; index < out.length; index += 1) {
		const element = index % stride
		const row = (index - element) / stride
		out[index] = computeResampleValue(
			horizontalSamples,
			(yKernel.bounds[row * 2] ?? 0) * stride + element,
			stride,
			yKernel.weights,
			row * yKernel.size,
			yKernel.bounds[row * 2 + 1] ?? 0,
		)
	}
	return { width, height, samples: out }
}

/**
 * Resizes a {@link Raster} using a continuous box-area average filter.
 *
 * @param raster - Source RGB24 raster
 * @param width - Target width in pixels
 * @param height - Target height in pixels
 * @returns Resized RGB24 {@link Raster}
 *
 * @example
 * ```ts
 * const resized = resizeRasterArea(raster, 32, 32)
 * ```
 */
export function resizeRasterArea(
	raster: Raster,
	width: number,
	height: number,
): Raster<ArrayBuffer> {
	checkRaster(raster)
	if (!isSafeInteger(width) || width <= 0 || !isSafeInteger(height) || height <= 0) {
		throw new ImageError(
			`Target resize dimensions must be positive integers; received ${String(width)}x${String(height)}.`,
			{ code: 'ARGUMENT', context: { width, height } },
		)
	}
	if (width === raster.width && height === raster.height) {
		const copy = new Uint8Array(raster.samples.length)
		copy.set(raster.samples)
		return { width, height, samples: copy }
	}
	if (width > RESAMPLE_LIMIT || height > RESAMPLE_LIMIT) {
		throw new ImageError(
			`Target resize dimensions ${width}x${height} exceed RESAMPLE_LIMIT (${RESAMPLE_LIMIT}).`,
			{ code: 'LIMIT', context: { width, height, limit: RESAMPLE_LIMIT } },
		)
	}
	const scaleX = raster.width / width
	const scaleY = raster.height / height
	const output = new Uint8Array(width * height * 3)
	for (let index = 0; index < output.length; index += 1) {
		const channel = index % 3
		const pixel = (index - channel) / 3
		const dstX = pixel % width
		const dstY = (pixel - dstX) / width
		const x0 = dstX * scaleX
		const x1 = (dstX + 1) * scaleX
		const y0 = dstY * scaleY
		const y1 = (dstY + 1) * scaleY
		const startX = Math.max(0, Math.floor(x0))
		const endX = Math.min(raster.width - 1, Math.floor(Math.max(x0, x1 - 1e-12)))
		const startY = Math.max(0, Math.floor(y0))
		const endY = Math.min(raster.height - 1, Math.floor(Math.max(y0, y1 - 1e-12)))
		let weighted = 0
		let area = 0
		for (let srcY = startY; srcY <= endY; srcY += 1) {
			const overlapY = Math.min(srcY + 1, y1) - Math.max(srcY, y0)
			const wy = overlapY > 0 ? overlapY : 1
			const rowOffset = srcY * raster.width * 3 + channel
			for (let srcX = startX; srcX <= endX; srcX += 1) {
				const overlapX = Math.min(srcX + 1, x1) - Math.max(srcX, x0)
				const wx = overlapX > 0 ? overlapX : 1
				const weight = wx * wy
				weighted += (raster.samples[rowOffset + srcX * 3] ?? 0) * weight
				area += weight
			}
		}
		output[index] = area > 0 ? Math.min(255, Math.max(0, Math.round(weighted / area))) : 0
	}
	return { width, height, samples: output }
}

/**
 * Downscales a {@link Raster} by an exact integer block factor, averaging partial edge blocks by their true area.
 *
 * @param raster - Source RGB24 raster
 * @param factor - Positive integer shrink factor
 * @returns Downscaled RGB24 {@link Raster}
 *
 * @example
 * ```ts
 * const thumbnail = shrinkRaster(raster, 2)
 * ```
 */
export function shrinkRaster(raster: Raster, factor: number): Raster<ArrayBuffer> {
	checkRaster(raster)
	if (!isSafeInteger(factor) || factor <= 0) {
		throw new ImageError(`Shrink factor must be a positive integer; received ${String(factor)}.`, {
			code: 'ARGUMENT',
			context: { factor },
		})
	}
	if (factor === 1) {
		const copy = new Uint8Array(raster.samples.length)
		copy.set(raster.samples)
		return { width: raster.width, height: raster.height, samples: copy }
	}
	const width = Math.max(1, Math.ceil(raster.width / factor))
	const height = Math.max(1, Math.ceil(raster.height / factor))
	const samples = new Uint8Array(width * height * 3)
	for (let index = 0; index < samples.length; index += 1) {
		const channel = index % 3
		const pixel = (index - channel) / 3
		const dstX = pixel % width
		const dstY = (pixel - dstX) / width
		const startX = dstX * factor
		const startY = dstY * factor
		const cols = Math.min(factor, raster.width - startX)
		const rows = Math.min(factor, raster.height - startY)
		let sum = 0
		for (let dy = 0; dy < rows; dy += 1) {
			const rowOffset = (startY + dy) * raster.width * 3 + channel
			for (let dx = 0; dx < cols; dx += 1) {
				sum += raster.samples[rowOffset + (startX + dx) * 3] ?? 0
			}
		}
		samples[index] = Math.round(sum / (rows * cols))
	}
	return { width, height, samples }
}

/**
 * Extracts a rectangular sub-region from a {@link Raster} without mutating the source buffer.
 *
 * @param raster - Source RGB24 raster
 * @param region - Crop bounds within the source raster
 * @returns Cropped RGB24 {@link Raster}
 *
 * @example
 * ```ts
 * const cropped = cropRaster(raster, { x: 0, y: 0, width: 8, height: 8 })
 * ```
 */
export function cropRaster(raster: Raster, region: ImageRegion): Raster<ArrayBuffer> {
	checkRaster(raster)
	if (!isImageRegion(region)) {
		throw new ImageError('Crop region must satisfy ImageRegion.', { code: 'ARGUMENT' })
	}
	if (region.x + region.width > raster.width || region.y + region.height > raster.height) {
		throw new ImageError(
			`Crop region (${region.x},${region.y} ${region.width}x${region.height}) exceeds ${raster.width}x${raster.height}.`,
			{ code: 'ARGUMENT', context: { width: raster.width, height: raster.height, region } },
		)
	}
	const stride = region.width * 3
	const samples = new Uint8Array(region.height * stride)
	for (let row = 0; row < region.height; row += 1) {
		const sourceStart = ((region.y + row) * raster.width + region.x) * 3
		samples.set(raster.samples.subarray(sourceStart, sourceStart + stride), row * stride)
	}
	return { width: region.width, height: region.height, samples }
}

/**
 * Composites one or more positioned {@link RasterLayer} entries onto a fresh RGB24 canvas.
 *
 * @param options - Output canvas dimensions, layers, optional background color, and optional limits
 * @returns Composited RGB24 {@link Raster}
 *
 * @example
 * ```ts
 * const sheet = composeRasters({ width: 64, height: 64, layers: [], background: [128, 128, 128] })
 * ```
 */
export function composeRasters(options: RasterComposeOptions): Raster<ArrayBuffer> {
	if (!isRasterComposeOptions(options)) {
		throw new ImageError('composeRasters requires valid RasterComposeOptions.', {
			code: 'ARGUMENT',
		})
	}
	const { width, height, layers, limits } = options
	const background = options.background ?? ([0, 0, 0] as const)
	const pixels = width * height
	const rgbBytes = pixels * 3
	if (!Number.isSafeInteger(rgbBytes)) {
		throw new ImageError(`Canvas dimensions ${width}x${height} overflow safe byte length.`, {
			code: 'LIMIT',
			context: { width, height },
		})
	}
	if (limits !== undefined) {
		if (
			(limits.side !== undefined && (width > limits.side || height > limits.side)) ||
			(limits.pixels !== undefined && pixels > limits.pixels) ||
			(limits.bytes !== undefined && rgbBytes > limits.bytes)
		) {
			throw new ImageError(
				`Canvas dimensions ${width}x${height} exceed the configured ImageLimits budget.`,
				{ code: 'LIMIT', context: { width, height, limits } },
			)
		}
	}
	const samples = new Uint8Array(rgbBytes)
	for (let index = 0; index < rgbBytes; index += 1) {
		const channel = index % 3
		const pixel = (index - channel) / 3
		const x = pixel % width
		const y = (pixel - x) / width
		let sample = background[channel] ?? 0
		for (let layerIndex = layers.length - 1; layerIndex >= 0; layerIndex -= 1) {
			const layer = layers[layerIndex]
			if (
				layer !== undefined &&
				x >= layer.x &&
				x < layer.x + layer.raster.width &&
				y >= layer.y &&
				y < layer.y + layer.raster.height
			) {
				const localX = x - layer.x
				const localY = y - layer.y
				sample = layer.raster.samples[(localY * layer.raster.width + localX) * 3 + channel] ?? 0
				break
			}
		}
		samples[index] = sample
	}
	return { width, height, samples }
}
