import type {
	ImageDimensions,
	ImageErrorCode,
	ImageFormat,
	ImageLimits,
	ImageMIME,
	ImageRegion,
	InflateDecoderOptions,
	JPEGColorFallback,
	JPEGComponent,
	JPEGDecoderOptions,
	JPEGFrame,
	JPEGRaster,
	PNGChunk,
	PNGDecoderOptions,
	PNGFile,
	PNGFilter,
	PNGHeader,
	PNGRasterOptions,
	Raster,
	RasterComposeOptions,
	RasterDecoderOptions,
	RasterHeadPolarity,
	RasterLayer,
	RGBColor,
} from './types.js'
import {
	holds,
	INTRINSICS,
	isArray,
	isBoolean,
	isNonNegativeInteger,
	isRecord,
	isSafeInteger,
	isString,
	isUint8Array,
} from '@orkestrel/contract'
import {
	IMAGE_ERROR_CODES,
	IMAGE_FORMATS,
	IMAGE_MIMES,
	PNG_FILTERS,
	RASTER_HEAD_POLARITIES,
} from './constants.js'

/**
 * Checks whether an unknown value is a declared {@link ImageErrorCode}.
 *
 * @param value - Value to inspect
 * @returns True if the value is a declared error code; false otherwise
 *
 * @example
 * ```ts
 * isImageErrorCode('FORMAT') // true
 * isImageErrorCode('OTHER') // false
 * ```
 */
export function isImageErrorCode(value: unknown): value is ImageErrorCode {
	return holds(() => IMAGE_ERROR_CODES.some((code) => code === value))
}

/**
 * Checks whether an unknown value is a supported {@link ImageFormat}.
 *
 * @param value - Value to inspect
 * @returns True if the value is a supported image format; false otherwise
 *
 * @example
 * ```ts
 * isImageFormat('png') // true
 * isImageFormat('bmp') // false
 * ```
 */
export function isImageFormat(value: unknown): value is ImageFormat {
	return holds(() => IMAGE_FORMATS.some((format) => format === value))
}

/**
 * Checks whether an unknown value is a supported {@link ImageMIME} media type.
 *
 * @param value - Value to inspect
 * @returns True if the value is a supported image MIME type; false otherwise
 *
 * @example
 * ```ts
 * isImageMIME('image/jpeg') // true
 * isImageMIME('image/bmp') // false
 * ```
 */
export function isImageMIME(value: unknown): value is ImageMIME {
	return holds(() => IMAGE_FORMATS.some((format) => IMAGE_MIMES[format] === value))
}

/**
 * Checks whether an unknown value satisfies the {@link ImageDimensions} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if the value carries positive integer dimensions and a valid format; false otherwise
 *
 * @example
 * ```ts
 * isImageDimensions({ width: 16, height: 16, format: 'png' }) // true
 * ```
 */
export function isImageDimensions(value: unknown): value is ImageDimensions {
	return holds(
		() =>
			isRecord(value) &&
			INTRINSICS.reflect
				.members(value)
				.every((key) => key === 'width' || key === 'height' || key === 'format') &&
			isSafeInteger(value['width']) &&
			value['width'] > 0 &&
			isSafeInteger(value['height']) &&
			value['height'] > 0 &&
			isImageFormat(value['format']),
	)
}

/**
 * Checks whether an unknown value satisfies the {@link ImageLimits} option shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if every present limit is a positive safe integer and no undeclared keys exist; false otherwise
 *
 * @example
 * ```ts
 * isImageLimits({ side: 4096, pixels: 16_777_216 }) // true
 * ```
 */
export function isImageLimits(value: unknown): value is ImageLimits {
	return holds(() => {
		if (!isRecord(value)) return false
		if (
			!INTRINSICS.reflect
				.members(value)
				.every((key) => key === 'side' || key === 'pixels' || key === 'bytes')
		) {
			return false
		}
		const side = value['side']
		const pixels = value['pixels']
		const bytes = value['bytes']
		return (
			(side === undefined || (isSafeInteger(side) && side > 0)) &&
			(pixels === undefined || (isSafeInteger(pixels) && pixels > 0)) &&
			(bytes === undefined || (isSafeInteger(bytes) && bytes > 0))
		)
	})
}

