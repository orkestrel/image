import type { ImageErrorCode, ImageErrorContext, ImageErrorOptions } from './types.js'
import { holds, INTRINSICS, isError, isFunction, isObject } from '@orkestrel/contract'
import { IMAGE_ERROR_BRAND, IMAGE_ERROR_CODES } from './constants.js'

/**
 * Reports one image codec, transform, or I/O failure under a machine-readable condition code.
 *
 * @remarks
 * Every refusal raised across core, browser, and server operations arrives as one of these so
 * callers branch on `code` rather than message text. Narrow caught values with {@link isImageError}
 * before reading `code`.
 *
 * @example
 * ```ts
 * const error = new ImageError('Missing PNG signature.', { code: 'FORMAT', context: { offset: 0 } })
 * error.code // 'FORMAT'
 * ```
 */
export class ImageError extends Error {
	override readonly name: string = 'ImageError'
	readonly code: ImageErrorCode
	readonly context: ImageErrorContext | undefined

	/**
	 * Creates one classified image failure.
	 *
	 * @param message - Human-readable description of the failure
	 * @param options - Condition code, optional context, and optional cause
	 */
	constructor(message: string, options: ImageErrorOptions) {
		super(message, 'cause' in options ? { cause: options.cause } : undefined)
		INTRINSICS.define(this, IMAGE_ERROR_BRAND, { value: this })
		this.code = options.code
		this.context = options.context
	}
}

/**
 * Checks whether an unknown value is an {@link ImageError}.
 *
 * @remarks
 * Recognition requires a native `Error` whose prototype is not `Error.prototype`, an own brand
 * property holding the tested value itself, a declared condition code, and an object, callable, or
 * absent context. It recognizes errors across duplicate package copies and refuses unbranded
 * look-alikes, transparent proxies over branded errors, and plain objects carrying the brand.
 *
 * @param value - Value to inspect
 * @returns True if the value is an {@link ImageError}; false otherwise
 *
 * @example
 * ```ts
 * isImageError(new ImageError('Bad signature.', { code: 'FORMAT' })) // true
 * isImageError(new Error('Bad signature.')) // false
 * ```
 */
export function isImageError(value: unknown): value is ImageError {
	return holds(() => {
		if (!isError(value) || INTRINSICS.prototype(value) === INTRINSICS.error.prototype) return false
		if (INTRINSICS.describe(value, IMAGE_ERROR_BRAND)?.value !== value) return false
		const code: unknown = INTRINSICS.reflect.read(value, 'code')
		const context: unknown = INTRINSICS.reflect.read(value, 'context')
		return (
			IMAGE_ERROR_CODES.some((declared) => declared === code) &&
			(context === undefined || isObject(context) || isFunction(context))
		)
	})
}
