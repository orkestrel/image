import type { ImageLimits, PNGChunk, PNGHeader, Raster } from '@src/core'
import type { NativePNGDecoderInterface, NativePNGDecoderOptions } from './types.js'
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
import {
	ImageError,
	InflateDecoder,
	PNG_ADAM7,
	PNG_CHANNELS,
	PNG_SAMPLE_LIMIT,
	readPNGFile,
	readPNGHeader,
	readPNGPixels,
	unfilterPNG,
} from '@src/core'
import { inflateNative, scanNativePNGChunks } from './helpers.js'

/**
 * Decodes PNG byte streams into 8-bit RGB24 {@link Raster} images using native `node:zlib` routines.
 *
 * @example
 * ```ts
 * const decoder = new NativePNGDecoder(pngBytes, { limits: { side: 16_384 } })
 * const raster = decoder.decode()
 * ```
 */
export class NativePNGDecoder implements NativePNGDecoderInterface {
	readonly #bytes: Uint8Array
	readonly #checksum: boolean
	readonly #strict: boolean
	readonly #limits: ImageLimits | undefined

	/**
	 * Creates one native PNG decoder bound to a PNG byte sequence.
	 *
	 * @param bytes - PNG file bytes
	 * @param options - Optional checksum verification, strict framing, and allocation limits
	 */
	constructor(bytes: Uint8Array, options?: NativePNGDecoderOptions) {
		if (!isUint8Array(bytes)) {
			throw new ImageError('NativePNGDecoder requires a Uint8Array input.', { code: 'ARGUMENT' })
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
				door: 'NativePNGDecoder',
				refuse: (fault) =>
					new ImageError(optionFaultToError(fault, 'NativePNGDecoder').message, {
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
		return readPNGHeader(this.#bytes, this.#limits)
	}

	/**
	 * Scans all PNG chunks and verifies chunk framing, native CRC-32 checksums, and `IEND` termination.
	 *
	 * @returns Verified {@link PNGChunk} list
	 */
	chunks(): readonly PNGChunk[] {
		return scanNativePNGChunks(this.#bytes)
	}

	/**
	 * Decodes the PNG byte stream into an 8-bit RGB24 {@link Raster} using `node:zlib`.
	 *
	 * @returns Decoded RGB24 raster
	 */
	decode(): Raster<ArrayBuffer> {
		if (this.#strict && this.#checksum) {
			scanNativePNGChunks(this.#bytes)
		}
		const file = readPNGFile(
			this.#bytes,
			pickDefined({
				checksum: this.#strict && this.#checksum ? false : this.#checksum,
				strict: this.#strict,
				limits: this.#limits,
			}),
		)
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
		const inflateLimit = this.#limits?.bytes ?? Math.max(need + 1, PNG_SAMPLE_LIMIT)
		const inflated =
			this.#strict && this.#checksum
				? inflateNative(file.stream, { limit: inflateLimit })
				: this.#strict
					? new InflateDecoder(file.stream, {
							checksum: false,
							limit: inflateLimit,
						}).decompress()
					: file.wrapped
						? new InflateDecoder(file.stream, { checksum: this.#checksum }).prefix(need)
						: new InflateDecoder(file.stream, { checksum: this.#checksum }).rawPrefix(need)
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
		const passPixels = layouts.map((layout, pass) => {
			if (layout.size === 0) return new Uint8Array(0)
			const offset = (ends[pass] ?? 0) - layout.size
			const unfiltered = unfilterPNG(inflated, offset, layout.rows, layout.stride, step)
			return readPNGPixels(unfiltered, layout.columns, layout.rows, layout.stride, file)
		})
		const samples = new Uint8Array(width * height * 3)
		for (let index = 0; index < samples.length; index += 1) {
			const channel = index % 3
			const pixel = (index - channel) / 3
			const x = pixel % width
			const y = (pixel - x) / width
			const passIndex = layouts.findIndex(
				(layout) =>
					x >= layout.left &&
					y >= layout.top &&
					(x - layout.left) % layout.across === 0 &&
					(y - layout.top) % layout.down === 0,
			)
			const layout = layouts[passIndex]
			const pixels = passPixels[passIndex]
			if (layout !== undefined && pixels !== undefined) {
				const passX = (x - layout.left) / layout.across
				const passY = (y - layout.top) / layout.down
				samples[index] = pixels[(passY * layout.columns + passX) * 3 + channel] ?? 0
			}
		}
		return { width, height, samples }
	}
}