/**
 * Checks whether an unknown value satisfies the {@link ImageRegion} rectangle shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if coordinates are non-negative safe integers and dimensions are positive; false otherwise
 *
 * @example
 * ```ts
 * isImageRegion({ x: 0, y: 0, width: 10, height: 10 }) // true
 * ```
 */
export function isImageRegion(value: unknown): value is ImageRegion {
	return holds(
		() =>
			isRecord(value) &&
			INTRINSICS.reflect
				.members(value)
				.every((key) => key === 'x' || key === 'y' || key === 'width' || key === 'height') &&
			isNonNegativeInteger(value['x']) &&
			isNonNegativeInteger(value['y']) &&
			isSafeInteger(value['width']) &&
			value['width'] > 0 &&
			isSafeInteger(value['height']) &&
			value['height'] > 0,
	)
}

/**
 * Checks whether an unknown value is an 8-bit {@link RGBColor} triple.
 *
 * @param value - Value to inspect
 * @returns True if the value is a dense three-element array of integers from 0 through 255; false otherwise
 *
 * @example
 * ```ts
 * isRGBColor([255, 128, 0]) // true
 * ```
 */
export function isRGBColor(value: unknown): value is RGBColor {
	return holds(() => {
		if (!isArray(value) || value.length !== 3) return false
		if (!(0 in value && 1 in value && 2 in value)) return false
		const red = value[0]
		const green = value[1]
		const blue = value[2]
		return (
			isNonNegativeInteger(red) &&
			red <= 255 &&
			isNonNegativeInteger(green) &&
			green <= 255 &&
			isNonNegativeInteger(blue) &&
			blue <= 255
		)
	})
}

/**
 * Checks whether an unknown value is a valid RGB24 {@link Raster} with matching sample length and no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if dimensions are positive integers and `samples` holds `width * height * 3` bytes; false otherwise
 *
 * @example
 * ```ts
 * isRaster({ width: 1, height: 1, samples: Uint8Array.of(0, 0, 0) }) // true
 * ```
 */
export function isRaster(value: unknown): value is Raster {
	return holds(
		() =>
			isRecord(value) &&
			INTRINSICS.reflect
				.members(value)
				.every((key) => key === 'width' || key === 'height' || key === 'samples') &&
			isSafeInteger(value['width']) &&
			value['width'] > 0 &&
			isSafeInteger(value['height']) &&
			value['height'] > 0 &&
			isUint8Array(value['samples']) &&
			value['samples'].length === value['width'] * value['height'] * 3,
	)
}

/**
 * Checks whether an unknown value satisfies the {@link RasterLayer} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if the value carries a valid raster and finite integer offsets; false otherwise
 *
 * @example
 * ```ts
 * isRasterLayer({ raster: { width: 1, height: 1, samples: Uint8Array.of(0, 0, 0) }, x: 0, y: 0 }) // true
 * ```
 */
export function isRasterLayer(value: unknown): value is RasterLayer {
	return holds(
		() =>
			isRecord(value) &&
			INTRINSICS.reflect
				.members(value)
				.every((key) => key === 'raster' || key === 'x' || key === 'y') &&
			isRaster(value['raster']) &&
			isSafeInteger(value['x']) &&
			isSafeInteger(value['y']),
	)
}

/**
 * Checks whether an unknown value satisfies the {@link RasterComposeOptions} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if dimensions, layers, and optional background and limits are valid; false otherwise
 *
 * @example
 * ```ts
 * isRasterComposeOptions({ width: 16, height: 16, layers: [] }) // true
 * ```
 */
