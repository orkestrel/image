import type {
	CRC32Handler,
	ImageDimensions,
	ImageFormat,
	ImageLimits,
	ImageMIME,
	ImageRegion,
	IntegralRasterInterface,
	JPEGComponent,
	JPEGFrame,
	LayoutBlock,
	LayoutSegmentOptions,
	PNGChunk,
	PNGDecoderOptions,
	PNGFile,
	PNGFilter,
	PNGHeader,
	PNGRasterOptions,
	Raster,
	RasterComposeOptions,
	RasterHeadPolarity,
	ResampleKernel,
	RGBColor,
	SauvolaOptions,
} from './types.js'
import { encodeHex } from '@orkestrel/codec'
import {
	isFiniteNumber,
	isFunction,
	isObject,
	isSafeInteger,
	isUint8Array,
} from '@orkestrel/contract'
import {
	CRC32_TABLES,
	GIF87A_SIGNATURE,
	GIF89A_SIGNATURE,
	IMAGE_MIMES,
	JPEG_ARITHMETIC,
	JPEG_IDCT,
	JPEG_LOSSLESS,
	JPEG_MARKERS,
	JPEG_SAMPLE_LIMIT,
	JPEG_SIGNATURE,
	PNG_ADAM7,
	PNG_CHANNELS,
	PNG_DEPTH_SCALES,
	PNG_DIMENSION_LIMIT,
	PNG_SAMPLE_LIMIT,
	PNG_SIGNATURE,
	RASTER_HEAD_CHANNELS,
	RASTER_HEAD_EXPONENT,
	RASTER_HEAD_SLICE,
	RESAMPLE_LIMIT,
	RESAMPLE_PRECISION,
	WEBP_FORMAT_SIGNATURE,
	WEBP_RIFF_SIGNATURE,
	ZLIB_ADLER_BASE,
} from './constants.js'
import { DeflateEncoder } from './DeflateEncoder.js'
import { ImageError } from './errors.js'
import {
	isImageLimits,
	isImageRegion,
	isPNGDecoderOptions,
	isPNGFile,
	isPNGFilter,
	isPNGHeader,
	isPNGRasterOptions,
	isRaster,
	isRasterCodebook,
	isRasterComposeOptions,
	isRasterHeadLabels,
	isRasterHeadPolarity,
	isRGBColor,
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
	let offset = 12
	let foundTag = ''
	let width = 0
	let height = 0
	for (let step = 0; step <= bytes.length; step += 1) {
		if (offset + 8 > bytes.length) break
		const chunkTag = String.fromCharCode(
			bytes[offset] ?? 0,
			bytes[offset + 1] ?? 0,
			bytes[offset + 2] ?? 0,
			bytes[offset + 3] ?? 0,
		)
		const chunkSize = view.getUint32(offset + 4, true)
		const body = offset + 8
		if (chunkTag === 'VP8 ') {
			foundTag = chunkTag
			if (
				body + 10 <= bytes.length &&
				bytes[body + 3] === 0x9d &&
				bytes[body + 4] === 0x01 &&
				bytes[body + 5] === 0x2a
			) {
				width = view.getUint16(body + 6, true) & 0x3fff
				height = view.getUint16(body + 8, true) & 0x3fff
			}
			break
		}
		if (chunkTag === 'VP8L') {
			foundTag = chunkTag
			if (body + 5 <= bytes.length && bytes[body] === 0x2f) {
				const packed = view.getUint32(body + 1, true)
				width = (packed & 0x3fff) + 1
				height = ((packed >>> 14) & 0x3fff) + 1
			}
			break
		}
		if (chunkTag === 'VP8X') {
			foundTag = chunkTag
			if (body + 10 <= bytes.length) {
				width =
					((bytes[body + 4] ?? 0) |
						((bytes[body + 5] ?? 0) << 8) |
						((bytes[body + 6] ?? 0) << 16)) +
					1
				height =
					((bytes[body + 7] ?? 0) |
						((bytes[body + 8] ?? 0) << 8) |
						((bytes[body + 9] ?? 0) << 16)) +
					1
			}
			break
		}
		const nextOffset = body + chunkSize + (chunkSize & 1)
		if (nextOffset <= offset) break
		offset = nextOffset
	}
	if (width <= 0 || height <= 0) {
		throw new ImageError(
			`The WebP ${foundTag || 'RIFF'} header is malformed or truncated (${bytes.length} bytes).`,
			{ code: 'FORMAT', context: { chunkTag: foundTag || 'RIFF', length: bytes.length } },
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
	const tables = CRC32_TABLES
	const len = bytes.length
	const initial = (seed ^ 0xffff_ffff) >>> 0
	if (len < 128) {
		let crc = initial
		for (let index = 0; index < len; index += 1) {
			crc = ((tables[(crc ^ (bytes[index] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8)) >>> 0
		}
		return (crc ^ 0xffff_ffff) >>> 0
	}
	const mainEnd = len & ~3
	if (len >= 1024) {
		const local = new Uint32Array(1024)
		for (let i = 0; i < 1024; i += 1) local[i] = tables[i] ?? 0
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
		let crc = initial
		for (let index = 0; index < mainEnd; index += 4) {
			const c = (crc ^ view.getUint32(index, true)) >>> 0
			crc =
				((local[768 + (c & 0xff)] ?? 0) ^
					(local[512 + ((c >>> 8) & 0xff)] ?? 0) ^
					(local[256 + ((c >>> 16) & 0xff)] ?? 0) ^
					(local[c >>> 24] ?? 0)) >>>
				0
		}
		let finalCrc = crc
		for (let index = mainEnd; index < len; index += 1) {
			finalCrc = ((local[(finalCrc ^ (bytes[index] ?? 0)) & 0xff] ?? 0) ^ (finalCrc >>> 8)) >>> 0
		}
		return (finalCrc ^ 0xffff_ffff) >>> 0
	}
	let crc = initial
	for (let index = 0; index < mainEnd; index += 4) {
		const c =
			(crc ^
				((bytes[index] ?? 0) |
					((bytes[index + 1] ?? 0) << 8) |
					((bytes[index + 2] ?? 0) << 16) |
					((bytes[index + 3] ?? 0) << 24))) >>>
			0
		crc =
			((tables[768 + (c & 0xff)] ?? 0) ^
				(tables[512 + ((c >>> 8) & 0xff)] ?? 0) ^
				(tables[256 + ((c >>> 16) & 0xff)] ?? 0) ^
				(tables[c >>> 24] ?? 0)) >>>
			0
	}
	let finalCrc = crc
	for (let index = mainEnd; index < len; index += 1) {
		finalCrc = ((tables[(finalCrc ^ (bytes[index] ?? 0)) & 0xff] ?? 0) ^ (finalCrc >>> 8)) >>> 0
	}
	return (finalCrc ^ 0xffff_ffff) >>> 0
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
	const base = ZLIB_ADLER_BASE
	const len = bytes.length
	let s1 = 1
	let s2 = 0
	for (let offset = 0; offset < len; offset += 5552) {
		const end = Math.min(offset + 5552, len)
		for (let index = offset; index < end; index += 1) {
			s1 += bytes[index] ?? 0
			s2 += s1
		}
		s1 %= base
		s2 %= base
	}
	return ((s2 << 16) | s1) >>> 0
}

/**
 * Assembles one length-prefixed, CRC-32-terminated PNG chunk from its four-character tag and body bytes.
 *
 * @param tag - Four-character ASCII chunk identifier
 * @param body - Chunk body bytes
 * @param crc - Optional CRC-32 calculator over chunk tag and body bytes. Default: `computeCRC32`
 * @returns Complete framed PNG chunk bytes
 *
 * @example
 * ```ts
 * buildPNGChunk('IEND', new Uint8Array(0)).length // 12
 * ```
 */
export function buildPNGChunk(
	tag: string,
	body: Uint8Array,
	crc: CRC32Handler = computeCRC32,
): Uint8Array<ArrayBuffer> {
	if (!isFunction(crc)) {
		throw new ImageError('buildPNGChunk crc handler must be a function.', { code: 'ARGUMENT' })
	}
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
	const checksum = crc(chunk.subarray(4, 8 + body.length)) >>> 0
	view.setUint32(8 + body.length, checksum, false)
	return chunk
}

/**
 * Walks every chunk of a PNG byte sequence, verifying framing, CRC-32 checksums, and `IEND` termination.
 *
 * @param bytes - PNG file bytes
 * @param crc - Optional CRC-32 calculator over chunk tag and body bytes. Default: `computeCRC32`
 * @returns Ordered list of verified {@link PNGChunk} records
 *
 * @example
 * ```ts
 * const chunks = scanPNGChunks(pngBytes)
 * ```
 */
export function scanPNGChunks(
	bytes: Uint8Array,
	crc: CRC32Handler = computeCRC32,
): readonly PNGChunk[] {
	if (!isFunction(crc)) {
		throw new ImageError('scanPNGChunks crc handler must be a function.', { code: 'ARGUMENT' })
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
		const actual = crc(bytes.subarray(offset + 4, offset + 8 + length)) >>> 0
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
 * Parses a PNG byte sequence into its header, RGB palette, optional `tRNS` transparency bytes, joined `IDAT` stream, and zlib wrap flag.
 *
 * @remarks
 * When `options.checksum` is `true` (default), verifies chunk CRC-32 values. When `options.strict`
 * is `true` (default), enforces W3C chunk ordering, consecutive `IDAT` chunks, exact `IEND` at EOF,
 * and standard zlib framing; when `false`, admits Apple `CgBI` raw-deflate streams, non-consecutive
 * `IDAT` chunks, multi-`PLTE` overlays, and bare `IEND`.
 *
 * @param bytes - PNG file bytes
 * @param options - Optional checksum, strictness, background, and header limit settings
 * @param crc - Optional CRC-32 calculator over chunk tag and body bytes. Default: `computeCRC32`
 * @returns Parsed {@link PNGFile}
 *
 * @example
 * ```ts
 * const file = readPNGFile(pngBytes, { checksum: false, strict: false })
 * ```
 */
export function readPNGFile(
	bytes: Uint8Array,
	options?: PNGDecoderOptions,
	crc: CRC32Handler = computeCRC32,
): PNGFile {
	if (!isUint8Array(bytes)) {
		throw new ImageError('readPNGFile requires a Uint8Array input.', { code: 'ARGUMENT' })
	}
	if (options !== undefined && !isPNGDecoderOptions(options)) {
		throw new ImageError('readPNGFile options must satisfy PNGDecoderOptions.', {
			code: 'ARGUMENT',
		})
	}
	if (!isFunction(crc)) {
		throw new ImageError('readPNGFile crc handler must be a function.', { code: 'ARGUMENT' })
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
			const expectedCrc = hasCrc ? view.getUint32(bodyStart + length, false) : 0
			if (checksum) {
				const actual = crc(bytes.subarray(offset + 4, bodyStart + length)) >>> 0
				if (actual !== expectedCrc) {
					throw new ImageError(
						`PNG chunk "IEND" CRC-32 mismatch: expected 0x${expectedCrc.toString(16)}, computed 0x${actual.toString(16)}.`,
						{ code: 'FORMAT', context: { tag, offset, expected: expectedCrc, actual } },
					)
				}
			}
			if (strict && offset + 12 + length !== bytes.length) {
				throw new ImageError(
					`PNG stream contains ${bytes.length - (offset + 12 + length)} trailing bytes after IEND.`,
					{ code: 'FORMAT', context: { offset: offset + 12 + length, length: bytes.length } },
				)
			}
			chunks.push({ tag, offset: bodyStart, length, crc: expectedCrc })
			break
		}
		if (length > 0x7fff_ffff || offset + 12 + length > bytes.length) {
			throw new ImageError(
				`PNG chunk "${tag}" at byte ${offset} holds ${length} bytes and runs past ${bytes.length} bytes.`,
				{ code: 'FORMAT', context: { tag, offset, length } },
			)
		}
		const expectedCrc = view.getUint32(bodyStart + length, false)
		if (checksum) {
			const actual = crc(bytes.subarray(offset + 4, bodyStart + length)) >>> 0
			if (actual !== expectedCrc) {
				throw new ImageError(
					`PNG chunk "${tag}" CRC-32 mismatch: expected 0x${expectedCrc.toString(16)}, computed 0x${actual.toString(16)}.`,
					{ code: 'FORMAT', context: { tag, offset, expected: expectedCrc, actual } },
				)
			}
		}
		chunks.push({ tag, offset: bodyStart, length, crc: expectedCrc })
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
	const ordered = hasCgBI ? chunks.filter((chunk) => chunk.tag !== 'CgBI') : chunks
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
	const entriesBefore = new Float64Array(ordered.length)
	let firstData = -1
	let firstIDAT = -1
	let lastIDAT = -1
	let paletteCount = 0
	let latestPalette = 0
	let idatCount = 0
	let streamLength = 0
	for (let index = 0; index < ordered.length; index += 1) {
		entriesBefore[index] = latestPalette
		const chunk = ordered[index]
		if (chunk === undefined) continue
		if (chunk.tag === 'PLTE') {
			paletteCount += 1
			latestPalette = chunk.length / 3
		} else if (chunk.tag === 'IDAT') {
			if (firstIDAT === -1) firstIDAT = index
			if (firstData === -1 && chunk.length > 0) firstData = index
			lastIDAT = index
			idatCount += 1
			streamLength += chunk.length
		}
	}
	const foundFirstData = firstData
	const foundFirstIDAT = firstIDAT
	const foundLastIDAT = lastIDAT
	const foundPaletteCount = paletteCount
	const faults: string[] = []
	for (let index = 0; index < ordered.length; index += 1) {
		const chunk = ordered[index]
		if (chunk === undefined) continue
		const paletteEntries = entriesBefore[index] ?? 0
		const tag = chunk.tag
		if (tag === 'IHDR') {
			if (index !== 0) faults.push(`a second IHDR chunk at byte ${chunk.offset}`)
		} else if (tag === 'PLTE') {
			const invalidLen =
				chunk.length > 768 || chunk.length % 3 !== 0 || (strict && chunk.length === 0)
			if (invalidLen) {
				faults.push(`a PLTE chunk of ${chunk.length} bytes, not a valid multiple of 3 up to 768`)
			} else if (strict && foundPaletteCount > 1) {
				faults.push('multiple PLTE chunks in strict mode')
			} else if (strict && foundFirstIDAT !== -1 && index > foundFirstIDAT) {
				faults.push('a PLTE chunk after IDAT')
			} else if (strict && (header.color === 0 || header.color === 4)) {
				faults.push(`a PLTE chunk for grayscale colour type ${header.color}`)
			}
		} else if (tag === 'tRNS') {
			if (foundFirstData !== -1 && index > foundFirstData) {
				faults.push('a tRNS chunk after image data')
			} else if (indexed) {
				if (paletteEntries === 0) {
					faults.push('a tRNS chunk before PLTE')
				} else if (chunk.length > paletteEntries) {
					faults.push(
						`a tRNS chunk of ${chunk.length} values for ${paletteEntries} palette entries`,
					)
				}
			} else if (channels % 2 === 0) {
				faults.push('a tRNS chunk beside an alpha channel')
			} else if (chunk.length !== channels * 2) {
				faults.push(`a tRNS chunk of ${chunk.length} bytes for ${channels} channels`)
			}
		} else if (tag === 'IDAT') {
			if (indexed && paletteEntries === 0) {
				faults.push('palette image data before any PLTE entry')
			} else if (chunk.length > PNG_SAMPLE_LIMIT) {
				faults.push(`an IDAT chunk of ${chunk.length} bytes past ${PNG_SAMPLE_LIMIT}`)
			}
		} else if (tag === 'IEND') {
			if (foundFirstData === -1) faults.push('no IDAT chunk holding image data')
		} else if (strict && foundFirstIDAT !== -1 && index > foundFirstIDAT && index < foundLastIDAT) {
			faults.push(`non-consecutive IDAT chunks interrupted by "${tag}"`)
		} else if ((tag.charCodeAt(0) & 32) === 0) {
			faults.push(`unknown critical chunk "${tag}"`)
		}
	}
	if (faults.length > 0) {
		throw new ImageError(`The PNG file chunks are refused: ${faults.join('; ')}.`, {
			code: 'FORMAT',
			context: { faults },
		})
	}
	const palette = new Uint8Array(768)
	if (foundPaletteCount > 0) {
		for (let index = 0; index < ordered.length; index += 1) {
			const chunk = ordered[index]
			if (chunk !== undefined && chunk.tag === 'PLTE' && chunk.length > 0) {
				palette.set(bytes.subarray(chunk.offset, chunk.offset + chunk.length), 0)
			}
		}
	}
	const trnsChunk = ordered.findLast((chunk) => chunk.tag === 'tRNS')
	const transparency =
		trnsChunk !== undefined
			? new Uint8Array(bytes.subarray(trnsChunk.offset, trnsChunk.offset + trnsChunk.length))
			: undefined
	if (limits?.bytes !== undefined && streamLength > limits.bytes) {
		throw new ImageError(
			`PNG IDAT stream (${streamLength} bytes) exceeds limits.bytes (${limits.bytes}).`,
			{ code: 'LIMIT', context: { streamLength, limit: limits.bytes } },
		)
	}
	const singlePart = idatCount === 1 && foundFirstIDAT !== -1 ? ordered[foundFirstIDAT] : undefined
	if (singlePart !== undefined) {
		return {
			header,
			palette,
			stream: new Uint8Array(
				bytes.subarray(singlePart.offset, singlePart.offset + singlePart.length),
			),
			wrapped: !hasCgBI,
			...(transparency !== undefined ? { transparency } : {}),
		}
	}
	const stream = new Uint8Array(streamLength)
	let written = 0
	for (let index = 0; index < ordered.length; index += 1) {
		const part = ordered[index]
		if (part !== undefined && part.tag === 'IDAT') {
			stream.set(bytes.subarray(part.offset, part.offset + part.length), written)
			written += part.length
		}
	}
	return {
		header,
		palette,
		stream,
		wrapped: !hasCgBI,
		...(transparency !== undefined ? { transparency } : {}),
	}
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
	const rowSpan = stride + 1
	for (let row = 0; row < rows; row += 1) {
		const source = offset + row * rowSpan
		const filter = bytes[source] ?? 0
		if (!isPNGFilter(filter)) {
			throw new ImageError(`PNG scanline ${row} names invalid filter code ${filter}, past 4.`, {
				code: 'FORMAT',
				context: { row, filter },
			})
		}
		const srcStart = source + 1
		const dstStart = row * stride
		if (filter === 0) {
			output.set(bytes.subarray(srcStart, srcStart + stride), dstStart)
		} else if (filter === 1) {
			const headEnd = Math.min(step, stride)
			for (let index = 0; index < headEnd; index += 1) {
				output[dstStart + index] = bytes[srcStart + index] ?? 0
			}
			for (let index = step; index < stride; index += 1) {
				output[dstStart + index] =
					((bytes[srcStart + index] ?? 0) + (output[dstStart + index - step] ?? 0)) & 255
			}
		} else if (filter === 2) {
			if (row === 0) {
				output.set(bytes.subarray(srcStart, srcStart + stride), dstStart)
			} else {
				const prevStart = dstStart - stride
				for (let index = 0; index < stride; index += 1) {
					output[dstStart + index] =
						((bytes[srcStart + index] ?? 0) + (output[prevStart + index] ?? 0)) & 255
				}
			}
		} else if (filter === 3) {
			if (row === 0) {
				const headEnd = Math.min(step, stride)
				for (let index = 0; index < headEnd; index += 1) {
					output[dstStart + index] = bytes[srcStart + index] ?? 0
				}
				for (let index = step; index < stride; index += 1) {
					output[dstStart + index] =
						((bytes[srcStart + index] ?? 0) + ((output[dstStart + index - step] ?? 0) >> 1)) & 255
				}
			} else {
				const prevStart = dstStart - stride
				const headEnd = Math.min(step, stride)
				for (let index = 0; index < headEnd; index += 1) {
					output[dstStart + index] =
						((bytes[srcStart + index] ?? 0) + ((output[prevStart + index] ?? 0) >> 1)) & 255
				}
				for (let index = step; index < stride; index += 1) {
					const left = output[dstStart + index - step] ?? 0
					const up = output[prevStart + index] ?? 0
					output[dstStart + index] = ((bytes[srcStart + index] ?? 0) + ((left + up) >> 1)) & 255
				}
			}
		} else if (row === 0) {
			const headEnd = Math.min(step, stride)
			for (let index = 0; index < headEnd; index += 1) {
				output[dstStart + index] = bytes[srcStart + index] ?? 0
			}
			for (let index = step; index < stride; index += 1) {
				output[dstStart + index] =
					((bytes[srcStart + index] ?? 0) + (output[dstStart + index - step] ?? 0)) & 255
			}
		} else {
			const prevStart = dstStart - stride
			const headEnd = Math.min(step, stride)
			for (let index = 0; index < headEnd; index += 1) {
				output[dstStart + index] =
					((bytes[srcStart + index] ?? 0) + (output[prevStart + index] ?? 0)) & 255
			}
			for (let index = step; index < stride; index += 1) {
				const left = output[dstStart + index - step] ?? 0
				const up = output[prevStart + index] ?? 0
				const corner = output[prevStart + index - step] ?? 0
				const estimate = left + up - corner
				const toLeft = estimate >= left ? estimate - left : left - estimate
				const toUp = estimate >= up ? estimate - up : up - estimate
				const toCorner = estimate >= corner ? estimate - corner : corner - estimate
				const predicted =
					toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner
				output[dstStart + index] = ((bytes[srcStart + index] ?? 0) + predicted) & 255
			}
		}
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
 * Computes the expected total inflated scanline byte length for a parsed PNG `IHDR` header.
 *
 * @param header - Parsed {@link PNGHeader}
 * @returns Total inflated scanline bytes across all non-interlaced or Adam7 passes
 *
 * @example
 * ```ts
 * computePNGScanlineBytes({ width: 2, height: 1, depth: 8, color: 2, interlaced: false }) // 7
 * ```
 */
export function computePNGScanlineBytes(header: PNGHeader): number {
	if (!isPNGHeader(header)) {
		throw new ImageError('computePNGScanlineBytes requires a valid PNGHeader.', {
			code: 'ARGUMENT',
		})
	}
	const { width, height, depth, color, interlaced } = header
	const channels = PNG_CHANNELS[color] ?? 1
	if (!interlaced) {
		const stride = Math.ceil((channels * width * depth) / 8)
		return (stride + 1) * height
	}
	let total = 0
	for (let pass = 0; pass < PNG_ADAM7.length; pass += 1) {
		const entry = PNG_ADAM7[pass]
		if (entry === undefined) continue
		const [left, top, across, down] = entry
		const columns = Math.floor((width - left + across - 1) / across)
		const rows = Math.floor((height - top + down - 1) / down)
		if (columns > 0 && rows > 0) {
			const stride = Math.ceil((channels * columns * depth) / 8)
			total += (stride + 1) * rows
		}
	}
	return total
}

/**
 * Converts unfiltered PNG scanlines of an image or interlace pass into interleaved RGB24 samples.
 *
 * @remarks
 * When `background` is omitted, alpha channels and `tRNS` transparency are dropped untouched.
 * When `background` is supplied, RGBA (`6`), GA (`4`), palette `tRNS` (`3`), and raw key `tRNS`
 * (`0`, `2` compared at original sample depth before scaling) composite over `background` using
 * straight-alpha integer blending. Apple `CgBI` streams typically store premultiplied alpha, so
 * `background` on `CgBI` streams blends raw channel values without unpremultiplying or swapping BGR.
 *
 * @param rows - Unfiltered scanlines produced by {@link unfilterPNG}
 * @param columns - Pixel width of the pass or image
 * @param height - Row count of the pass or image
 * @param stride - Byte stride of each unfiltered row
 * @param file - Parsed {@link PNGFile} providing header metadata, palette, and optional transparency bytes
 * @param background - Optional RGB background color for straight-alpha and `tRNS` compositing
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
	background?: RGBColor,
): Uint8Array<ArrayBuffer> {
	if (background !== undefined && !isRGBColor(background)) {
		throw new ImageError('Background color must be a valid RGBColor triple.', { code: 'ARGUMENT' })
	}
	const { depth, color } = file.header
	const rowBytes = columns * 3
	const pixels = new Uint8Array(rowBytes * height)
	if (background === undefined) {
		if (depth === 8) {
			if (color === 2) {
				if (stride === rowBytes) {
					pixels.set(rows.subarray(0, pixels.length))
				} else {
					for (let y = 0; y < height; y += 1) {
						const src = y * stride
						pixels.set(rows.subarray(src, src + rowBytes), y * rowBytes)
					}
				}
				return pixels
			}
			if (color === 6) {
				for (let y = 0; y < height; y += 1) {
					let src = y * stride
					let dst = y * rowBytes
					for (let x = 0; x < columns; x += 1) {
						pixels[dst] = rows[src] ?? 0
						pixels[dst + 1] = rows[src + 1] ?? 0
						pixels[dst + 2] = rows[src + 2] ?? 0
						src += 4
						dst += 3
					}
				}
				return pixels
			}
			if (color === 0) {
				for (let y = 0; y < height; y += 1) {
					const srcRow = y * stride
					const dstRow = y * rowBytes
					for (let x = 0; x < columns; x += 1) {
						const v = rows[srcRow + x] ?? 0
						const dst = dstRow + x * 3
						pixels[dst] = v
						pixels[dst + 1] = v
						pixels[dst + 2] = v
					}
				}
				return pixels
			}
			if (color === 4) {
				for (let y = 0; y < height; y += 1) {
					const srcRow = y * stride
					const dstRow = y * rowBytes
					for (let x = 0; x < columns; x += 1) {
						const v = rows[srcRow + x * 2] ?? 0
						const dst = dstRow + x * 3
						pixels[dst] = v
						pixels[dst + 1] = v
						pixels[dst + 2] = v
					}
				}
				return pixels
			}
			if (color === 3) {
				const palette = file.palette
				for (let y = 0; y < height; y += 1) {
					const srcRow = y * stride
					const dstRow = y * rowBytes
					for (let x = 0; x < columns; x += 1) {
						const p = (rows[srcRow + x] ?? 0) * 3
						const dst = dstRow + x * 3
						pixels[dst] = palette[p] ?? 0
						pixels[dst + 1] = palette[p + 1] ?? 0
						pixels[dst + 2] = palette[p + 2] ?? 0
					}
				}
				return pixels
			}
		}
		const scale = depth < 8 && color === 0 ? (PNG_DEPTH_SCALES[depth] ?? 1) : 1
		const step = PNG_CHANNELS[color] ?? 1
		const palette = file.palette
		for (let y = 0; y < height; y += 1) {
			const start = y * stride
			const dstRow = y * rowBytes
			for (let column = 0; column < columns; column += 1) {
				const dst = dstRow + column * 3
				if (color === 3) {
					const p = readPNGSample(rows, start, column, depth) * 3
					pixels[dst] = palette[p] ?? 0
					pixels[dst + 1] = palette[p + 1] ?? 0
					pixels[dst + 2] = palette[p + 2] ?? 0
				} else if (color === 0 || color === 4) {
					const v = readPNGSample(rows, start, column * step, depth) * scale
					pixels[dst] = v
					pixels[dst + 1] = v
					pixels[dst + 2] = v
				} else {
					const base = column * step
					pixels[dst] = readPNGSample(rows, start, base, depth)
					pixels[dst + 1] = readPNGSample(rows, start, base + 1, depth)
					pixels[dst + 2] = readPNGSample(rows, start, base + 2, depth)
				}
			}
		}
		return pixels
	}
	const [bgR, bgG, bgB] = background
	const trns = file.transparency
	if (depth === 8) {
		if (color === 6) {
			for (let y = 0; y < height; y += 1) {
				let src = y * stride
				let dst = y * rowBytes
				for (let x = 0; x < columns; x += 1) {
					const alpha = rows[src + 3] ?? 255
					if (alpha === 255) {
						pixels[dst] = rows[src] ?? 0
						pixels[dst + 1] = rows[src + 1] ?? 0
						pixels[dst + 2] = rows[src + 2] ?? 0
					} else if (alpha === 0) {
						pixels[dst] = bgR
						pixels[dst + 1] = bgG
						pixels[dst + 2] = bgB
					} else {
						const inv = 255 - alpha
						const pR = (rows[src] ?? 0) * alpha + bgR * inv + 128
						const pG = (rows[src + 1] ?? 0) * alpha + bgG * inv + 128
						const pB = (rows[src + 2] ?? 0) * alpha + bgB * inv + 128
						pixels[dst] = (pR + (pR >> 8)) >> 8
						pixels[dst + 1] = (pG + (pG >> 8)) >> 8
						pixels[dst + 2] = (pB + (pB >> 8)) >> 8
					}
					src += 4
					dst += 3
				}
			}
			return pixels
		}
		if (color === 4) {
			for (let y = 0; y < height; y += 1) {
				const srcRow = y * stride
				const dstRow = y * rowBytes
				for (let x = 0; x < columns; x += 1) {
					const v = rows[srcRow + x * 2] ?? 0
					const alpha = rows[srcRow + x * 2 + 1] ?? 255
					const dst = dstRow + x * 3
					if (alpha === 255) {
						pixels[dst] = v
						pixels[dst + 1] = v
						pixels[dst + 2] = v
					} else if (alpha === 0) {
						pixels[dst] = bgR
						pixels[dst + 1] = bgG
						pixels[dst + 2] = bgB
					} else {
						const inv = 255 - alpha
						const pR = v * alpha + bgR * inv + 128
						const pG = v * alpha + bgG * inv + 128
						const pB = v * alpha + bgB * inv + 128
						pixels[dst] = (pR + (pR >> 8)) >> 8
						pixels[dst + 1] = (pG + (pG >> 8)) >> 8
						pixels[dst + 2] = (pB + (pB >> 8)) >> 8
					}
				}
			}
			return pixels
		}
		if (color === 3) {
			const palette = file.palette
			for (let y = 0; y < height; y += 1) {
				const srcRow = y * stride
				const dstRow = y * rowBytes
				for (let x = 0; x < columns; x += 1) {
					const idx = rows[srcRow + x] ?? 0
					const p = idx * 3
					const alpha = trns !== undefined && idx < trns.length ? (trns[idx] ?? 255) : 255
					const dst = dstRow + x * 3
					if (alpha === 255) {
						pixels[dst] = palette[p] ?? 0
						pixels[dst + 1] = palette[p + 1] ?? 0
						pixels[dst + 2] = palette[p + 2] ?? 0
					} else if (alpha === 0) {
						pixels[dst] = bgR
						pixels[dst + 1] = bgG
						pixels[dst + 2] = bgB
					} else {
						const inv = 255 - alpha
						const pR = (palette[p] ?? 0) * alpha + bgR * inv + 128
						const pG = (palette[p + 1] ?? 0) * alpha + bgG * inv + 128
						const pB = (palette[p + 2] ?? 0) * alpha + bgB * inv + 128
						pixels[dst] = (pR + (pR >> 8)) >> 8
						pixels[dst + 1] = (pG + (pG >> 8)) >> 8
						pixels[dst + 2] = (pB + (pB >> 8)) >> 8
					}
				}
			}
			return pixels
		}
		if (color === 0) {
			const hasKey = trns !== undefined && trns.length >= 2
			const key = hasKey ? ((trns[0] ?? 0) << 8) | (trns[1] ?? 0) : -1
			for (let y = 0; y < height; y += 1) {
				const srcRow = y * stride
				const dstRow = y * rowBytes
				for (let x = 0; x < columns; x += 1) {
					const v = rows[srcRow + x] ?? 0
					const dst = dstRow + x * 3
					if (hasKey && v === key) {
						pixels[dst] = bgR
						pixels[dst + 1] = bgG
						pixels[dst + 2] = bgB
					} else {
						pixels[dst] = v
						pixels[dst + 1] = v
						pixels[dst + 2] = v
					}
				}
			}
			return pixels
		}
		if (color === 2) {
			const hasKey = trns !== undefined && trns.length >= 6
			const keyR = hasKey ? ((trns[0] ?? 0) << 8) | (trns[1] ?? 0) : -1
			const keyG = hasKey ? ((trns[2] ?? 0) << 8) | (trns[3] ?? 0) : -1
			const keyB = hasKey ? ((trns[4] ?? 0) << 8) | (trns[5] ?? 0) : -1
			for (let y = 0; y < height; y += 1) {
				let src = y * stride
				let dst = y * rowBytes
				for (let x = 0; x < columns; x += 1) {
					const r = rows[src] ?? 0
					const g = rows[src + 1] ?? 0
					const b = rows[src + 2] ?? 0
					if (hasKey && r === keyR && g === keyG && b === keyB) {
						pixels[dst] = bgR
						pixels[dst + 1] = bgG
						pixels[dst + 2] = bgB
					} else {
						pixels[dst] = r
						pixels[dst + 1] = g
						pixels[dst + 2] = b
					}
					src += 3
					dst += 3
				}
			}
			return pixels
		}
	}
	const scale = depth < 8 && color === 0 ? (PNG_DEPTH_SCALES[depth] ?? 1) : 1
	const step = PNG_CHANNELS[color] ?? 1
	const palette = file.palette
	const hasGrayKey = color === 0 && trns !== undefined && trns.length >= 2
	const grayKey = hasGrayKey ? ((trns[0] ?? 0) << 8) | (trns[1] ?? 0) : -1
	const hasRgbKey = color === 2 && trns !== undefined && trns.length >= 6
	const rgbKeyR = hasRgbKey ? ((trns[0] ?? 0) << 8) | (trns[1] ?? 0) : -1
	const rgbKeyG = hasRgbKey ? ((trns[2] ?? 0) << 8) | (trns[3] ?? 0) : -1
	const rgbKeyB = hasRgbKey ? ((trns[4] ?? 0) << 8) | (trns[5] ?? 0) : -1
	for (let y = 0; y < height; y += 1) {
		const start = y * stride
		const dstRow = y * rowBytes
		for (let column = 0; column < columns; column += 1) {
			const dst = dstRow + column * 3
			if (color === 3) {
				const idx = readPNGSample(rows, start, column, depth)
				const p = idx * 3
				const alpha = trns !== undefined && idx < trns.length ? (trns[idx] ?? 255) : 255
				if (alpha === 255) {
					pixels[dst] = palette[p] ?? 0
					pixels[dst + 1] = palette[p + 1] ?? 0
					pixels[dst + 2] = palette[p + 2] ?? 0
				} else if (alpha === 0) {
					pixels[dst] = bgR
					pixels[dst + 1] = bgG
					pixels[dst + 2] = bgB
				} else {
					const inv = 255 - alpha
					const pR = (palette[p] ?? 0) * alpha + bgR * inv + 128
					const pG = (palette[p + 1] ?? 0) * alpha + bgG * inv + 128
					const pB = (palette[p + 2] ?? 0) * alpha + bgB * inv + 128
					pixels[dst] = (pR + (pR >> 8)) >> 8
					pixels[dst + 1] = (pG + (pG >> 8)) >> 8
					pixels[dst + 2] = (pB + (pB >> 8)) >> 8
				}
			} else if (color === 4) {
				const base = column * step
				const v = readPNGSample(rows, start, base, depth)
				const alpha = readPNGSample(rows, start, base + 1, depth)
				if (alpha === 255) {
					pixels[dst] = v
					pixels[dst + 1] = v
					pixels[dst + 2] = v
				} else if (alpha === 0) {
					pixels[dst] = bgR
					pixels[dst + 1] = bgG
					pixels[dst + 2] = bgB
				} else {
					const inv = 255 - alpha
					const pR = v * alpha + bgR * inv + 128
					const pG = v * alpha + bgG * inv + 128
					const pB = v * alpha + bgB * inv + 128
					pixels[dst] = (pR + (pR >> 8)) >> 8
					pixels[dst + 1] = (pG + (pG >> 8)) >> 8
					pixels[dst + 2] = (pB + (pB >> 8)) >> 8
				}
			} else if (color === 6) {
				const base = column * step
				const r = readPNGSample(rows, start, base, depth)
				const g = readPNGSample(rows, start, base + 1, depth)
				const b = readPNGSample(rows, start, base + 2, depth)
				const alpha = readPNGSample(rows, start, base + 3, depth)
				if (alpha === 255) {
					pixels[dst] = r
					pixels[dst + 1] = g
					pixels[dst + 2] = b
				} else if (alpha === 0) {
					pixels[dst] = bgR
					pixels[dst + 1] = bgG
					pixels[dst + 2] = bgB
				} else {
					const inv = 255 - alpha
					const pR = r * alpha + bgR * inv + 128
					const pG = g * alpha + bgG * inv + 128
					const pB = b * alpha + bgB * inv + 128
					pixels[dst] = (pR + (pR >> 8)) >> 8
					pixels[dst + 1] = (pG + (pG >> 8)) >> 8
					pixels[dst + 2] = (pB + (pB >> 8)) >> 8
				}
			} else if (color === 0) {
				const raw =
					depth === 16
						? ((rows[start + column * 2] ?? 0) << 8) | (rows[start + column * 2 + 1] ?? 0)
						: readPNGSample(rows, start, column, depth)
				if (hasGrayKey && raw === grayKey) {
					pixels[dst] = bgR
					pixels[dst + 1] = bgG
					pixels[dst + 2] = bgB
				} else {
					const v = depth === 16 ? (rows[start + column * 2] ?? 0) : raw * scale
					pixels[dst] = v
					pixels[dst + 1] = v
					pixels[dst + 2] = v
				}
			} else if (depth === 16) {
				const pxOff = start + column * 6
				const r16 = ((rows[pxOff] ?? 0) << 8) | (rows[pxOff + 1] ?? 0)
				const g16 = ((rows[pxOff + 2] ?? 0) << 8) | (rows[pxOff + 3] ?? 0)
				const b16 = ((rows[pxOff + 4] ?? 0) << 8) | (rows[pxOff + 5] ?? 0)
				if (hasRgbKey && r16 === rgbKeyR && g16 === rgbKeyG && b16 === rgbKeyB) {
					pixels[dst] = bgR
					pixels[dst + 1] = bgG
					pixels[dst + 2] = bgB
				} else {
					pixels[dst] = rows[pxOff] ?? 0
					pixels[dst + 1] = rows[pxOff + 2] ?? 0
					pixels[dst + 2] = rows[pxOff + 4] ?? 0
				}
			} else {
				const base = column * step
				const r = readPNGSample(rows, start, base, depth)
				const g = readPNGSample(rows, start, base + 1, depth)
				const b = readPNGSample(rows, start, base + 2, depth)
				if (hasRgbKey && r === rgbKeyR && g === rgbKeyG && b === rgbKeyB) {
					pixels[dst] = bgR
					pixels[dst + 1] = bgG
					pixels[dst + 2] = bgB
				} else {
					pixels[dst] = r
					pixels[dst + 1] = g
					pixels[dst + 2] = b
				}
			}
		}
	}
	return pixels
}

/**
 * Reconstructs an 8-bit RGB24 {@link Raster} from inflated PNG scanlines and parsed {@link PNGFile} metadata.
 *
 * @param inflated - Inflated filtered PNG scanline bytes
 * @param file - Parsed {@link PNGFile} providing header, palette, and optional transparency bytes
 * @param options - Optional strict-length flag and background compositing color
 * @returns Reconstructed RGB24 raster
 *
 * @example
 * ```ts
 * const raster = readPNGRaster(Uint8Array.of(0, 10, 20, 30), readPNGFile(pngBytes))
 * ```
 */
export function readPNGRaster(
	inflated: Uint8Array,
	file: PNGFile,
	options?: PNGRasterOptions,
): Raster<ArrayBuffer> {
	if (!isUint8Array(inflated)) {
		throw new ImageError('readPNGRaster requires a Uint8Array inflated buffer.', {
			code: 'ARGUMENT',
		})
	}
	if (!isPNGFile(file)) {
		throw new ImageError('readPNGRaster requires a valid PNGFile.', { code: 'ARGUMENT' })
	}
	if (options !== undefined && !isPNGRasterOptions(options)) {
		throw new ImageError('readPNGRaster options must satisfy PNGRasterOptions.', {
			code: 'ARGUMENT',
		})
	}
	const strict = options?.strict ?? true
	const background = options?.background
	const { width, height, depth, color, interlaced } = file.header
	const channels = PNG_CHANNELS[color] ?? 1
	const need = computePNGScanlineBytes(file.header)
	if (inflated.length < need || (strict && inflated.length !== need)) {
		throw new ImageError(
			`PNG image data inflated to ${inflated.length} bytes; expected ${need} bytes for ${width}x${height}.`,
			{ code: 'FORMAT', context: { length: inflated.length, needed: need } },
		)
	}
	const step = depth < 8 ? 1 : (channels * depth) / 8
	if (!interlaced) {
		const stride = Math.ceil((channels * width * depth) / 8)
		if (width === 0 || height === 0) {
			return { width, height, samples: new Uint8Array(width * height * 3) }
		}
		const unfiltered = unfilterPNG(inflated, 0, height, stride, step)
		const samples = readPNGPixels(unfiltered, width, height, stride, file, background)
		return { width, height, samples }
	}
	const samples = new Uint8Array(width * height * 3)
	let offset = 0
	for (let pass = 0; pass < PNG_ADAM7.length; pass += 1) {
		const entry = PNG_ADAM7[pass]
		if (entry === undefined) continue
		const [left, top, across, down] = entry
		const columns = Math.floor((width - left + across - 1) / across)
		const rows = Math.floor((height - top + down - 1) / down)
		if (columns <= 0 || rows <= 0) continue
		const stride = Math.ceil((channels * columns * depth) / 8)
		const size = (stride + 1) * rows
		const unfiltered = unfilterPNG(inflated, offset, rows, stride, step)
		const pixels = readPNGPixels(unfiltered, columns, rows, stride, file, background)
		for (let passY = 0; passY < rows; passY += 1) {
			const dstRowBase = (top + passY * down) * width
			const srcRowBase = passY * columns
			for (let passX = 0; passX < columns; passX += 1) {
				const src = (srcRowBase + passX) * 3
				const dst = (dstRowBase + left + passX * across) * 3
				samples[dst] = pixels[src] ?? 0
				samples[dst + 1] = pixels[src + 1] ?? 0
				samples[dst + 2] = pixels[src + 2] ?? 0
			}
		}
		offset += size
	}
	return { width, height, samples }
}

/**
 * Encodes an 8-bit RGB24 {@link Raster} into filtered PNG scanline bytes using fixed or adaptive filtering.
 *
 * @param raster - Source RGB24 raster
 * @param filter - Optional W3C {@link PNGFilter} code applied to all rows, or omitted for adaptive SAD selection
 * @returns Filtered scanline bytes ready for zlib compression
 *
 * @example
 * ```ts
 * encodePNGScanlines({ width: 1, height: 1, samples: Uint8Array.of(10, 20, 30) }, 0) // Uint8Array [0, 10, 20, 30]
 * ```
 */
export function encodePNGScanlines(raster: Raster, filter?: PNGFilter): Uint8Array<ArrayBuffer> {
	checkRaster(raster)
	if (filter !== undefined && !isPNGFilter(filter)) {
		throw new ImageError(`Invalid PNG filter (${String(filter)}).`, {
			code: 'ARGUMENT',
			context: { filter },
		})
	}
	const { width, height, samples } = raster
	const stride = width * 3
	const output = new Uint8Array(height * (stride + 1))
	if (filter === 0) {
		for (let row = 0; row < height; row += 1) {
			const dst = row * (stride + 1)
			output[dst] = 0
			output.set(samples.subarray(row * stride, (row + 1) * stride), dst + 1)
		}
		return output
	}
	if (filter !== undefined) {
		for (let row = 0; row < height; row += 1) {
			const current = samples.subarray(row * stride, (row + 1) * stride)
			const previous = row > 0 ? samples.subarray((row - 1) * stride, row * stride) : undefined
			const dst = row * (stride + 1)
			output[dst] = filter
			output.set(encodePNGRow(filter, current, previous, 3), dst + 1)
		}
		return output
	}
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
		for (let candidate = 0; candidate < 5; candidate += 1) {
			if (candidate === 0) {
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
			} else if (candidate === 1) {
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
			} else if (candidate === 2) {
				if (!hasPrev) continue
				const buf = scratch[2]
				let sad = 0
				for (let index = 0; index < stride; index += 1) {
					const diff = ((samples[rowStart + index] ?? 0) - (samples[prevStart + index] ?? 0)) & 255
					buf[index] = diff
					sad += diff < 128 ? diff : 256 - diff
					if (sad >= bestSad) break
				}
				if (sad < bestSad) {
					bestSad = sad
					bestFilter = 2
				}
			} else if (candidate === 3) {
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
					const diff = ((samples[rowStart + index] ?? 0) - (samples[prevStart + index] ?? 0)) & 255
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

/**
 * Assembles a complete RGB24 PNG byte sequence from dimensions and a compressed `IDAT` payload.
 *
 * @param width - Image width in pixels
 * @param height - Image height in pixels
 * @param idat - Compressed zlib `IDAT` payload bytes
 * @param crc - Optional CRC-32 calculator over chunk tag and body bytes. Default: `computeCRC32`
 * @returns Complete framed PNG file bytes (`PNG_SIGNATURE`, `IHDR`, `IDAT`, `IEND`)
 *
 * @example
 * ```ts
 * buildPNGImage(1, 1, Uint8Array.of(0x78, 0x01)).subarray(0, 8).length // 8
 * ```
 */
export function buildPNGImage(
	width: number,
	height: number,
	idat: Uint8Array,
	crc: CRC32Handler = computeCRC32,
): Uint8Array<ArrayBuffer> {
	if (
		!isSafeInteger(width) ||
		width <= 0 ||
		width > PNG_DIMENSION_LIMIT ||
		!isSafeInteger(height) ||
		height <= 0 ||
		height > PNG_DIMENSION_LIMIT
	) {
		throw new ImageError(`Invalid PNG image dimensions ${String(width)}x${String(height)}.`, {
			code: 'ARGUMENT',
			context: { width, height },
		})
	}
	if (!isUint8Array(idat)) {
		throw new ImageError('buildPNGImage requires a Uint8Array idat payload.', { code: 'ARGUMENT' })
	}
	if (!isFunction(crc)) {
		throw new ImageError('buildPNGImage crc handler must be a function.', { code: 'ARGUMENT' })
	}
	const idatLen = idat.length
	const output = new Uint8Array(8 + 25 + 12 + idatLen + 12)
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
	view.setUint32(29, crc(output.subarray(12, 29)) >>> 0, false)

	// IDAT chunk at offset 33
	const idatOffset = 33
	view.setUint32(idatOffset, idatLen, false)
	output[idatOffset + 4] = 73
	output[idatOffset + 5] = 68
	output[idatOffset + 6] = 65
	output[idatOffset + 7] = 84
	output.set(idat, idatOffset + 8)
	view.setUint32(
		idatOffset + 8 + idatLen,
		crc(output.subarray(idatOffset + 4, idatOffset + 8 + idatLen)) >>> 0,
		false,
	)

	// IEND chunk at end
	const iendOffset = idatOffset + 12 + idatLen
	output[iendOffset + 4] = 73
	output[iendOffset + 5] = 69
	output[iendOffset + 6] = 78
	output[iendOffset + 7] = 68
	view.setUint32(iendOffset + 8, crc(output.subarray(iendOffset + 4, iendOffset + 8)) >>> 0, false)
	return output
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
	const rowSpan = 1 + stride
	const useStream = typeof CompressionStream === 'function'
	const compressed = useStream ? new CompressionStream('deflate') : undefined
	const writer = compressed?.writable.getWriter()
	const readTask =
		compressed !== undefined ? new Response(compressed.readable).arrayBuffer() : undefined
	const scanlines = useStream ? undefined : new Uint8Array(height * rowSpan)
	const stripLog: Array<{
		readonly rows: number
		readonly total: number
		readonly lastRow: Uint8Array
	}> = []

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
			const prior = stripLog.at(-1)
			const priorRows = prior?.total ?? 0
			const priorRow = prior?.lastRow
			const nextRows = priorRows + strip.height
			if (nextRows > height) {
				throw new ImageError(
					`PNG strips produced ${nextRows} rows, exceeding declared height ${height}.`,
					{ code: 'ARGUMENT', context: { writtenRows: nextRows, height } },
				)
			}
			const samples = strip.samples
			const raw = scanlines ?? new Uint8Array(strip.height * rowSpan)
			const baseOffset = scanlines !== undefined ? priorRows * rowSpan : 0
			for (let row = 0; row < strip.height; row += 1) {
				const src = row * stride
				const dst = baseOffset + row * rowSpan
				if (priorRows === 0 && row === 0) {
					// First row of the image uses Sub filter (1).
					raw[dst] = 1
					const headEnd = Math.min(3, stride)
					for (let index = 0; index < headEnd; index += 1) {
						raw[dst + 1 + index] = samples[src + index] ?? 0
					}
					for (let index = 3; index < stride; index += 1) {
						raw[dst + 1 + index] =
							((samples[src + index] ?? 0) - (samples[src + index - 3] ?? 0)) & 255
					}
				} else if (row === 0) {
					// First row of a subsequent strip uses Up filter (2) against prior strip's last row.
					raw[dst] = 2
					for (let index = 0; index < stride; index += 1) {
						raw[dst + 1 + index] = ((samples[src + index] ?? 0) - (priorRow?.[index] ?? 0)) & 255
					}
				} else {
					// Interior rows use Up filter (2) against the preceding row in the same strip.
					raw[dst] = 2
					const prevSrc = src - stride
					for (let index = 0; index < stride; index += 1) {
						raw[dst + 1 + index] =
							((samples[src + index] ?? 0) - (samples[prevSrc + index] ?? 0)) & 255
					}
				}
			}
			stripLog.push({
				rows: strip.height,
				total: nextRows,
				lastRow: samples.subarray((strip.height - 1) * stride, strip.height * stride),
			})
			if (writer !== undefined) await writer.write(raw)
		}
		const writtenRows = stripLog.reduce((sum, entry) => sum + entry.rows, 0)
		if (writtenRows !== height) {
			throw new ImageError(
				`PNG strips produced ${writtenRows} rows, not the declared height ${height}.`,
				{ code: 'ARGUMENT', context: { writtenRows, height } },
			)
		}
		if (writer !== undefined) await writer.close()
	} catch (error) {
		if (writer !== undefined) await writer.abort(error).catch(() => undefined)
		if (readTask !== undefined) await readTask.catch(() => undefined)
		throw error
	}
	const idatBody =
		readTask !== undefined
			? new Uint8Array(await readTask)
			: new DeflateEncoder(scanlines ?? new Uint8Array(0)).compress()
	if (signal?.aborted) {
		throw new ImageError('PNG stream encoding was aborted.', {
			code: 'ABORT',
			cause: signal.reason,
		})
	}
	return buildPNGImage(width, height, idatBody)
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
	const [c0, c1, c2, c3, c4, c5, c6, c7, c8, c9, c10, c11] = JPEG_IDCT
	const work = new Float64Array(64)
	for (let column = 0; column < 8; column += 1) {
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
			work[column] = dc
			work[column + 8] = dc
			work[column + 16] = dc
			work[column + 24] = dc
			work[column + 32] = dc
			work[column + 40] = dc
			work[column + 48] = dc
			work[column + 56] = dc
		} else {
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
			const x0 = even0 + even3 + 512
			const x1 = even1 + even2 + 512
			const x2 = even1 - even2 + 512
			const x3 = even0 - even3 + 512
			const t0 = s7 * c4 + p1 + p3
			const t1 = s5 * c5 + p2 + p4
			const t2 = s3 * c6 + p2 + p3
			const t3 = s1 * c7 + p1 + p4
			work[column] = Math.floor((x0 + t3) / 1024)
			work[column + 8] = Math.floor((x1 + t2) / 1024)
			work[column + 16] = Math.floor((x2 + t1) / 1024)
			work[column + 24] = Math.floor((x3 + t0) / 1024)
			work[column + 32] = Math.floor((x3 - t0) / 1024)
			work[column + 40] = Math.floor((x2 - t1) / 1024)
			work[column + 48] = Math.floor((x1 - t2) / 1024)
			work[column + 56] = Math.floor((x0 - t3) / 1024)
		}
	}
	const samples = new Uint8ClampedArray(64)
	const bias = 65_536 + 128 * 131_072
	for (let row = 0; row < 8; row += 1) {
		const base = row * 8
		const s0 = work[base] ?? 0
		const s1 = work[base + 1] ?? 0
		const s2 = work[base + 2] ?? 0
		const s3 = work[base + 3] ?? 0
		const s4 = work[base + 4] ?? 0
		const s5 = work[base + 5] ?? 0
		const s6 = work[base + 6] ?? 0
		const s7 = work[base + 7] ?? 0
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
		const x0 = even0 + even3 + bias
		const x1 = even1 + even2 + bias
		const x2 = even1 - even2 + bias
		const x3 = even0 - even3 + bias
		const t0 = s7 * c4 + p1 + p3
		const t1 = s5 * c5 + p2 + p4
		const t2 = s3 * c6 + p2 + p3
		const t3 = s1 * c7 + p1 + p4
		samples[base] = Math.floor((x0 + t3) / 131_072)
		samples[base + 1] = Math.floor((x1 + t2) / 131_072)
		samples[base + 2] = Math.floor((x2 + t1) / 131_072)
		samples[base + 3] = Math.floor((x3 + t0) / 131_072)
		samples[base + 4] = Math.floor((x3 - t0) / 131_072)
		samples[base + 5] = Math.floor((x2 - t1) / 131_072)
		samples[base + 6] = Math.floor((x1 - t2) / 131_072)
		samples[base + 7] = Math.floor((x0 - t3) / 131_072)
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
	const raw = new Float64Array(size)
	const invFilterscale = 1 / filterscale
	const fixedScale = 2 ** RESAMPLE_PRECISION
	for (let index = 0; index < output; index += 1) {
		const center = (index + 0.5) * scale
		const first = Math.max(0, Math.trunc(center - support + 0.5))
		const count = Math.min(input, Math.trunc(center + support + 0.5)) - first
		let total = 0
		for (let position = 0; position < count; position += 1) {
			const distance = Math.abs((position + first - center + 0.5) * invFilterscale)
			const w =
				distance < 1
					? (1.5 * distance - 2.5) * distance * distance + 1
					: distance < 2
						? (((distance - 5) * distance + 8) * distance - 4) * -0.5
						: 0
			raw[position] = w
			total += w
		}
		bounds[index * 2] = first
		bounds[index * 2 + 1] = count
		const wBase = index * size
		if (total === 0) {
			for (let position = 0; position < count; position += 1) {
				const weight = raw[position] ?? 0
				weights[wBase + position] = Math.trunc(weight * fixedScale + (weight < 0 ? -0.5 : 0.5))
			}
		} else {
			for (let position = 0; position < count; position += 1) {
				const weight = (raw[position] ?? 0) / total
				weights[wBase + position] = Math.trunc(weight * fixedScale + (weight < 0 ? -0.5 : 0.5))
			}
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
	const prec = RESAMPLE_PRECISION
	let total = 1 << (prec - 1)
	for (let index = 0; index < count; index += 1) {
		total += (samples[start + index * step] ?? 0) * (weights[offset + index] ?? 0)
	}
	const shifted = total >> prec
	return shifted < 0 ? 0 : shifted > 255 ? 255 : shifted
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
	const targetBytes = width * height * 3
	if (!Number.isSafeInteger(targetBytes) || targetBytes > PNG_SAMPLE_LIMIT) {
		throw new ImageError(
			`Target resize output (${width}x${height}, ${targetBytes} bytes) exceeds PNG_SAMPLE_LIMIT (${PNG_SAMPLE_LIMIT}).`,
			{ code: 'LIMIT', context: { width, height, bytes: targetBytes, limit: PNG_SAMPLE_LIMIT } },
		)
	}
	const prec = RESAMPLE_PRECISION
	const half = 1 << (prec - 1)
	const srcSamples = raster.samples
	const srcWidth = raster.width
	const srcHeight = raster.height
	const srcStride = srcWidth * 3
	const dstStride = width * 3
	const out = new Uint8Array(targetBytes)

	if (height === srcHeight) {
		const xKernel = computeBicubicWeights(srcWidth, width)
		const xBounds = xKernel.bounds
		const xWeights = xKernel.weights
		const xSize = xKernel.size
		for (let row = 0; row < height; row += 1) {
			const srcRowBase = row * srcStride
			const dstRowBase = row * dstStride
			for (let col = 0; col < width; col += 1) {
				const firstX = xBounds[col * 2] ?? 0
				const countX = xBounds[col * 2 + 1] ?? 0
				const wBase = col * xSize
				const srcBase = srcRowBase + firstX * 3
				const dst = dstRowBase + col * 3
				if (countX === 4) {
					const w0 = xWeights[wBase] ?? 0
					const w1 = xWeights[wBase + 1] ?? 0
					const w2 = xWeights[wBase + 2] ?? 0
					const w3 = xWeights[wBase + 3] ?? 0
					const r =
						(half +
							(srcSamples[srcBase] ?? 0) * w0 +
							(srcSamples[srcBase + 3] ?? 0) * w1 +
							(srcSamples[srcBase + 6] ?? 0) * w2 +
							(srcSamples[srcBase + 9] ?? 0) * w3) >>
						prec
					const g =
						(half +
							(srcSamples[srcBase + 1] ?? 0) * w0 +
							(srcSamples[srcBase + 4] ?? 0) * w1 +
							(srcSamples[srcBase + 7] ?? 0) * w2 +
							(srcSamples[srcBase + 10] ?? 0) * w3) >>
						prec
					const b =
						(half +
							(srcSamples[srcBase + 2] ?? 0) * w0 +
							(srcSamples[srcBase + 5] ?? 0) * w1 +
							(srcSamples[srcBase + 8] ?? 0) * w2 +
							(srcSamples[srcBase + 11] ?? 0) * w3) >>
						prec
					out[dst] = r < 0 ? 0 : r > 255 ? 255 : r
					out[dst + 1] = g < 0 ? 0 : g > 255 ? 255 : g
					out[dst + 2] = b < 0 ? 0 : b > 255 ? 255 : b
				} else {
					let sumR = half
					let sumG = half
					let sumB = half
					for (let tap = 0; tap < countX; tap += 1) {
						const weight = xWeights[wBase + tap] ?? 0
						const s = srcBase + tap * 3
						sumR += (srcSamples[s] ?? 0) * weight
						sumG += (srcSamples[s + 1] ?? 0) * weight
						sumB += (srcSamples[s + 2] ?? 0) * weight
					}
					const r = sumR >> prec
					const g = sumG >> prec
					const b = sumB >> prec
					out[dst] = r < 0 ? 0 : r > 255 ? 255 : r
					out[dst + 1] = g < 0 ? 0 : g > 255 ? 255 : g
					out[dst + 2] = b < 0 ? 0 : b > 255 ? 255 : b
				}
			}
		}
		return { width, height, samples: out }
	}

	if (width === srcWidth) {
		const yKernel = computeBicubicWeights(srcHeight, height)
		const yBounds = yKernel.bounds
		const yWeights = yKernel.weights
		const ySize = yKernel.size
		for (let row = 0; row < height; row += 1) {
			const firstY = yBounds[row * 2] ?? 0
			const countY = yBounds[row * 2 + 1] ?? 0
			const wBase = row * ySize
			const dstRowBase = row * dstStride
			if (countY === 4) {
				const w0 = yWeights[wBase] ?? 0
				const w1 = yWeights[wBase + 1] ?? 0
				const w2 = yWeights[wBase + 2] ?? 0
				const w3 = yWeights[wBase + 3] ?? 0
				const r0 = firstY * srcStride
				const r1 = r0 + srcStride
				const r2 = r1 + srcStride
				const r3 = r2 + srcStride
				for (let col = 0; col < width; col += 1) {
					const colOff = col * 3
					const sumR =
						half +
						(srcSamples[r0 + colOff] ?? 0) * w0 +
						(srcSamples[r1 + colOff] ?? 0) * w1 +
						(srcSamples[r2 + colOff] ?? 0) * w2 +
						(srcSamples[r3 + colOff] ?? 0) * w3
					const sumG =
						half +
						(srcSamples[r0 + colOff + 1] ?? 0) * w0 +
						(srcSamples[r1 + colOff + 1] ?? 0) * w1 +
						(srcSamples[r2 + colOff + 1] ?? 0) * w2 +
						(srcSamples[r3 + colOff + 1] ?? 0) * w3
					const sumB =
						half +
						(srcSamples[r0 + colOff + 2] ?? 0) * w0 +
						(srcSamples[r1 + colOff + 2] ?? 0) * w1 +
						(srcSamples[r2 + colOff + 2] ?? 0) * w2 +
						(srcSamples[r3 + colOff + 2] ?? 0) * w3
					const dst = dstRowBase + colOff
					const r = sumR >> prec
					const g = sumG >> prec
					const b = sumB >> prec
					out[dst] = r < 0 ? 0 : r > 255 ? 255 : r
					out[dst + 1] = g < 0 ? 0 : g > 255 ? 255 : g
					out[dst + 2] = b < 0 ? 0 : b > 255 ? 255 : b
				}
			} else {
				for (let col = 0; col < width; col += 1) {
					const colOff = col * 3
					let sumR = half
					let sumG = half
					let sumB = half
					for (let tap = 0; tap < countY; tap += 1) {
						const weight = yWeights[wBase + tap] ?? 0
						const s = (firstY + tap) * srcStride + colOff
						sumR += (srcSamples[s] ?? 0) * weight
						sumG += (srcSamples[s + 1] ?? 0) * weight
						sumB += (srcSamples[s + 2] ?? 0) * weight
					}
					const dst = dstRowBase + colOff
					const r = sumR >> prec
					const g = sumG >> prec
					const b = sumB >> prec
					out[dst] = r < 0 ? 0 : r > 255 ? 255 : r
					out[dst + 1] = g < 0 ? 0 : g > 255 ? 255 : g
					out[dst + 2] = b < 0 ? 0 : b > 255 ? 255 : b
				}
			}
		}
		return { width, height, samples: out }
	}

	const xKernel = computeBicubicWeights(srcWidth, width)
	const yKernel = computeBicubicWeights(srcHeight, height)
	const xBounds = xKernel.bounds
	const xWeights = xKernel.weights
	const xSize = xKernel.size
	const yBounds = yKernel.bounds
	const yWeights = yKernel.weights
	const ySize = yKernel.size
	const ringSlots = Math.min(srcHeight, ySize)
	const ring = new Uint8Array(ringSlots * dstStride)
	const slotRow = new Int32Array(ringSlots).fill(-1)
	const tapOffsets = new Int32Array(ySize)

	for (let row = 0; row < height; row += 1) {
		const firstY = yBounds[row * 2] ?? 0
		const countY = yBounds[row * 2 + 1] ?? 0
		const wBaseY = row * ySize
		for (let tap = 0; tap < countY; tap += 1) {
			const srcY = firstY + tap
			const slot = srcY % ringSlots
			const ringRowBase = slot * dstStride
			tapOffsets[tap] = ringRowBase
			if (slotRow[slot] !== srcY) {
				slotRow[slot] = srcY
				const srcRowBase = srcY * srcStride
				for (let col = 0; col < width; col += 1) {
					const firstX = xBounds[col * 2] ?? 0
					const countX = xBounds[col * 2 + 1] ?? 0
					const wBaseX = col * xSize
					const srcBase = srcRowBase + firstX * 3
					const dst = ringRowBase + col * 3
					if (countX === 4) {
						const w0 = xWeights[wBaseX] ?? 0
						const w1 = xWeights[wBaseX + 1] ?? 0
						const w2 = xWeights[wBaseX + 2] ?? 0
						const w3 = xWeights[wBaseX + 3] ?? 0
						const r =
							(half +
								(srcSamples[srcBase] ?? 0) * w0 +
								(srcSamples[srcBase + 3] ?? 0) * w1 +
								(srcSamples[srcBase + 6] ?? 0) * w2 +
								(srcSamples[srcBase + 9] ?? 0) * w3) >>
							prec
						const g =
							(half +
								(srcSamples[srcBase + 1] ?? 0) * w0 +
								(srcSamples[srcBase + 4] ?? 0) * w1 +
								(srcSamples[srcBase + 7] ?? 0) * w2 +
								(srcSamples[srcBase + 10] ?? 0) * w3) >>
							prec
						const b =
							(half +
								(srcSamples[srcBase + 2] ?? 0) * w0 +
								(srcSamples[srcBase + 5] ?? 0) * w1 +
								(srcSamples[srcBase + 8] ?? 0) * w2 +
								(srcSamples[srcBase + 11] ?? 0) * w3) >>
							prec
						ring[dst] = r < 0 ? 0 : r > 255 ? 255 : r
						ring[dst + 1] = g < 0 ? 0 : g > 255 ? 255 : g
						ring[dst + 2] = b < 0 ? 0 : b > 255 ? 255 : b
					} else {
						let sumR = half
						let sumG = half
						let sumB = half
						for (let xt = 0; xt < countX; xt += 1) {
							const weight = xWeights[wBaseX + xt] ?? 0
							const s = srcBase + xt * 3
							sumR += (srcSamples[s] ?? 0) * weight
							sumG += (srcSamples[s + 1] ?? 0) * weight
							sumB += (srcSamples[s + 2] ?? 0) * weight
						}
						const r = sumR >> prec
						const g = sumG >> prec
						const b = sumB >> prec
						ring[dst] = r < 0 ? 0 : r > 255 ? 255 : r
						ring[dst + 1] = g < 0 ? 0 : g > 255 ? 255 : g
						ring[dst + 2] = b < 0 ? 0 : b > 255 ? 255 : b
					}
				}
			}
		}
		const dstRowBase = row * dstStride
		if (countY === 4) {
			const t0 = tapOffsets[0] ?? 0
			const t1 = tapOffsets[1] ?? 0
			const t2 = tapOffsets[2] ?? 0
			const t3 = tapOffsets[3] ?? 0
			const w0 = yWeights[wBaseY] ?? 0
			const w1 = yWeights[wBaseY + 1] ?? 0
			const w2 = yWeights[wBaseY + 2] ?? 0
			const w3 = yWeights[wBaseY + 3] ?? 0
			for (let col = 0; col < width; col += 1) {
				const colOff = col * 3
				const s0 = t0 + colOff
				const s1 = t1 + colOff
				const s2 = t2 + colOff
				const s3 = t3 + colOff
				const r =
					(half +
						(ring[s0] ?? 0) * w0 +
						(ring[s1] ?? 0) * w1 +
						(ring[s2] ?? 0) * w2 +
						(ring[s3] ?? 0) * w3) >>
					prec
				const g =
					(half +
						(ring[s0 + 1] ?? 0) * w0 +
						(ring[s1 + 1] ?? 0) * w1 +
						(ring[s2 + 1] ?? 0) * w2 +
						(ring[s3 + 1] ?? 0) * w3) >>
					prec
				const b =
					(half +
						(ring[s0 + 2] ?? 0) * w0 +
						(ring[s1 + 2] ?? 0) * w1 +
						(ring[s2 + 2] ?? 0) * w2 +
						(ring[s3 + 2] ?? 0) * w3) >>
					prec
				const dst = dstRowBase + colOff
				out[dst] = r < 0 ? 0 : r > 255 ? 255 : r
				out[dst + 1] = g < 0 ? 0 : g > 255 ? 255 : g
				out[dst + 2] = b < 0 ? 0 : b > 255 ? 255 : b
			}
		} else {
			for (let col = 0; col < width; col += 1) {
				const colOff = col * 3
				let sumR = half
				let sumG = half
				let sumB = half
				for (let tap = 0; tap < countY; tap += 1) {
					const weight = yWeights[wBaseY + tap] ?? 0
					const s = (tapOffsets[tap] ?? 0) + colOff
					sumR += (ring[s] ?? 0) * weight
					sumG += (ring[s + 1] ?? 0) * weight
					sumB += (ring[s + 2] ?? 0) * weight
				}
				const dst = dstRowBase + colOff
				const r = sumR >> prec
				const g = sumG >> prec
				const b = sumB >> prec
				out[dst] = r < 0 ? 0 : r > 255 ? 255 : r
				out[dst + 1] = g < 0 ? 0 : g > 255 ? 255 : g
				out[dst + 2] = b < 0 ? 0 : b > 255 ? 255 : b
			}
		}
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
	const targetBytes = width * height * 3
	if (!Number.isSafeInteger(targetBytes) || targetBytes > PNG_SAMPLE_LIMIT) {
		throw new ImageError(
			`Target resize output (${width}x${height}, ${targetBytes} bytes) exceeds PNG_SAMPLE_LIMIT (${PNG_SAMPLE_LIMIT}).`,
			{ code: 'LIMIT', context: { width, height, bytes: targetBytes, limit: PNG_SAMPLE_LIMIT } },
		)
	}
	const srcSamples = raster.samples
	const srcWidth = raster.width
	const srcHeight = raster.height
	const srcStride = srcWidth * 3
	const dstStride = width * 3
	const scaleX = srcWidth / width
	const scaleY = srcHeight / height
	const maxTapsX = Math.ceil(scaleX) + 2
	const xStart = new Int32Array(width)
	const xCount = new Int32Array(width)
	const xWeights = new Int32Array(width * maxTapsX)
	const prec = RESAMPLE_PRECISION
	const scaleFixed = 1 << prec
	const half = 1 << (prec - 1)
	for (let dstX = 0; dstX < width; dstX += 1) {
		const x0 = dstX * scaleX
		const x1 = (dstX + 1) * scaleX
		const first = Math.max(0, Math.floor(x0))
		const last = Math.min(srcWidth - 1, Math.floor(Math.max(x0, x1 - 1e-12)))
		const count = last - first + 1
		xStart[dstX] = first
		xCount[dstX] = count
		let sumW = 0
		for (let tap = 0; tap < count; tap += 1) {
			const sx = first + tap
			const overlap = Math.min(sx + 1, x1) - Math.max(sx, x0)
			sumW += overlap > 0 ? overlap : 1
		}
		const wBase = dstX * maxTapsX
		for (let tap = 0; tap < count; tap += 1) {
			const sx = first + tap
			const overlap = Math.min(sx + 1, x1) - Math.max(sx, x0)
			const w = (overlap > 0 ? overlap : 1) / sumW
			xWeights[wBase + tap] = Math.round(w * scaleFixed)
		}
	}

	const maxTapsY = Math.ceil(scaleY) + 2
	const ringSlots = Math.min(srcHeight, maxTapsY)
	const ring = new Float64Array(ringSlots * dstStride)
	const slotRow = new Int32Array(ringSlots).fill(-1)
	const tapOffsets = new Int32Array(maxTapsY)
	const tapWeightsY = new Float64Array(maxTapsY)
	const output = new Uint8Array(targetBytes)

	for (let dstY = 0; dstY < height; dstY += 1) {
		const y0 = dstY * scaleY
		const y1 = (dstY + 1) * scaleY
		const firstY = Math.max(0, Math.floor(y0))
		const lastY = Math.min(srcHeight - 1, Math.floor(Math.max(y0, y1 - 1e-12)))
		const countY = lastY - firstY + 1
		let sumWY = 0
		for (let tap = 0; tap < countY; tap += 1) {
			const sy = firstY + tap
			const overlap = Math.min(sy + 1, y1) - Math.max(sy, y0)
			const wy = overlap > 0 ? overlap : 1
			tapWeightsY[tap] = wy
			sumWY += wy
			const slot = sy % ringSlots
			const ringRowBase = slot * dstStride
			tapOffsets[tap] = ringRowBase
			if (slotRow[slot] !== sy) {
				slotRow[slot] = sy
				const srcRowBase = sy * srcStride
				for (let col = 0; col < width; col += 1) {
					const firstX = xStart[col] ?? 0
					const countX = xCount[col] ?? 0
					const wBaseX = col * maxTapsX
					const srcBase = srcRowBase + firstX * 3
					let sumR = 0
					let sumG = 0
					let sumB = 0
					for (let xt = 0; xt < countX; xt += 1) {
						const weight = xWeights[wBaseX + xt] ?? 0
						const s = srcBase + xt * 3
						sumR += (srcSamples[s] ?? 0) * weight
						sumG += (srcSamples[s + 1] ?? 0) * weight
						sumB += (srcSamples[s + 2] ?? 0) * weight
					}
					const dst = ringRowBase + col * 3
					ring[dst] = sumR
					ring[dst + 1] = sumG
					ring[dst + 2] = sumB
				}
			}
		}
		const invSumWY = 1 / sumWY
		const dstRowBase = dstY * dstStride
		for (let col = 0; col < width; col += 1) {
			const colOff = col * 3
			let sumR = half
			let sumG = half
			let sumB = half
			for (let tap = 0; tap < countY; tap += 1) {
				const wy = (tapWeightsY[tap] ?? 0) * invSumWY
				const s = (tapOffsets[tap] ?? 0) + colOff
				sumR += (ring[s] ?? 0) * wy
				sumG += (ring[s + 1] ?? 0) * wy
				sumB += (ring[s + 2] ?? 0) * wy
			}
			const dst = dstRowBase + colOff
			const r = Math.floor(sumR / scaleFixed)
			const g = Math.floor(sumG / scaleFixed)
			const b = Math.floor(sumB / scaleFixed)
			output[dst] = r < 0 ? 0 : r > 255 ? 255 : r
			output[dst + 1] = g < 0 ? 0 : g > 255 ? 255 : g
			output[dst + 2] = b < 0 ? 0 : b > 255 ? 255 : b
		}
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
	const srcWidth = raster.width
	const srcHeight = raster.height
	const srcSamples = raster.samples
	const srcStride = srcWidth * 3
	const dstStride = width * 3
	const samples = new Uint8Array(height * dstStride)
	for (let dstY = 0; dstY < height; dstY += 1) {
		const startY = dstY * factor
		const rows = Math.min(factor, srcHeight - startY)
		const dstRowBase = dstY * dstStride
		for (let dstX = 0; dstX < width; dstX += 1) {
			const startX = dstX * factor
			const cols = Math.min(factor, srcWidth - startX)
			const area = rows * cols
			const srcColBase = startX * 3
			let sumR = 0
			let sumG = 0
			let sumB = 0
			for (let dy = 0; dy < rows; dy += 1) {
				const rowOffset = (startY + dy) * srcStride + srcColBase
				for (let dx = 0; dx < cols; dx += 1) {
					const src = rowOffset + dx * 3
					sumR += srcSamples[src] ?? 0
					sumG += srcSamples[src + 1] ?? 0
					sumB += srcSamples[src + 2] ?? 0
				}
			}
			const dst = dstRowBase + dstX * 3
			samples[dst] = Math.round(sumR / area)
			samples[dst + 1] = Math.round(sumG / area)
			samples[dst + 2] = Math.round(sumB / area)
		}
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
	const [bgR, bgG, bgB] = background
	const dstStride = width * 3
	const hasBackground = bgR !== 0 || bgG !== 0 || bgB !== 0
	const bgUniform = bgR === bgG && bgG === bgB
	const bgRow =
		hasBackground && !bgUniform
			? Uint8Array.from({ length: dstStride }, (_, index) => {
					const channel = index % 3
					return channel === 0 ? bgR : channel === 1 ? bgG : bgB
				})
			: undefined
	const clipped = layers.flatMap((layer) => {
		const dstX0 = Math.max(0, layer.x)
		const dstY0 = Math.max(0, layer.y)
		const dstX1 = Math.min(width, layer.x + layer.raster.width)
		const dstY1 = Math.min(height, layer.y + layer.raster.height)
		if (dstX0 >= dstX1 || dstY0 >= dstY1) return []
		return [
			{
				dstX0,
				dstY0,
				dstX1,
				dstY1,
				srcX0: dstX0 - layer.x,
				srcY0: dstY0 - layer.y,
				srcStride: layer.raster.width * 3,
				srcSamples: layer.raster.samples,
			},
		]
	})
	if (clipped.length === 0) {
		if (hasBackground) {
			if (bgUniform) {
				samples.fill(bgR)
			} else if (bgRow !== undefined) {
				for (let row = 0; row < height; row += 1) {
					samples.set(bgRow, row * dstStride)
				}
			}
		}
		return { width, height, samples }
	}
	const yCuts = [
		...new Set([0, height, ...clipped.flatMap((item) => [item.dstY0, item.dstY1])]),
	].toSorted((a, b) => a - b)
	const bands = yCuts.slice(0, -1).map((bandY0, bandIndex) => {
		const bandY1 = yCuts[bandIndex + 1] ?? height
		const active = clipped.filter((item) => item.dstY0 <= bandY0 && item.dstY1 >= bandY1)
		const xCuts = [
			...new Set([0, width, ...active.flatMap((item) => [item.dstX0, item.dstX1])]),
		].toSorted((a, b) => a - b)
		const spans = xCuts.slice(0, -1).map((x0, spanIndex) => {
			const x1 = xCuts[spanIndex + 1] ?? width
			return {
				x0,
				x1,
				layer: active.findLast((item) => item.dstX0 <= x0 && item.dstX1 >= x1),
			}
		})
		return { bandY0, bandY1, spans }
	})
	for (let bandIndex = 0; bandIndex < bands.length; bandIndex += 1) {
		const band = bands[bandIndex]
		if (band === undefined) continue
		const { bandY0, bandY1, spans } = band
		const spanCount = spans.length
		for (let row = bandY0; row < bandY1; row += 1) {
			const dstRowBase = row * dstStride
			for (let spanIndex = 0; spanIndex < spanCount; spanIndex += 1) {
				const span = spans[spanIndex]
				if (span === undefined) continue
				const dstStart = dstRowBase + span.x0 * 3
				const copyBytes = (span.x1 - span.x0) * 3
				const layer = span.layer
				if (layer !== undefined) {
					const srcStart =
						(layer.srcY0 + row - layer.dstY0) * layer.srcStride +
						(layer.srcX0 + span.x0 - layer.dstX0) * 3
					samples.set(layer.srcSamples.subarray(srcStart, srcStart + copyBytes), dstStart)
				} else if (hasBackground) {
					if (bgUniform) {
						samples.fill(bgR, dstStart, dstStart + copyBytes)
					} else if (bgRow !== undefined) {
						samples.set(bgRow.subarray(span.x0 * 3, span.x1 * 3), dstStart)
					}
				}
			}
		}
	}
	return { width, height, samples }
}

/**
 * Expands a printable-ASCII codebook into `classes * codebook.length` signed 64-bit wrapped weights.
 *
 * @param codebook - Non-empty printable-ASCII codebook (`32..126`)
 * @param classes - Positive integer number of class rows to generate
 * @param exponent - Starting integer exponent for class row 0. Default: `RASTER_HEAD_EXPONENT` (`11`)
 * @returns Flat row-major `Float64Array` of length `classes * codebook.length`
 *
 * @example
 * ```ts
 * expandCodebookWeights('AB', 2, 11).length // 4
 * ```
 */
export function expandCodebookWeights(
	codebook: string,
	classes: number,
	exponent: number = RASTER_HEAD_EXPONENT,
): Float64Array {
	if (!isRasterCodebook(codebook)) {
		throw new ImageError(
			'Codebook must be a non-empty string of printable ASCII characters (32..126).',
			{ code: 'ARGUMENT' },
		)
	}
	if (!isSafeInteger(classes) || classes < 1) {
		throw new ImageError('Class count must be a positive safe integer.', {
			code: 'ARGUMENT',
			context: { classes },
		})
	}
	if (!isSafeInteger(exponent) || exponent < 1) {
		throw new ImageError('Exponent must be a positive safe integer.', {
			code: 'ARGUMENT',
			context: { exponent },
		})
	}
	const half = 1n << 63n
	const modulus = 1n << 64n
	const count = codebook.length
	const table = new Float64Array(classes * count)
	for (let row = 0; row < classes; row += 1) {
		const exp = BigInt(exponent + row)
		const rowOffset = row * count
		for (let col = 0; col < count; col += 1) {
			const byteValue = BigInt(codebook.charCodeAt(col) & 0xff)
			const wrapped = ((byteValue ** exp + half) % modulus) - half
			table[rowOffset + col] = Number(wrapped)
		}
	}
	return table
}

/**
 * Folds frequency-domain class weights into a row-major `[classes, width * height * 6]` curvature matrix.
 *
 * @param weights - Flat frequency-domain weights of length `classes * modes`
 * @param classes - Positive integer class count
 * @param modes - Positive integer mode count per class
 * @param width - Raster width in pixels (`>= 2`)
 * @param height - Raster height in pixels (`>= 2`)
 * @param slice - Spatial frequency slice stride (`>= 1`). Default: `RASTER_HEAD_SLICE` (`3`)
 * @returns Folded `Float64Array` of length `classes * width * height * RASTER_HEAD_CHANNELS`
 *
 * @example
 * ```ts
 * foldRasterWeights(new Float64Array(2 * 6), 2, 6, 4, 4).length // 192
 * ```
 */
export function foldRasterWeights(
	weights: Float64Array,
	classes: number,
	modes: number,
	width: number,
	height: number,
	slice: number = RASTER_HEAD_SLICE,
): Float64Array {
	if (!(weights instanceof Float64Array)) {
		throw new ImageError('Weights must be a Float64Array.', { code: 'ARGUMENT' })
	}
	if (!isSafeInteger(classes) || classes < 1) {
		throw new ImageError('Class count must be a positive safe integer.', {
			code: 'ARGUMENT',
			context: { classes },
		})
	}
	if (!isSafeInteger(modes) || modes < 1) {
		throw new ImageError('Mode count must be a positive safe integer.', {
			code: 'ARGUMENT',
			context: { modes },
		})
	}
	if (!isSafeInteger(width) || width < 2 || !isSafeInteger(height) || height < 2) {
		throw new ImageError('Raster dimensions must be safe integers >= 2.', {
			code: 'ARGUMENT',
			context: { width, height },
		})
	}
	if (!isSafeInteger(slice) || slice < 1) {
		throw new ImageError('Slice stride must be a positive safe integer.', {
			code: 'ARGUMENT',
			context: { slice },
		})
	}
	if (weights.length !== classes * modes) {
		throw new ImageError(
			`Weights length ${weights.length} does not equal classes * modes (${classes * modes}).`,
			{ code: 'ARGUMENT', context: { length: weights.length, classes, modes } },
		)
	}
	for (let index = 0; index < weights.length; index += 1) {
		const value = weights[index] ?? NaN
		if (!Number.isFinite(value)) {
			throw new ImageError(`Weight at index ${index} must be finite.`, {
				code: 'ARGUMENT',
				context: { index },
			})
		}
	}
	const channels = RASTER_HEAD_CHANNELS
	const pixelCount = width * height
	const foldedWidth = pixelCount * channels
	const spanX = 2 * (width - 1)
	const spanK = 2 * slice
	let factorAB = 1
	for (let divisor = 2; divisor <= Math.min(spanX, height); divisor += 1) {
		if (spanX % divisor === 0 && height % divisor === 0) factorAB = divisor
	}
	const lcmAB = (spanX / factorAB) * height
	let factorABC = 1
	for (let divisor = 2; divisor <= Math.min(lcmAB, spanK); divisor += 1) {
		if (lcmAB % divisor === 0 && spanK % divisor === 0) factorABC = divisor
	}
	const period = (lcmAB / factorABC) * spanK
	const scale = (2 * Math.PI) / period
	const stepX = period / spanX
	const stepY = period / height
	const stepK = period / slice
	const stepHalf = period / 2
	const sliceSq = 2 * slice * slice
	const cosTable = period <= 4096 ? new Float64Array(period) : undefined
	if (cosTable !== undefined) {
		for (let phase = 0; phase < period; phase += 1) {
			cosTable[phase] = Math.cos(phase * scale)
		}
	}
	const folded = new Float64Array(classes * foldedWidth)
	const basis = new Float64Array(modes)
	for (let pixel = 0; pixel < pixelCount; pixel += 1) {
		const x = pixel % width
		const y = Math.floor(pixel / width)
		for (let channel = 0; channel < channels; channel += 1) {
			const colIndex = pixel * channels + channel
			const highBand = Math.floor(channel / slice)
			for (let mode = 0; mode < modes; mode += 1) {
				const termX = (Math.floor(mode / sliceSq) * x * stepX) % period
				const termY = (y * (Math.floor(mode / spanK) % slice) * stepY) % period
				const termK = (channel * mode * stepK) % period
				const termH = (highBand * Math.floor(mode / slice) * stepHalf) % period
				const phase = (termX + termY + termK + termH) % period
				basis[mode] = cosTable !== undefined ? (cosTable[phase] ?? 0) : Math.cos(phase * scale)
			}
			for (let cls = 0; cls < classes; cls += 1) {
				const srcOffset = cls * modes
				let total = 0
				for (let mode = 0; mode < modes; mode += 1) {
					total += (weights[srcOffset + mode] ?? 0) * (basis[mode] ?? 0)
				}
				folded[cls * foldedWidth + colIndex] = total
			}
		}
	}
	return folded
}

/**
 * Computes a mirrored first- or second-order finite-difference gradient over a flattened raster.
 *
 * @param pixels - Flattened single-channel pixel values of length `width * height`
 * @param width - Raster width in pixels (`>= 2`)
 * @param height - Raster height in pixels (`>= 2`)
 * @param index - Flat pixel index in `0..width * height - 1`
 * @param stride - Outer axis stride (`1` for horizontal, `width` for vertical)
 * @param innerStride - Inner axis stride (`0` for first derivative, `1` or `width` for second derivative)
 * @returns Scaled finite-difference gradient value
 *
 * @example
 * ```ts
 * computeRasterGradient(Uint8Array.of(0, 10, 20, 30), 2, 2, 0, 1, 0) // 20
 * ```
 */
export function computeRasterGradient(
	pixels: ArrayLike<number>,
	width: number,
	height: number,
	index: number,
	stride: number,
	innerStride: number,
): number {
	if (stride !== 1 && stride !== width) {
		throw new ImageError(`Gradient stride ${stride} must equal 1 or width (${width}).`, {
			code: 'ARGUMENT',
			context: { stride, width },
		})
	}
	if (innerStride !== 0 && innerStride !== 1 && innerStride !== width) {
		throw new ImageError(
			`Inner gradient stride ${innerStride} must equal 0, 1, or width (${width}).`,
			{ code: 'ARGUMENT', context: { innerStride, width } },
		)
	}
	const isHorizontal = stride === 1
	const coord = isHorizontal ? index % width : Math.floor(index / width)
	const upper = isHorizontal ? width - 1 : height - 1
	const prev = coord > 0 ? index - stride : index
	const next = coord < upper ? index + stride : index
	const edgeScale = coord === 0 || coord === upper ? 2 : 1
	if (innerStride !== 0) {
		return (
			edgeScale *
			(computeRasterGradient(pixels, width, height, next, innerStride, 0) -
				computeRasterGradient(pixels, width, height, prev, innerStride, 0))
		)
	}
	const nextPixel = pixels[next] ?? 0
	const prevPixel = pixels[prev] ?? 0
	return edgeScale * (nextPixel - prevPixel)
}

/**
 * Scores a single-channel pixel array against a folded `[classes, width * height * 6]` matrix.
 *
 * @param pixels - Flattened single-channel pixels of length `width * height`
 * @param matrix - Folded weight matrix of length `classes * width * height * RASTER_HEAD_CHANNELS`
 * @param bias - Optional per-class additive bias vector of length `classes`
 * @param classes - Positive integer class count
 * @param width - Raster width in pixels (`>= 2`)
 * @param height - Raster height in pixels (`>= 2`)
 * @returns `Float64Array` of length `classes` holding raw class scores
 *
 * @example
 * ```ts
 * scoreRasterHead(new Uint8Array(16), new Float64Array(2 * 16 * 6), undefined, 2, 4, 4).length // 2
 * ```
 */
export function scoreRasterHead(
	pixels: ArrayLike<number>,
	matrix: Float64Array,
	bias: Float64Array | undefined,
	classes: number,
	width: number,
	height: number,
): Float64Array {
	if (!isSafeInteger(classes) || classes < 1) {
		throw new ImageError('Class count must be a positive safe integer.', {
			code: 'ARGUMENT',
			context: { classes },
		})
	}
	if (!isSafeInteger(width) || width < 2 || !isSafeInteger(height) || height < 2) {
		throw new ImageError('Raster dimensions must be safe integers >= 2.', {
			code: 'ARGUMENT',
			context: { width, height },
		})
	}
	const pixelCount = width * height
	const foldedWidth = pixelCount * RASTER_HEAD_CHANNELS
	if (!(matrix instanceof Float64Array) || matrix.length !== classes * foldedWidth) {
		throw new ImageError(
			`Folded matrix must be a Float64Array of length ${classes * foldedWidth}.`,
			{ code: 'ARGUMENT', context: { classes, width, height } },
		)
	}
	if (bias !== undefined && (!(bias instanceof Float64Array) || bias.length !== classes)) {
		throw new ImageError(`Bias must be a Float64Array of length ${classes}.`, {
			code: 'ARGUMENT',
			context: { classes },
		})
	}
	if (pixels === null || typeof pixels !== 'object' || !isSafeInteger(pixels.length)) {
		throw new ImageError('Pixels must be an ArrayLike<number> sequence.', { code: 'ARGUMENT' })
	}
	if (pixels.length !== pixelCount) {
		throw new ImageError(`Expected ${pixelCount} pixels, received ${pixels.length}.`, {
			code: 'ARGUMENT',
			context: { expected: pixelCount, received: pixels.length },
		})
	}
	if (!(pixels instanceof Uint8Array)) {
		for (let pixel = 0; pixel < pixelCount; pixel += 1) {
			const sample = pixels[pixel]
			if (typeof sample !== 'number' || !Number.isFinite(sample)) {
				throw new ImageError(`Pixel at index ${pixel} must be a finite number.`, {
					code: 'ARGUMENT',
					context: { index: pixel },
				})
			}
		}
	}
	const scores = bias !== undefined ? new Float64Array(bias) : new Float64Array(classes)
	const channels = RASTER_HEAD_CHANNELS
	for (let pixel = 0; pixel < pixelCount; pixel += 1) {
		const intensity = pixels[pixel] ?? 0
		if (intensity === 0) continue
		const x = pixel % width
		const mirrorWeight = x === 0 || x === width - 1 ? 1 : 2
		const baseScale = intensity * mirrorWeight
		const colBase = pixel * channels
		for (let channel = 0; channel < channels; channel += 1) {
			const mod = channel % 3
			const curvature =
				mod !== 0
					? computeRasterGradient(
							pixels,
							width,
							height,
							pixel,
							mod === 1 ? width : 1,
							channel < 3 ? width : 1,
						)
					: 2 *
						(computeRasterGradient(pixels, width, height, pixel, 1, 0) -
							computeRasterGradient(pixels, width, height, pixel, width, 0))
			const feature = baseScale * curvature
			const colIndex = colBase + channel
			for (let cls = 0; cls < classes; cls += 1) {
				scores[cls] = (scores[cls] ?? 0) + (matrix[cls * foldedWidth + colIndex] ?? 0) * feature
			}
		}
	}
	return scores
}

/**
 * Selects the winning class label from raw scores under `'min'` or `'max'` polarity, keeping the first label on ties.
 *
 * @param scores - Class score array matching `labels.length`
 * @param labels - Non-empty list of unique non-empty class labels
 * @param polarity - `'min'` selects argmin; `'max'` selects argmax
 * @returns Winning class label
 *
 * @example
 * ```ts
 * selectRasterLabel(Float64Array.of(3, -1, 2), ['a', 'b', 'c'], 'min') // 'b'
 * ```
 */
export function selectRasterLabel(
	scores: ArrayLike<number>,
	labels: readonly string[],
	polarity: RasterHeadPolarity,
): string {
	if (!isRasterHeadLabels(labels)) {
		throw new ImageError('Labels must be a non-empty array of unique non-empty strings.', {
			code: 'ARGUMENT',
		})
	}
	if (!isRasterHeadPolarity(polarity)) {
		throw new ImageError("Polarity must be 'min' or 'max'.", {
			code: 'ARGUMENT',
			context: { polarity },
		})
	}
	if (scores === null || typeof scores !== 'object' || scores.length !== labels.length) {
		throw new ImageError(`Scores length must equal labels length (${labels.length}).`, {
			code: 'ARGUMENT',
		})
	}
	const initial = scores[0]
	if (typeof initial !== 'number' || !Number.isFinite(initial)) {
		throw new ImageError('Score at index 0 must be a finite number.', {
			code: 'ARGUMENT',
			context: { index: 0 },
		})
	}
	let bestIndex = 0
	let bestScore = initial
	for (let index = 1; index < labels.length; index += 1) {
		const candidate = scores[index]
		if (typeof candidate !== 'number' || !Number.isFinite(candidate)) {
			throw new ImageError(`Score at index ${index} must be a finite number.`, {
				code: 'ARGUMENT',
				context: { index },
			})
		}
		if (polarity === 'min' ? candidate < bestScore : candidate > bestScore) {
			bestScore = candidate
			bestIndex = index
		}
	}
	return labels[bestIndex] ?? labels[0] ?? ''
}

/**
 * Converts an 8-bit RGB24 {@link Raster} into a single-channel Rec. 601 luminance byte array.
 *
 * @param raster - Valid 8-bit RGB24 raster
 * @returns `Uint8Array` of length `raster.width * raster.height` with luminance values in `0..255`
 *
 * @example
 * ```ts
 * rasterToLuma({ width: 1, height: 1, samples: Uint8Array.of(255, 255, 255) })[0] // 255
 * ```
 */
export function rasterToLuma(raster: Raster): Uint8Array<ArrayBuffer> {
	if (!isRaster(raster)) {
		throw new ImageError('Input must be a valid RGB24 Raster.', { code: 'ARGUMENT' })
	}
	const pixelCount = raster.width * raster.height
	const luma = new Uint8Array(pixelCount)
	const samples = raster.samples
	for (let pixel = 0; pixel < pixelCount; pixel += 1) {
		const offset = pixel * 3
		const red = samples[offset] ?? 0
		const green = samples[offset + 1] ?? 0
		const blue = samples[offset + 2] ?? 0
		luma[pixel] = Math.min(255, Math.max(0, Math.round(0.299 * red + 0.587 * green + 0.114 * blue)))
	}
	return luma
}

/**
 * Computes the plateau-midpoint Otsu binarization threshold over a single-channel 8-bit luma array.
 *
 * @remarks
 * Tracks the first and last thresholds attaining the maximum between-class variance and returns
 * their integer midpoint, so bimodal images with wide flat plateaus (such as pure red on white)
 * resolve cleanly to the center rather than the lower edge. Callers treat `luma <= threshold` as
 * foreground.
 *
 * @param luma - Non-empty single-channel 8-bit pixel buffer
 * @returns Integer threshold in `0..255` (`127` for completely uniform buffers)
 *
 * @example
 * ```ts
 * computeOtsuThreshold(Uint8Array.of(76, 76, 255, 255)) // 165
 * ```
 */
export function computeOtsuThreshold(luma: Uint8Array): number {
	if (!isUint8Array(luma) || luma.length === 0) {
		throw new ImageError('Otsu thresholding requires a non-empty Uint8Array.', { code: 'ARGUMENT' })
	}
	const hist = new Uint32Array(256)
	const total = luma.length
	for (let index = 0; index < total; index += 1) {
		const value = luma[index] ?? 0
		hist[value] = (hist[value] ?? 0) + 1
	}
	let totalSum = 0
	for (let level = 0; level < 256; level += 1) {
		totalSum += level * (hist[level] ?? 0)
	}
	let weightBg = 0
	let sumBg = 0
	let bestScore = -1
	let firstBest = 0
	let lastBest = 0
	for (let threshold = 0; threshold < 256; threshold += 1) {
		const count = hist[threshold] ?? 0
		weightBg += count
		if (weightBg === 0) continue
		const weightFg = total - weightBg
		if (weightFg === 0) break
		sumBg += threshold * count
		const meanBg = sumBg / weightBg
		const meanFg = (totalSum - sumBg) / weightFg
		const diff = meanBg - meanFg
		const score = weightBg * weightFg * diff * diff
		const tolerance = Math.max(1e-12, bestScore * 1e-12)
		if (score > bestScore + tolerance) {
			bestScore = score
			firstBest = threshold
			lastBest = threshold
		} else if (bestScore >= 0 && Math.abs(score - bestScore) <= tolerance) {
			lastBest = threshold
		}
	}
	return bestScore < 0 ? 127 : Math.floor((firstBest + lastBest) / 2)
}

/**
 * Binarizes an {@link IntegralRasterInterface} using local adaptive Sauvola thresholding.
 *
 * @param integral - Summed-area table over an 8-bit single-channel luminance raster
 * @param options - Optional odd window side (`15`), sensitivity weight (`0.5`), and range (`128`)
 * @returns `Uint8Array` of length `width * height` holding `1` for foreground and `0` for background
 *
 * @example
 * ```ts
 * const mask = binarizeSauvola(createIntegralRaster(luma, 32, 32), { window: 15 })
 * ```
 */
export function binarizeSauvola(
	integral: IntegralRasterInterface,
	options?: SauvolaOptions,
): Uint8Array<ArrayBuffer> {
	if (
		!isObject(integral) ||
		!isSafeInteger(integral.width) ||
		integral.width < 1 ||
		!isSafeInteger(integral.height) ||
		integral.height < 1 ||
		!isFunction(integral.sum) ||
		!isFunction(integral.variance)
	) {
		throw new ImageError('Sauvola binarization requires a valid IntegralRasterInterface.', {
			code: 'ARGUMENT',
		})
	}
	const side = options?.window ?? 15
	const weight = options?.weight ?? 0.5
	const range = options?.range ?? 128
	if (!isSafeInteger(side) || side < 3 || side % 2 === 0) {
		throw new ImageError('Sauvola window must be an odd safe integer >= 3.', {
			code: 'ARGUMENT',
			context: { window: side },
		})
	}
	if (!isFiniteNumber(weight) || weight < 0 || Object.is(weight, -0)) {
		throw new ImageError('Sauvola weight must be a non-negative finite number.', {
			code: 'ARGUMENT',
			context: { weight },
		})
	}
	if (!isFiniteNumber(range) || range <= 0) {
		throw new ImageError('Sauvola range must be a positive finite number.', {
			code: 'ARGUMENT',
			context: { range },
		})
	}
	const width = integral.width
	const height = integral.height
	const half = (side - 1) / 2
	const output = new Uint8Array(width * height)
	for (let y = 0; y < height; y += 1) {
		const y0 = Math.max(0, y - half)
		const y1 = Math.min(height, y + half + 1)
		const boxH = y1 - y0
		const rowOffset = y * width
		for (let x = 0; x < width; x += 1) {
			const x0 = Math.max(0, x - half)
			const x1 = Math.min(width, x + half + 1)
			const boxW = x1 - x0
			const mean = integral.sum(x0, y0, boxW, boxH) / (boxW * boxH)
			const std = Math.sqrt(integral.variance(x0, y0, boxW, boxH))
			const cutoff = mean * (1 + weight * (std / range - 1))
			const value = integral.sum(x, y, 1, 1)
			output[rowOffset + x] = value <= cutoff ? 1 : 0
		}
	}
	return output
}

/**
 * Segments an {@link IntegralRasterInterface} into axis-aligned foreground blocks by recursive XY-cut.
 *
 * @param integral - Summed-area table over an 8-bit single-channel luminance raster
 * @param options - Optional foreground threshold, minimum split gap, block floor, depth cap, and density floor
 * @returns Ordered list of detected {@link LayoutBlock} regions sorted top-to-bottom, left-to-right
 *
 * @example
 * ```ts
 * const blocks = segmentRasterLayout(createIntegralRaster(luma, 100, 100), { threshold: 165 })
 * ```
 */
export function segmentRasterLayout(
	integral: IntegralRasterInterface,
	options?: LayoutSegmentOptions,
): readonly LayoutBlock[] {
	if (
		!isObject(integral) ||
		!isSafeInteger(integral.width) ||
		integral.width < 1 ||
		!isSafeInteger(integral.height) ||
		integral.height < 1 ||
		!isFunction(integral.sum) ||
		!isFunction(integral.variance)
	) {
		throw new ImageError('Layout segmentation requires a valid IntegralRasterInterface.', {
			code: 'ARGUMENT',
		})
	}
	const gap = options?.gap ?? 8
	const floor = options?.floor ?? 16
	const maxDepth = options?.depth ?? 16
	const minDensity = options?.density ?? 0
	if (!isSafeInteger(gap) || gap < 1) {
		throw new ImageError('Layout gap must be a positive safe integer.', {
			code: 'ARGUMENT',
			context: { gap },
		})
	}
	if (!isSafeInteger(floor) || floor < 1) {
		throw new ImageError('Layout floor must be a positive safe integer.', {
			code: 'ARGUMENT',
			context: { floor },
		})
	}
	if (!isSafeInteger(maxDepth) || maxDepth < 0) {
		throw new ImageError('Layout depth must be a non-negative safe integer.', {
			code: 'ARGUMENT',
			context: { depth: maxDepth },
		})
	}
	if (
		!isFiniteNumber(minDensity) ||
		minDensity < 0 ||
		minDensity > 1 ||
		Object.is(minDensity, -0)
	) {
		throw new ImageError('Layout density must be a finite number in [0, 1].', {
			code: 'ARGUMENT',
			context: { density: minDensity },
		})
	}
	if (
		options?.threshold !== undefined &&
		(!isFiniteNumber(options.threshold) || options.threshold < 0 || options.threshold > 255)
	) {
		throw new ImageError('Layout threshold must be a finite number in [0, 255].', {
			code: 'ARGUMENT',
			context: { threshold: options.threshold },
		})
	}
	const width = integral.width
	const height = integral.height
	const threshold =
		options?.threshold !== undefined
			? options.threshold
			: computeOtsuThreshold(
					Uint8Array.from({ length: width * height }, (_, index) =>
						integral.sum(index % width, Math.floor(index / width), 1, 1),
					),
				)
	const blocks: LayoutBlock[] = []
	const worklist: Array<{
		readonly x: number
		readonly y: number
		readonly width: number
		readonly height: number
		readonly level: number
	}> = [{ x: 0, y: 0, width, height, level: 0 }]

	while (worklist.length > 0) {
		const region = worklist.pop()
		if (region === undefined) continue
		const fullArea = region.width * region.height
		const fullSum = integral.sum(region.x, region.y, region.width, region.height)
		if (fullSum >= fullArea * 255) continue
		if (
			fullSum > threshold * fullArea &&
			integral.variance(region.x, region.y, region.width, region.height) === 0
		) {
			continue
		}

		let minY = region.height
		let maxY = -1
		for (let dy = 0; dy < region.height; dy += 1) {
			const rowSum = integral.sum(region.x, region.y + dy, region.width, 1)
			const blank =
				rowSum >= region.width * 255 ||
				(rowSum > threshold * region.width &&
					integral.variance(region.x, region.y + dy, region.width, 1) === 0)
			if (!blank) {
				if (dy < minY) minY = dy
				maxY = dy
			}
		}
		if (maxY < minY) continue

		const tightY = region.y + minY
		const tightH = maxY - minY + 1
		let minX = region.width
		let maxX = -1
		for (let dx = 0; dx < region.width; dx += 1) {
			const colSum = integral.sum(region.x + dx, tightY, 1, tightH)
			const blank =
				colSum >= tightH * 255 ||
				(colSum > threshold * tightH && integral.variance(region.x + dx, tightY, 1, tightH) === 0)
			if (!blank) {
				if (dx < minX) minX = dx
				maxX = dx
			}
		}
		if (maxX < minX) continue

		const tightX = region.x + minX
		const tightW = maxX - minX + 1
		if (tightW < floor || tightH < floor) continue

		const rowLimit = region.level < maxDepth ? tightH : 0
		let bestRowGap = 0
		let bestRowSplit = -1
		let rowRunStart = -1
		for (let dy = 0; dy < rowLimit; dy += 1) {
			const rowSum = integral.sum(tightX, tightY + dy, tightW, 1)
			const blank =
				rowSum >= tightW * 255 ||
				(rowSum > threshold * tightW && integral.variance(tightX, tightY + dy, tightW, 1) === 0)
			if (blank) {
				if (rowRunStart < 0) rowRunStart = dy
				const runLen = dy - rowRunStart + 1
				if (runLen > bestRowGap) {
					bestRowGap = runLen
					bestRowSplit = rowRunStart + Math.floor(runLen / 2)
				}
			} else {
				rowRunStart = -1
			}
		}
		const colLimit = region.level < maxDepth ? tightW : 0
		let bestColGap = 0
		let bestColSplit = -1
		let colRunStart = -1
		for (let dx = 0; dx < colLimit; dx += 1) {
			const colSum = integral.sum(tightX + dx, tightY, 1, tightH)
			const blank =
				colSum >= tightH * 255 ||
				(colSum > threshold * tightH && integral.variance(tightX + dx, tightY, 1, tightH) === 0)
			if (blank) {
				if (colRunStart < 0) colRunStart = dx
				const runLen = dx - colRunStart + 1
				if (runLen > bestColGap) {
					bestColGap = runLen
					bestColSplit = colRunStart + Math.floor(runLen / 2)
				}
			} else {
				colRunStart = -1
			}
		}

		if (bestRowGap >= gap || bestColGap >= gap) {
			if (bestColGap >= gap && bestColGap > bestRowGap && bestColSplit > 0) {
				worklist.push({
					x: tightX + bestColSplit,
					y: tightY,
					width: tightW - bestColSplit,
					height: tightH,
					level: region.level + 1,
				})
				worklist.push({
					x: tightX,
					y: tightY,
					width: bestColSplit,
					height: tightH,
					level: region.level + 1,
				})
				continue
			}
			if (bestRowGap >= gap && bestRowSplit > 0) {
				worklist.push({
					x: tightX,
					y: tightY + bestRowSplit,
					width: tightW,
					height: tightH - bestRowSplit,
					level: region.level + 1,
				})
				worklist.push({
					x: tightX,
					y: tightY,
					width: tightW,
					height: bestRowSplit,
					level: region.level + 1,
				})
				continue
			}
		}

		const area = tightW * tightH
		const boxSum = integral.sum(tightX, tightY, tightW, tightH)
		const darkEstimate =
			threshold >= 255 ? 1 : Math.max(0, Math.min(1, (255 - boxSum / area) / (255 - threshold)))
		if (darkEstimate >= minDensity) {
			blocks.push({ x: tightX, y: tightY, width: tightW, height: tightH, density: darkEstimate })
		}
	}

	return blocks.toSorted((left, right) =>
		left.y !== right.y ? left.y - right.y : left.x - right.x,
	)
}

/**
 * Computes a 64-bit box-averaged perceptual difference hash (`dHash`) over a single-channel luma array.
 *
 * @param luma - Flattened 8-bit single-channel pixels of length `width * height`
 * @param width - Raster width in pixels (`>= 1`)
 * @param height - Raster height in pixels (`>= 1`)
 * @returns Unsigned 64-bit difference hash (`0n..2n**64n - 1n`)
 *
 * @example
 * ```ts
 * computeDifferenceHash(new Uint8Array(64), 8, 8) // 0n
 * ```
 */
export function computeDifferenceHash(luma: Uint8Array, width: number, height: number): bigint {
	if (!isUint8Array(luma)) {
		throw new ImageError('Difference hash requires a Uint8Array luma buffer.', {
			code: 'ARGUMENT',
		})
	}
	if (!isSafeInteger(width) || width < 1 || !isSafeInteger(height) || height < 1) {
		throw new ImageError('Difference hash dimensions must be positive safe integers.', {
			code: 'ARGUMENT',
			context: { width, height },
		})
	}
	const total = width * height
	if (!isSafeInteger(total) || luma.length !== total) {
		throw new ImageError(`Expected ${total} luma bytes, received ${luma.length}.`, {
			code: 'ARGUMENT',
			context: { expected: total, received: luma.length },
		})
	}
	const cols = 9
	const rows = 8
	const grid = new Float64Array(cols * rows)
	for (let gy = 0; gy < rows; gy += 1) {
		const y0 = Math.floor((gy * height) / rows)
		const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) * height) / rows))
		for (let gx = 0; gx < cols; gx += 1) {
			const x0 = Math.floor((gx * width) / cols)
			const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) * width) / cols))
			let cellSum = 0
			let cellCount = 0
			for (let y = y0; y < Math.min(height, y1); y += 1) {
				const rowOffset = y * width
				for (let x = x0; x < Math.min(width, x1); x += 1) {
					cellSum += luma[rowOffset + x] ?? 0
					cellCount += 1
				}
			}
			grid[gy * cols + gx] = cellCount > 0 ? cellSum / cellCount : 0
		}
	}
	let hash = 0n
	for (let gy = 0; gy < rows; gy += 1) {
		const rowOffset = gy * cols
		for (let gx = 0; gx < cols - 1; gx += 1) {
			const left = grid[rowOffset + gx] ?? 0
			const right = grid[rowOffset + gx + 1] ?? 0
			if (left > right) {
				hash |= 1n << BigInt(gy * 8 + gx)
			}
		}
	}
	return hash
}
