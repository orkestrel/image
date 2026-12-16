import type { ImageLimits } from '@src/core'

/**
 * Holds the default safety limits enforced when decoding browser bitmaps or reading browser canvases.
 *
 * @example
 * ```ts
 * BROWSER_IMAGE_LIMITS.side // 16384
 * ```
 */
export const BROWSER_IMAGE_LIMITS: Required<ImageLimits> = Object.freeze({
	side: 16_384,
	pixels: 67_108_864,
	bytes: 268_435_456,
})