export function isRasterComposeOptions(value: unknown): value is RasterComposeOptions {
	return holds(() => {
		if (!isRecord(value)) return false
		if (
			!INTRINSICS.reflect
				.members(value)
				.every(
					(key) =>
						key === 'width' ||
						key === 'height' ||
						key === 'layers' ||
						key === 'background' ||
						key === 'limits',
				)
		) {
			return false
		}
		const width = value['width']
		const height = value['height']
		const layers = value['layers']
		const background = value['background']
		const limits = value['limits']
		return (
			isSafeInteger(width) &&
			width > 0 &&
			isSafeInteger(height) &&
			height > 0 &&
			isArray(layers) &&
			layers.every((layer) => isRasterLayer(layer)) &&
			(background === undefined || isRGBColor(background)) &&
			(limits === undefined || isImageLimits(limits))
		)
	})
}

/**
 * Checks whether an unknown value is a W3C {@link PNGFilter} code (`0` through `4`).
 *
 * @param value - Value to inspect
 * @returns True if the value is an integer PNG filter code; false otherwise
 *
 * @example
 * ```ts
 * isPNGFilter(4) // true
 * isPNGFilter(5) // false
 * ```
 */
export function isPNGFilter(value: unknown): value is PNGFilter {
	return holds(() => PNG_FILTERS.some((filter) => filter === value))
}

/**
 * Checks whether an unknown value satisfies the {@link PNGHeader} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if the value holds valid PNG header fields; false otherwise
 *
 * @example
 * ```ts
 * isPNGHeader({ width: 8, height: 8, depth: 8, color: 2, interlaced: false }) // true
 * ```
 */
export function isPNGHeader(value: unknown): value is PNGHeader {
	return holds(() => {
		if (!isRecord(value)) return false
		if (
			!INTRINSICS.reflect
				.members(value)
				.every(
					(key) =>
						key === 'width' ||
						key === 'height' ||
						key === 'depth' ||
						key === 'color' ||
						key === 'interlaced',
				)
		) {
			return false
		}
		const width = value['width']
		const height = value['height']
		const depth = value['depth']
		const color = value['color']
		const interlaced = value['interlaced']
		return (
			isSafeInteger(width) &&
			width > 0 &&
			isSafeInteger(height) &&
			height > 0 &&
			(depth === 1 || depth === 2 || depth === 4 || depth === 8 || depth === 16) &&
			(color === 0 || color === 2 || color === 3 || color === 4 || color === 6) &&
			isBoolean(interlaced)
		)
	})
}

/**
 * Checks whether an unknown value satisfies the {@link PNGChunk} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if the value carries a four-character tag and non-negative integer fields; false otherwise
 *
 * @example
 * ```ts
 * isPNGChunk({ tag: 'IHDR', offset: 16, length: 13, crc: 0 }) // true
 * ```
 */
export function isPNGChunk(value: unknown): value is PNGChunk {
	return holds(
		() =>
			isRecord(value) &&
			INTRINSICS.reflect
				.members(value)
				.every((key) => key === 'tag' || key === 'offset' || key === 'length' || key === 'crc') &&
			isString(value['tag']) &&
			value['tag'].length === 4 &&
			isNonNegativeInteger(value['offset']) &&
			isNonNegativeInteger(value['length']) &&
			isNonNegativeInteger(value['crc']) &&
			value['crc'] <= 0xffff_ffff,
	)
}

/**
 * Checks whether an unknown value satisfies the {@link PNGFile} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if the value carries a valid header, palette, stream, and wrap flag; false otherwise
 *
 * @example
 * ```ts
 * isPNGFile({
 * 	header: { width: 1, height: 1, depth: 8, color: 2, interlaced: false },
 * 	palette: new Uint8Array(768),
 * 	stream: new Uint8Array(0),
 * 	wrapped: true,
 * }) // true
 * ```
 */
export function isPNGFile(value: unknown): value is PNGFile {
	return holds(() => {
		if (!isRecord(value)) return false
		if (
			!INTRINSICS.reflect
				.members(value)
				.every(
					(key) =>
						key === 'header' ||
						key === 'palette' ||
						key === 'stream' ||
						key === 'wrapped' ||
						key === 'transparency',
				)
		) {
			return false
		}
		const transparency = value['transparency']
		return (
			isPNGHeader(value['header']) &&
			isUint8Array(value['palette']) &&
			isUint8Array(value['stream']) &&
			isBoolean(value['wrapped']) &&
			(transparency === undefined || isUint8Array(transparency))
		)
	})
}

