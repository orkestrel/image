import type {
	ImageLimits,
	PNGChunk,
	PNGDecoderInterface,
	PNGDecoderOptions,
	PNGFile,
	PNGHeader,
	Raster,
} from './types.js'
import {
	defaultOption,
	isBoolean,
	isSafeInteger,
	isUint8Array,
	optionalGroupOption,
	optionalOption,
	optionFaultToError,
	pickDefined,
	resolveOptionFields,
} from '@orkestrel/contract'
import { PNG_ADAM7, PNG_CHANNELS } from './constants.js'
import { ImageError, isImageError } from './errors.js'
import { readPNGFile, readPNGHeader, readPNGPixels, scanPNGChunks, unfilterPNG } from './helpers.js'
import { InflateDecoder } from './InflateDecoder.js'

/**
 * Decodes PNG byte streams into 8-bit RGB24 {@link Raster} images in pure TypeScript.
 *
 * @example
 * ```ts
 * const decoder = new PNGDecoder(pngBytes, { limits: { side: 4096 } })
 * const raster = decoder.decode()
 * ```
 */
export class PNGDecoder implements PNGDecoderInterface {
	readonly #bytes: Uint8Array
	readonly #checksum: boolean
	readonly #strict: boolean
	readonly #limits: ImageLimits | undefined
	#file: PNGFile | undefined

	/**
	 * Creates one PNG decoder bound to a PNG byte sequence.
	 *
	 * @param bytes - PNG file bytes
	 * @param options - Optional checksum verification, strict framing, and allocation limits
	 */
	constructor(bytes: Uint8Array, options?: PNGDecoderOptions) {
		if (!isUint8Array(bytes)) {
			throw new ImageError('PNGDecoder requires a Uint8Array input.', { code: 'ARGUMENT' })
		}
		const resolved = resolveOptionFields(
			options ?? {},
			{
				checksum: defaultOption(isBoolean, true),
				strict: defaultOption(isBoolean, true),
				limits: optionalGroupOption({
					side: optionalOption(
						(value: unknown): value is number => isSafeInteger(value) && value > 0,
					),
					pixels: optionalOption(
						(value: unknown): value is number => isSafeInteger(value) && value > 0,
					),
					bytes: optionalOption(
						(value: unknown): value is number => isSafeInteger(value) && value > 0,
					),
				}),
			},
			{
				door: 'PNGDecoder',
				refuse: (fault) =>
					new ImageError(optionFaultToError(fault, 'PNGDecoder').message, {
						code: 'ARGUMENT',
						context: { path: fault.path, reason: fault.reason },
					}),
			},
		)
		this.#bytes = bytes
		this.#checksum = resolved.checksum
		this.#strict = resolved.strict
		this.#limits = resolved.limits
	}

	/**
	 * Reads the PNG `IHDR` header without decompressing scanlines.
	 *
	 * @returns Parsed {@link PNGHeader}
	 */
	header(): PNGHeader {
		if (this.#file !== undefined) return this.#file.header
		return readPNGHeader(this.#bytes, this.#limits)
	}

	/**
	 * Scans all PNG chunks and verifies chunk framing, CRC-32 checksums, and `IEND` termination.
	 *
	 * @returns Verified {@link PNGChunk} list
	 */
	chunks(): readonly PNGChunk[] {
		return scanPNGChunks(this.#bytes)
	}

	/**
	 * Decodes the PNG byte stream into an 8-bit RGB24 {@link Raster}.
	 *
	 * @returns Decoded RGB24 raster
	 */
	decode(): Raster<ArrayBuffer> {
		const file = this.#readCachedFile()
		const { width, height, depth, color, interlaced } = file.header
		const channels = PNG_CHANNELS[color] ?? 1
		const passes: ReadonlyArray<readonly number[]> = interlaced ? PNG_ADAM7 : [[0, 0, 1, 1]]
		const layouts = passes.map(([left = 0, top = 0, across = 1, down = 1]) => {
			const columns = Math.floor((width - left + across - 1) / across)
			const rows = Math.floor((height - top + down - 1) / down)
			const stride = Math.ceil((channels * columns * depth) / 8)
			const size = columns > 0 && rows > 0 ? (stride + 1) * rows : 0
			return { left, top, across, down, columns, rows, stride, size }
		})
		const ends = layouts.map((_, pass) =>
			layouts.slice(0, pass + 1).reduce((sum, { size }) => sum + size, 0),
		)
		const need = ends.at(-1) ?? 0
		if (this.#limits?.bytes !== undefined && need > this.#limits.bytes) {
			throw new ImageError(
				`PNG inflated scanlines (${need} bytes) exceed limits.bytes (${this.#limits.bytes}).`,
				{ code: 'LIMIT', context: { needed: need, limit: this.#limits.bytes } },
			)
		}
		const inflated = this.#inflateScanlines(file, need, width, height)
		if (inflated.length < need || (this.#strict && inflated.length !== need)) {
			throw new ImageError(
				`PNG image data inflated to ${inflated.length} bytes; expected ${need} bytes for ${width}x${height}.`,
				{ code: 'FORMAT', context: { length: inflated.length, needed: need } },
			)
		}
		const step = depth < 8 ? 1 : (channels * depth) / 8
		if (!interlaced) {
			const layout = layouts[0]
			if (layout === undefined || layout.size === 0) {
				return { width, height, samples: new Uint8Array(width * height * 3) }
			}
			const unfiltered = unfilterPNG(inflated, 0, layout.rows, layout.stride, step)
			const samples = readPNGPixels(unfiltered, layout.columns, layout.rows, layout.stride, file)
			return { width, height, samples }
		}
		const samples = new Uint8Array(width * height * 3)
		for (let pass = 0; pass < layouts.length; pass += 1) {
			const layout = layouts[pass]
			if (layout === undefined || layout.size === 0) continue
			const offset = (ends[pass] ?? 0) - layout.size
			const unfiltered = unfilterPNG(inflated, offset, layout.rows, layout.stride, step)
			const pixels = readPNGPixels(unfiltered, layout.columns, layout.rows, layout.stride, file)
			const { left, top, across, down, columns, rows } = layout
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
		}
		return { width, height, samples }
	}

	#readCachedFile(): PNGFile {
		if (this.#file !== undefined) return this.#file
		const parsed = readPNGFile(
			this.#bytes,
			pickDefined({
				checksum: this.#checksum,
				strict: this.#strict,
				limits: this.#limits,
			}),
		)
		this.#file = parsed
		return parsed
	}

	#inflateScanlines(
		file: PNGFile,
		need: number,
		width: number,
		height: number,
	): Uint8Array<ArrayBuffer> {
		if (!this.#strict) {
			const inflater = new InflateDecoder(file.stream, { checksum: this.#checksum })
			return file.wrapped ? inflater.prefix(need) : inflater.rawPrefix(need)
		}
		const inflater = new InflateDecoder(file.stream, { checksum: this.#checksum, limit: need })
		try {
			return inflater.decompress()
		} catch (cause) {
			if (isImageError(cause) && cause.code === 'LIMIT') {
				throw new ImageError(
					`PNG image data inflated past expected ${need} bytes for ${width}x${height}.`,
					{ code: 'FORMAT', context: { needed: need }, cause },
				)
			}
			throw cause
		}
	}
}
