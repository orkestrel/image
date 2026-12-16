import type {
	ImageFileReadOptions,
	NativeDeflateOptions,
	NativeInflateOptions,
	NativePNGDecoderOptions,
	NativePNGEncoderOptions,
	NativeRasterDecoderOptions,
} from './types.js'
import { holds, INTRINSICS, isBoolean, isRecord, isSafeInteger } from '@orkestrel/contract'
import { isImageLimits, isJPEGDecoderOptions, isPNGFilter, isRGBColor } from '@src/core'

/**
 * Checks whether an unknown value satisfies the {@link NativeInflateOptions} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if optional `limit` is a positive safe integer; false otherwise
 *
 * @example
 * ```ts
 * isNativeInflateOptions({ limit: 1_048_576 }) // true
 * ```
 */
export function isNativeInflateOptions(value: unknown): value is NativeInflateOptions {
	return holds(() => {
		if (!isRecord(value)) return false
		if (!INTRINSICS.reflect.members(value).every((key) => key === 'limit')) return false
		const limit = value['limit']
		return limit === undefined || (isSafeInteger(limit) && limit > 0)
	})
}

/**
 * Checks whether an unknown value satisfies the {@link NativeDeflateOptions} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if optional `level` is an integer from `1` through `9`; false otherwise
 *
 * @example
 * ```ts
 * isNativeDeflateOptions({ level: 6 }) // true
 * ```
 */
export function isNativeDeflateOptions(value: unknown): value is NativeDeflateOptions {
	return holds(() => {
		if (!isRecord(value)) return false
		if (!INTRINSICS.reflect.members(value).every((key) => key === 'level')) return false
		const level = value['level']
		return level === undefined || (isSafeInteger(level) && level >= 1 && level <= 9)
	})
}

/**
 * Checks whether an unknown value satisfies the {@link NativePNGDecoderOptions} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if optional `checksum`, `strict`, `background`, and `limits` match their declared types; false otherwise
 *
 * @example
 * ```ts
 * isNativePNGDecoderOptions({ checksum: true, strict: true, background: [255, 255, 255], limits: { side: 4096 } }) // true
 * ```
 */
export function isNativePNGDecoderOptions(value: unknown): value is NativePNGDecoderOptions {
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
 * Checks whether an unknown value satisfies the {@link NativePNGEncoderOptions} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if optional `level` and `filter` match their declared domains; false otherwise
 *
 * @example
 * ```ts
 * isNativePNGEncoderOptions({ level: 6, filter: 0 }) // true
 * ```
 */
export function isNativePNGEncoderOptions(value: unknown): value is NativePNGEncoderOptions {
	return holds(() => {
		if (!isRecord(value)) return false
		if (!INTRINSICS.reflect.members(value).every((key) => key === 'level' || key === 'filter')) {
			return false
		}
		const level = value['level']
		const filter = value['filter']
		return (
			(level === undefined || (isSafeInteger(level) && level >= 1 && level <= 9)) &&
			(filter === undefined || isPNGFilter(filter))
		)
	})
}

/**
 * Checks whether an unknown value satisfies the {@link NativeRasterDecoderOptions} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if optional `png`, `jpeg`, and `limits` match their declared types; false otherwise
 *
 * @example
 * ```ts
 * isNativeRasterDecoderOptions({ jpeg: { complete: false, fallback: 'cmyk' } }) // true
 * ```
 */
export function isNativeRasterDecoderOptions(value: unknown): value is NativeRasterDecoderOptions {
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
			(png === undefined || isNativePNGDecoderOptions(png)) &&
			(jpeg === undefined || isJPEGDecoderOptions(jpeg)) &&
			(limits === undefined || isImageLimits(limits))
		)
	})
}

/**
 * Checks whether an unknown value satisfies the {@link ImageFileReadOptions} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if optional `limits` satisfies `isImageLimits`; false otherwise
 *
 * @example
 * ```ts
 * isImageFileReadOptions({ limits: { bytes: 8_388_608 } }) // true
 * ```
 */
export function isImageFileReadOptions(value: unknown): value is ImageFileReadOptions {
	return holds(() => {
		if (!isRecord(value)) return false
		if (!INTRINSICS.reflect.members(value).every((key) => key === 'limits')) return false
		const limits = value['limits']
		return limits === undefined || isImageLimits(limits)
	})
}
