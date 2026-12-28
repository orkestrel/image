import type { IntegralRasterInterface } from './types.js'
import { isNonNegativeInteger, isSafeInteger, isUint8Array } from '@orkestrel/contract'
import { ImageError } from './errors.js'

/**
 * Provides O(1) rectangular intensity sum and population variance queries over `Float64Array` summed-area tables.
 *
 * @remarks
 * Both sum and sum-of-squares tables use `Float64Array`, keeping integer totals exact up to
 * `Number.MAX_SAFE_INTEGER` (well past `3000 * 4000` 8-bit pixels with zero overflow).
 *
 * @example
 * ```ts
 * const integral = new IntegralRaster(Uint8Array.of(10, 20, 30, 40), 2, 2)
 * integral.sum(0, 0, 2, 2) // 100
 * ```
 */
export class IntegralRaster implements IntegralRasterInterface {
	readonly #width: number
	readonly #height: number
	readonly #stride: number
	readonly #sums: Float64Array
	readonly #squares: Float64Array

	/**
	 * Builds `Float64Array` summed-area tables from a row-major single-channel luminance array.
	 *
	 * @param luma - Flattened 8-bit single-channel pixels of length `width * height`
	 * @param width - Raster width in pixels (`>= 1`)
	 * @param height - Raster height in pixels (`>= 1`)
	 */
	constructor(luma: Uint8Array, width: number, height: number) {
		if (!isUint8Array(luma)) {
			throw new ImageError('IntegralRaster requires a Uint8Array luma buffer.', {
				code: 'ARGUMENT',
			})
		}
		if (!isSafeInteger(width) || width < 1 || !isSafeInteger(height) || height < 1) {
			throw new ImageError('IntegralRaster dimensions must be positive safe integers.', {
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
		const stride = width + 1
		const sums = new Float64Array(stride * (height + 1))
		const squares = new Float64Array(stride * (height + 1))
		for (let y = 0; y < height; y += 1) {
			let rowSum = 0
			let rowSquare = 0
			const srcRow = y * width
			const prevRow = y * stride
			const nextRow = (y + 1) * stride
			for (let x = 0; x < width; x += 1) {
				const value = luma[srcRow + x] ?? 0
				rowSum += value
				rowSquare += value * value
				sums[nextRow + x + 1] = (sums[prevRow + x + 1] ?? 0) + rowSum
				squares[nextRow + x + 1] = (squares[prevRow + x + 1] ?? 0) + rowSquare
			}
		}
		this.#width = width
		this.#height = height
		this.#stride = stride
		this.#sums = sums
		this.#squares = squares
	}

	/** Holds the raster width in pixels. */
	get width(): number {
		return this.#width
	}

	/** Holds the raster height in pixels. */
	get height(): number {
		return this.#height
	}

	/**
	 * Returns the exact `Float64` intensity sum over the axis-aligned rectangle `(x, y, width, height)`.
	 *
	 * @param x - Left pixel offset (`>= 0`)
	 * @param y - Top pixel offset (`>= 0`)
	 * @param width - Rectangle width in pixels (`>= 1`)
	 * @param height - Rectangle height in pixels (`>= 1`)
	 * @returns Sum of pixel intensities inside the rectangle
	 */
	sum(x: number, y: number, width: number, height: number): number {
		this.#assertRegion(x, y, width, height)
		const x1 = x + width
		const y1 = y + height
		const stride = this.#stride
		return (
			(this.#sums[y1 * stride + x1] ?? 0) -
			(this.#sums[y * stride + x1] ?? 0) -
			(this.#sums[y1 * stride + x] ?? 0) +
			(this.#sums[y * stride + x] ?? 0)
		)
	}

	/**
	 * Returns the population intensity variance over the axis-aligned rectangle `(x, y, width, height)`.
	 *
	 * @param x - Left pixel offset (`>= 0`)
	 * @param y - Top pixel offset (`>= 0`)
	 * @param width - Rectangle width in pixels (`>= 1`)
	 * @param height - Rectangle height in pixels (`>= 1`)
	 * @returns Non-negative population variance of pixel intensities inside the rectangle
	 */
	variance(x: number, y: number, width: number, height: number): number {
		this.#assertRegion(x, y, width, height)
		const x1 = x + width
		const y1 = y + height
		const stride = this.#stride
		const totalSum =
			(this.#sums[y1 * stride + x1] ?? 0) -
			(this.#sums[y * stride + x1] ?? 0) -
			(this.#sums[y1 * stride + x] ?? 0) +
			(this.#sums[y * stride + x] ?? 0)
		const totalSq =
			(this.#squares[y1 * stride + x1] ?? 0) -
			(this.#squares[y * stride + x1] ?? 0) -
			(this.#squares[y1 * stride + x] ?? 0) +
			(this.#squares[y * stride + x] ?? 0)
		const count = width * height
		const mean = totalSum / count
		return Math.max(0, totalSq / count - mean * mean)
	}

	#assertRegion(x: number, y: number, width: number, height: number): void {
		if (
			!isNonNegativeInteger(x) ||
			!isNonNegativeInteger(y) ||
			!isSafeInteger(width) ||
			width < 1 ||
			!isSafeInteger(height) ||
			height < 1 ||
			x + width > this.#width ||
			y + height > this.#height
		) {
			throw new ImageError(
				`Rectangle (${x}, ${y}, ${width}, ${height}) falls outside ${this.#width}x${this.#height}.`,
				{
					code: 'ARGUMENT',
					context: { x, y, width, height, rasterWidth: this.#width, rasterHeight: this.#height },
				},
			)
		}
	}
}
