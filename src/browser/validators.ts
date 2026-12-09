import type {
	BrowserBitmapDecodeOptions,
	BrowserImageDecodeOptions,
	BrowserResizeOptions,
} from './types.js'
import { holds, INTRINSICS, isBoolean, isInstance, isRecord } from '@orkestrel/contract'
import { isImageLimits, isRGBColor } from '@src/core'

/**
 * Checks whether an unknown value satisfies the {@link BrowserBitmapDecodeOptions} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if optional `raw`, `limits`, and `signal` match their declared types; false otherwise
 *
 * @example
 * ```ts
 * isBrowserBitmapDecodeOptions({ raw: true }) // true
 * ```
 */
export function isBrowserBitmapDecodeOptions(value: unknown): value is BrowserBitmapDecodeOptions {
	return holds(() => {
		if (!isRecord(value)) return false
		if (
			!INTRINSICS.reflect
				.members(value)
				.every((key) => key === 'raw' || key === 'limits' || key === 'signal')
		) {
			return false
		}
		const raw = value['raw']
		const limits = value['limits']
		const signal = value['signal']
		return (
			(raw === undefined || isBoolean(raw)) &&
			(limits === undefined || isImageLimits(limits)) &&
			(signal === undefined || isInstance(signal, AbortSignal))
		)
	})
}

/**
 * Checks whether an unknown value satisfies the {@link BrowserImageDecodeOptions} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if optional `raw`, `background`, `limits`, and `signal` match their declared types; false otherwise
 *
 * @example
 * ```ts
 * isBrowserImageDecodeOptions({ background: [255, 255, 255] }) // true
 * ```
 */
export function isBrowserImageDecodeOptions(value: unknown): value is BrowserImageDecodeOptions {
	return holds(() => {
		if (!isRecord(value)) return false
		if (
			!INTRINSICS.reflect
				.members(value)
				.every(
					(key) => key === 'raw' || key === 'background' || key === 'limits' || key === 'signal',
				)
		) {
			return false
		}
		const raw = value['raw']
		const background = value['background']
		const limits = value['limits']
		const signal = value['signal']
		return (
			(raw === undefined || isBoolean(raw)) &&
			(background === undefined || isRGBColor(background)) &&
			(limits === undefined || isImageLimits(limits)) &&
			(signal === undefined || isInstance(signal, AbortSignal))
		)
	})
}

/**
 * Checks whether an unknown value satisfies the {@link BrowserResizeOptions} shape with no extra own keys.
 *
 * @param value - Value to inspect
 * @returns True if optional `smooth`, `quality`, and `limits` match their declared types; false otherwise
 *
 * @example
 * ```ts
 * isBrowserResizeOptions({ smooth: true, quality: 'high' }) // true
 * ```
 */
export function isBrowserResizeOptions(value: unknown): value is BrowserResizeOptions {
	return holds(() => {
		if (!isRecord(value)) return false
		if (
			!INTRINSICS.reflect
				.members(value)
				.every((key) => key === 'smooth' || key === 'quality' || key === 'limits')
		) {
			return false
		}
		const smooth = value['smooth']
		const quality = value['quality']
		const limits = value['limits']
		return (
			(smooth === undefined || isBoolean(smooth)) &&
			(quality === undefined || quality === 'low' || quality === 'medium' || quality === 'high') &&
			(limits === undefined || isImageLimits(limits))
		)
	})
}