/**
 * Checks whether an unknown value satisfies the {@link JPEGRaster} shape with matching sample length and no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if dimensions are positive integers, `channels` is `1`, `3`, or `4`, `inverted` is boolean, and `samples` holds `width * height * channels` bytes over an `ArrayBuffer`; false otherwise
 *
 * @example
 * ```ts
 * isJPEGRaster({ width: 1, height: 1, channels: 4, inverted: true, samples: Uint8Array.of(0, 0, 0, 255) }) // true
 * ```
 */
export function isJPEGRaster(value: unknown): value is JPEGRaster {
	return holds(() => {
		if (!isRecord(value)) return false
		if (
			!INTRINSICS.reflect
				.members(value)
				.every(
					(key) =>
						key === 'width' ||
						key === 'height' ||
						key === 'channels' ||
						key === 'inverted' ||
						key === 'samples',
				)
		) {
			return false
		}
		const width = value['width']
		const height = value['height']
		const channels = value['channels']
		const inverted = value['inverted']
		const samples = value['samples']
		return (
			isSafeInteger(width) &&
			width > 0 &&
			isSafeInteger(height) &&
			height > 0 &&
			(channels === 1 || channels === 3 || channels === 4) &&
			isBoolean(inverted) &&
			isUint8Array(samples) &&
			samples.buffer instanceof ArrayBuffer &&
			samples.length === width * height * channels
		)
	})
}

/**
 * Checks whether an unknown value is a declared {@link JPEGColorFallback}.
 *
 * @param value - Value to inspect
 * @returns True if the value is `'ycbcr'` or `'cmyk'`; false otherwise
 *
 * @example
 * ```ts
 * isJPEGColorFallback('cmyk') // true
 * ```
 */
export function isJPEGColorFallback(value: unknown): value is JPEGColorFallback {
	return value === 'ycbcr' || value === 'cmyk'
}

/**
 * Checks whether an unknown value satisfies the {@link JPEGComponent} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if all component fields are valid non-negative or positive integers; false otherwise
 *
 * @example
 * ```ts
 * isJPEGComponent({ id: 1, horizontal: 1, vertical: 1, quantizer: 0, width: 8, height: 8, stride: 8, rows: 8 }) // true
 * ```
 */
export function isJPEGComponent(value: unknown): value is JPEGComponent {
	return holds(
		() =>
			isRecord(value) &&
			INTRINSICS.reflect
				.members(value)
				.every(
					(key) =>
						key === 'id' ||
						key === 'horizontal' ||
						key === 'vertical' ||
						key === 'quantizer' ||
						key === 'width' ||
						key === 'height' ||
						key === 'stride' ||
						key === 'rows',
				) &&
			isNonNegativeInteger(value['id']) &&
			isSafeInteger(value['horizontal']) &&
			value['horizontal'] >= 1 &&
			value['horizontal'] <= 4 &&
			isSafeInteger(value['vertical']) &&
			value['vertical'] >= 1 &&
			value['vertical'] <= 4 &&
			isNonNegativeInteger(value['quantizer']) &&
			value['quantizer'] <= 3 &&
			isSafeInteger(value['width']) &&
			value['width'] > 0 &&
			isSafeInteger(value['height']) &&
			value['height'] > 0 &&
			isSafeInteger(value['stride']) &&
			value['stride'] > 0 &&
			isSafeInteger(value['rows']) &&
			value['rows'] > 0,
	)
}

/**
 * Checks whether an unknown value satisfies the {@link JPEGFrame} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if dimensions, progressive flag, components, and MCU grid are valid; false otherwise
 *
 * @example
 * ```ts
 * isJPEGFrame({
 * 	width: 8,
 * 	height: 8,
 * 	progressive: false,
 * 	components: [{ id: 1, horizontal: 1, vertical: 1, quantizer: 0, width: 8, height: 8, stride: 8, rows: 8 }],
 * 	horizontal: 1,
 * 	vertical: 1,
 * 	columns: 1,
 * 	rows: 1,
 * }) // true
 * ```
 */
