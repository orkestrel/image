import * as entry from '@src/core'
import { describe, expect, it } from 'vitest'

describe('src core entry', () => {
	it('exports the core image surface through the barrel', () => {
		expect(Object.keys(entry).length).toBeGreaterThan(80)
		expect(entry.IMAGE_ERROR_BRAND).toBe(Symbol.for('@orkestrel/image.ImageError'))
		expect(entry.IMAGE_FORMATS).toStrictEqual(['png', 'jpeg', 'gif', 'webp'])
		expect(entry.IMAGE_MIMES.png).toBe('image/png')
	})
})
