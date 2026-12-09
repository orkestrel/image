import { IMAGE_ERROR_BRAND, IMAGE_ERROR_CODES, ImageError, isImageError } from '@src/core'
import { describe, expect, it } from 'vitest'

describe('ImageError and isImageError', () => {
	it('constructs branded errors with code, context, and cause', () => {
		const cause = new Error('root')
		const error = new ImageError('Bad header.', {
			code: 'FORMAT',
			context: { offset: 0 },
			cause,
		})
		expect(error.name).toBe('ImageError')
		expect(error.code).toBe('FORMAT')
		expect(error.context).toStrictEqual({ offset: 0 })
		expect(error.cause).toBe(cause)
		expect(isImageError(error)).toBe(true)
	})

	it('accepts subclasses and refuses look-alikes, proxies, and plain objects', () => {
		class CustomImageError extends ImageError {
			override readonly name = 'CustomImageError'
		}
		const base = new ImageError('Limit reached.', { code: 'LIMIT' })
		const child = new CustomImageError('Limit reached.', { code: 'LIMIT' })
		const lookalike = Object.assign(new Error('Limit reached.'), { code: 'LIMIT' })
		const plain: Record<PropertyKey, unknown> = { code: 'LIMIT' }
		Object.defineProperty(plain, IMAGE_ERROR_BRAND, { value: plain })
		const revoked = Proxy.revocable(base, {})
		revoked.revoke()

		expect(isImageError(child)).toBe(true)
		expect(isImageError(lookalike)).toBe(false)
		expect(isImageError(new Proxy(base, {}))).toBe(false)
		expect(isImageError(plain)).toBe(false)
		expect(isImageError(revoked.proxy)).toBe(false)
		expect(isImageError(null)).toBe(false)
		expect(IMAGE_ERROR_CODES).toContain('UNSUPPORTED')
	})
})