export function isJPEGFrame(value: unknown): value is JPEGFrame {
	return holds(
		() =>
			isRecord(value) &&
			INTRINSICS.reflect
				.members(value)
				.every(
					(key) =>
						key === 'width' ||
						key === 'height' ||
						key === 'progressive' ||
						key === 'components' ||
						key === 'horizontal' ||
						key === 'vertical' ||
						key === 'columns' ||
						key === 'rows',
				) &&
			isSafeInteger(value['width']) &&
			value['width'] > 0 &&
			isSafeInteger(value['height']) &&
			value['height'] > 0 &&
			isBoolean(value['progressive']) &&
			isArray(value['components']) &&
			value['components'].length > 0 &&
			value['components'].every((component) => isJPEGComponent(component)) &&
			isSafeInteger(value['horizontal']) &&
			value['horizontal'] >= 1 &&
			value['horizontal'] <= 4 &&
			isSafeInteger(value['vertical']) &&
			value['vertical'] >= 1 &&
			value['vertical'] <= 4 &&
			isSafeInteger(value['columns']) &&
			value['columns'] > 0 &&
			isSafeInteger(value['rows']) &&
			value['rows'] > 0,
	)
}

/**
 * Checks whether an unknown value satisfies the {@link InflateDecoderOptions} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if optional `limit` and `checksum` match their declared types; false otherwise
 *
 * @example
 * ```ts
 * isInflateDecoderOptions({ limit: 4096, checksum: true }) // true
 * ```
 */
export function isInflateDecoderOptions(value: unknown): value is InflateDecoderOptions {
	return holds(() => {
		if (!isRecord(value)) return false
		if (!INTRINSICS.reflect.members(value).every((key) => key === 'limit' || key === 'checksum')) {
			return false
		}
		const limit = value['limit']
		const checksum = value['checksum']
		return (
			(limit === undefined || (isSafeInteger(limit) && limit > 0)) &&
			(checksum === undefined || isBoolean(checksum))
		)
	})
}

/**
 * Checks whether an unknown value satisfies the {@link PNGRasterOptions} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if optional `strict` and `background` match their declared types; false otherwise
 *
 * @example
 * ```ts
 * isPNGRasterOptions({ strict: false, background: [255, 255, 255] }) // true
 * ```
 */
export function isPNGRasterOptions(value: unknown): value is PNGRasterOptions {
	return holds(() => {
		if (!isRecord(value)) return false
		if (
			!INTRINSICS.reflect.members(value).every((key) => key === 'strict' || key === 'background')
		) {
			return false
		}
		const strict = value['strict']
		const background = value['background']
		return (
			(strict === undefined || isBoolean(strict)) &&
			(background === undefined || isRGBColor(background))
		)
	})
}

/**
 * Checks whether an unknown value satisfies the {@link PNGDecoderOptions} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if optional `checksum`, `strict`, `background`, and `limits` match their declared types; false otherwise
 *
 * @example
 * ```ts
 * isPNGDecoderOptions({ checksum: true, strict: false, background: [255, 255, 255], limits: { side: 2048 } }) // true
 * ```
 */
export function isPNGDecoderOptions(value: unknown): value is PNGDecoderOptions {
	return holds(() => {
		if (!isRecord(value)) return false
		if (
			!INTRINSICS.reflect
				.members(value)
				.every(
					(key) =>
						key === 'checksum' || key === 'strict' || key === 'background' || key === 'limits',
				)
		) {
			return false
		}
		const checksum = value['checksum']
		const strict = value['strict']
		const background = value['background']
		const limits = value['limits']
		return (
			(checksum === undefined || isBoolean(checksum)) &&
			(strict === undefined || isBoolean(strict)) &&
			(background === undefined || isRGBColor(background)) &&
			(limits === undefined || isImageLimits(limits))
		)
	})
}

/**
 * Checks whether an unknown value satisfies the {@link JPEGDecoderOptions} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if optional `complete`, `fallback`, and `limits` match their declared types; false otherwise
 *
 * @example
 * ```ts
 * isJPEGDecoderOptions({ complete: false, fallback: 'cmyk' }) // true
 * ```
 */
export function isJPEGDecoderOptions(value: unknown): value is JPEGDecoderOptions {
	return holds(() => {
		if (!isRecord(value)) return false
		if (
			!INTRINSICS.reflect
				.members(value)
				.every((key) => key === 'complete' || key === 'fallback' || key === 'limits')
		) {
			return false
		}
		const complete = value['complete']
		const fallback = value['fallback']
		const limits = value['limits']
		return (
			(complete === undefined || isBoolean(complete)) &&
			(fallback === undefined || isJPEGColorFallback(fallback)) &&
			(limits === undefined || isImageLimits(limits))
		)
	})
}

/**
 * Checks whether an unknown value satisfies the {@link RasterDecoderOptions} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if optional `png`, `jpeg`, and `limits` match their declared types; false otherwise
 *
 * @example
 * ```ts
 * isRasterDecoderOptions({ png: { strict: false }, limits: { pixels: 1_000_000 } }) // true
 * ```
 */
export function isRasterDecoderOptions(value: unknown): value is RasterDecoderOptions {
	return holds(() => {
		if (!isRecord(value)) return false
		if (
			!INTRINSICS.reflect
				.members(value)
				.every((key) => key === 'png' || key === 'jpeg' || key === 'limits')
		) {
			return false
		}
		const png = value['png']
		const jpeg = value['jpeg']
		const limits = value['limits']
		return (
			(png === undefined || isPNGDecoderOptions(png)) &&
			(jpeg === undefined || isJPEGDecoderOptions(jpeg)) &&
			(limits === undefined || isImageLimits(limits))
		)
	})
}

/**
 * Checks whether an unknown value is a declared {@link RasterHeadPolarity}.
 *
 * @param value - Value to inspect
 * @returns True if the value is `'min'` or `'max'`; false otherwise
 *
 * @example
 * ```ts
 * isRasterHeadPolarity('min') // true
 * isRasterHeadPolarity('avg') // false
 * ```
 */
export function isRasterHeadPolarity(value: unknown): value is RasterHeadPolarity {
	return holds(() => RASTER_HEAD_POLARITIES.some((entry) => entry === value))
}

/**
 * Checks whether an unknown value is a non-empty printable-ASCII codebook string (`32..126`).
 *
 * @param value - Value to inspect
 * @returns True if the value is a non-empty string whose code units stay within `32..126`; false otherwise
 *
 * @example
 * ```ts
 * isRasterCodebook('+0GZe1') // true
 * isRasterCodebook('') // false
 * ```
 */
export function isRasterCodebook(value: unknown): value is string {
	return holds(() => {
		if (!isString(value) || value.length === 0) return false
		for (let index = 0; index < value.length; index += 1) {
			const code = value.charCodeAt(index)
			if (code < 32 || code > 126) return false
		}
		return true
	})
}

/**
 * Checks whether an unknown value is a non-empty array of unique non-empty class labels.
 *
 * @param value - Value to inspect
 * @returns True if every element is a unique non-empty string and no sparse slots exist; false otherwise
 *
 * @example
 * ```ts
 * isRasterHeadLabels(['0', '1']) // true
 * isRasterHeadLabels(['0', '0']) // false
 * ```
 */
export function isRasterHeadLabels(value: unknown): value is readonly string[] {
	return holds(() => {
		if (!isArray(value) || value.length === 0) return false
		const seen = new Set<string>()
		for (let index = 0; index < value.length; index += 1) {
			if (!(index in value)) return false
			const entry = value[index]
			if (!isString(entry) || entry.length === 0 || seen.has(entry)) return false
			seen.add(entry)
		}
		return true
	})
}
