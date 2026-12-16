import type {
	ImageLimits,
	JPEGColorFallback,
	JPEGComponent,
	JPEGDecoderInterface,
	JPEGDecoderOptions,
	JPEGFrame,
	JPEGHuffman,
	JPEGRaster,
	JPEGScan,
	JPEGTables,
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
	resolveOptionFields,
} from '@orkestrel/contract'
import {
	JPEG_ARITHMETIC,
	JPEG_FAST_BITS,
	JPEG_IDCT,
	JPEG_LOSSLESS,
	JPEG_MARKERS,
	JPEG_SAMPLE_LIMIT,
	JPEG_TAGS,
	JPEG_YCBCR,
	JPEG_ZIGZAG,
} from './constants.js'
import { ImageError } from './errors.js'
import { readJPEGHeader } from './helpers.js'
import { isJPEGColorFallback } from './validators.js'

/**
 * Decodes baseline, extended sequential, and progressive JPEG byte streams into RGB24 {@link Raster} images.
 *
 * @example
 * ```ts
 * const decoder = new JPEGDecoder(jpegBytes, { limits: { side: 4096 } })
 * const raster = decoder.decode()
 * ```
 */
export class JPEGDecoder implements JPEGDecoderInterface {
	static readonly #zigzag: Uint8Array = Uint8Array.from(JPEG_ZIGZAG)
	static readonly #inverseZigzag: Uint8Array = JPEGDecoder.#buildInverseZigzag()
	static readonly #fastBits: number = JPEG_FAST_BITS

	readonly #bytes: Uint8Array
	readonly #complete: boolean
	readonly #fallback: JPEGColorFallback | undefined
	readonly #limits: ImageLimits | undefined

	/**
	 * Creates one JPEG decoder bound to a JPEG byte sequence.
	 *
	 * @param bytes - JPEG stream bytes
	 * @param options - Optional EOI requirement, four-channel color fallback, and allocation limits
	 */
	constructor(bytes: Uint8Array, options?: JPEGDecoderOptions) {
		if (!isUint8Array(bytes)) {
			throw new ImageError('JPEGDecoder requires a Uint8Array input.', { code: 'ARGUMENT' })
		}
		const resolved = resolveOptionFields(
			options ?? {},
			{
				complete: defaultOption(isBoolean, true),
				fallback: optionalOption(isJPEGColorFallback),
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
				door: 'JPEGDecoder',
				refuse: (fault) =>
					new ImageError(optionFaultToError(fault, 'JPEGDecoder').message, {
						code: 'ARGUMENT',
						context: { path: fault.path, reason: fault.reason },
					}),
			},
		)
		this.#bytes = bytes
		this.#complete = resolved.complete
		this.#fallback = resolved.fallback
		this.#limits = resolved.limits
	}

	/**
	 * Reads the JPEG start-of-frame header without decoding entropy scans.
	 *
	 * @returns Parsed {@link JPEGFrame}
	 */
	header(): JPEGFrame {
		return readJPEGHeader(this.#bytes, this.#limits)
	}

	/**
	 * Decodes the JPEG byte stream into an 8-bit RGB24 {@link Raster}.
	 *
	 * @returns Decoded RGB24 raster
	 */
	decode(): Raster<ArrayBuffer> {
		const bytes = this.#bytes
		const [frame, tables, offset] = this.#parseHeader(bytes)
		const [planes, finalTables] = this.#decodePlanes(bytes, frame, tables, offset)
		const width = frame.width
		const height = frame.height
		const compCount = frame.components.length
		const samples = new Uint8Array(width * height * 3)
		const [rowScratch, compHoriz, compVert, compSrcWidth] = this.#prepareUpsample(frame)
		const namedRGB =
			compCount === 3 &&
			frame.components.every((component, index) => component.id === JPEG_TAGS.rgb[index])
		const isRGB =
			compCount === 3 && (namedRGB || (finalTables.transform === 0 && !finalTables.jfif))
		const isCMYK =
			compCount === 4 &&
			(finalTables.transform === 0 ||
				(finalTables.transform === undefined && this.#fallback === 'cmyk'))
		const isYCCK = compCount === 4 && finalTables.transform === 2
		const ycbcrRed = JPEG_YCBCR.red
		const ycbcrGreen = JPEG_YCBCR.green
		const ycbcrBlue = JPEG_YCBCR.blue
		const ycbcrMixed = JPEG_YCBCR.mixed

		const emptyScratch = new Uint8Array(0)
		const scratch0 = rowScratch[0] ?? emptyScratch
		const scratch1 = rowScratch[1] ?? scratch0
		const scratch2 = rowScratch[2] ?? scratch0
		const scratch3 = rowScratch[3] ?? scratch0

		for (let row = 0; row < height; row += 1) {
			this.#upsampleRow(frame, planes, rowScratch, compHoriz, compVert, compSrcWidth, row)
			const dstRow = row * width * 3
			if (compCount === 1) {
				for (let x = 0; x < width; x += 1) {
					const v = scratch0[x] ?? 0
					const dst = dstRow + x * 3
					samples[dst] = v
					samples[dst + 1] = v
					samples[dst + 2] = v
				}
			} else if (isRGB) {
				for (let x = 0; x < width; x += 1) {
					const dst = dstRow + x * 3
					samples[dst] = scratch0[x] ?? 0
					samples[dst + 1] = scratch1[x] ?? 0
					samples[dst + 2] = scratch2[x] ?? 0
				}
			} else if (isCMYK) {
				for (let x = 0; x < width; x += 1) {
					const k = scratch3[x] ?? 0
					const dst = dstRow + x * 3
					const p0 = (scratch0[x] ?? 0) * k + 128
					const p1 = (scratch1[x] ?? 0) * k + 128
					const p2 = (scratch2[x] ?? 0) * k + 128
					samples[dst] = (p0 + (p0 >> 8)) >> 8
					samples[dst + 1] = (p1 + (p1 >> 8)) >> 8
					samples[dst + 2] = (p2 + (p2 >> 8)) >> 8
				}
			} else if (isYCCK) {
				for (let x = 0; x < width; x += 1) {
					const y = ((scratch0[x] ?? 0) << 20) + 524_288
					const cb = (scratch1[x] ?? 0) - 128
					const cr = (scratch2[x] ?? 0) - 128
					const k = scratch3[x] ?? 0
					const rr = (y + cr * ycbcrRed) >> 20
					const gg = (y - cr * ycbcrGreen + ((cb * -ycbcrMixed) & 0xffff_0000)) >> 20
					const bb = (y + cb * ycbcrBlue) >> 20
					const rClamped = rr < 0 ? 0 : rr > 255 ? 255 : rr
					const gClamped = gg < 0 ? 0 : gg > 255 ? 255 : gg
					const bClamped = bb < 0 ? 0 : bb > 255 ? 255 : bb
					const p0 = (255 - rClamped) * k + 128
					const p1 = (255 - gClamped) * k + 128
					const p2 = (255 - bClamped) * k + 128
					const dst = dstRow + x * 3
					samples[dst] = (p0 + (p0 >> 8)) >> 8
					samples[dst + 1] = (p1 + (p1 >> 8)) >> 8
					samples[dst + 2] = (p2 + (p2 >> 8)) >> 8
				}
			} else {
				for (let x = 0; x < width; x += 1) {
					const y = ((scratch0[x] ?? 0) << 20) + 524_288
					const cb = (scratch1[x] ?? 0) - 128
					const cr = (scratch2[x] ?? 0) - 128
					const rr = (y + cr * ycbcrRed) >> 20
					const gg = (y - cr * ycbcrGreen + ((cb * -ycbcrMixed) & 0xffff_0000)) >> 20
					const bb = (y + cb * ycbcrBlue) >> 20
					const dst = dstRow + x * 3
					samples[dst] = rr < 0 ? 0 : rr > 255 ? 255 : rr
					samples[dst + 1] = gg < 0 ? 0 : gg > 255 ? 255 : gg
					samples[dst + 2] = bb < 0 ? 0 : bb > 255 ? 255 : bb
				}
			}
		}
		return { width, height, samples }
	}

	/**
	 * Decodes upsampled component samples without blending four-channel CMYK into RGB.
	 *
	 * @returns Decoded {@link JPEGRaster}
	 */
	raster(): JPEGRaster {
		const bytes = this.#bytes
		const [frame, tables, offset] = this.#parseHeader(bytes, true)
		const [planes, finalTables] = this.#decodePlanes(bytes, frame, tables, offset)
		const width = frame.width
		const height = frame.height
		const compCount = frame.components.length
		const channels: 1 | 3 | 4 = compCount === 1 ? 1 : compCount === 3 ? 3 : 4
		const inverted = compCount === 4 && (finalTables.transform === 0 || finalTables.transform === 2)
		const samples = new Uint8Array(width * height * channels)
		const [rowScratch, compHoriz, compVert, compSrcWidth] = this.#prepareUpsample(frame)
		const namedRGB =
			compCount === 3 &&
			frame.components.every((component, index) => component.id === JPEG_TAGS.rgb[index])
		const isRGB =
			compCount === 3 && (namedRGB || (finalTables.transform === 0 && !finalTables.jfif))
		const isYCCK = compCount === 4 && finalTables.transform === 2
		const ycbcrRed = JPEG_YCBCR.red
		const ycbcrGreen = JPEG_YCBCR.green
		const ycbcrBlue = JPEG_YCBCR.blue
		const ycbcrMixed = JPEG_YCBCR.mixed

		const emptyScratch = new Uint8Array(0)
		const scratch0 = rowScratch[0] ?? emptyScratch
		const scratch1 = rowScratch[1] ?? scratch0
		const scratch2 = rowScratch[2] ?? scratch0
		const scratch3 = rowScratch[3] ?? scratch0

		for (let row = 0; row < height; row += 1) {
			this.#upsampleRow(frame, planes, rowScratch, compHoriz, compVert, compSrcWidth, row)
			if (channels === 1) {
				samples.set(scratch0.subarray(0, width), row * width)
			} else if (channels === 4) {
				const dstRow = row * width * 4
				if (isYCCK) {
					for (let x = 0; x < width; x += 1) {
						const y = ((scratch0[x] ?? 0) << 20) + 524_288
						const cb = (scratch1[x] ?? 0) - 128
						const cr = (scratch2[x] ?? 0) - 128
						const rr = (y + cr * ycbcrRed) >> 20
						const gg = (y - cr * ycbcrGreen + ((cb * -ycbcrMixed) & 0xffff_0000)) >> 20
						const bb = (y + cb * ycbcrBlue) >> 20
						const rClamped = rr < 0 ? 0 : rr > 255 ? 255 : rr
						const gClamped = gg < 0 ? 0 : gg > 255 ? 255 : gg
						const bClamped = bb < 0 ? 0 : bb > 255 ? 255 : bb
						const dst = dstRow + x * 4
						samples[dst] = 255 - rClamped
						samples[dst + 1] = 255 - gClamped
						samples[dst + 2] = 255 - bClamped
						samples[dst + 3] = scratch3[x] ?? 0
					}
				} else {
					for (let x = 0; x < width; x += 1) {
						const dst = dstRow + x * 4
						samples[dst] = scratch0[x] ?? 0
						samples[dst + 1] = scratch1[x] ?? 0
						samples[dst + 2] = scratch2[x] ?? 0
						samples[dst + 3] = scratch3[x] ?? 0
					}
				}
			} else if (isRGB) {
				const dstRow = row * width * 3
				for (let x = 0; x < width; x += 1) {
					const dst = dstRow + x * 3
					samples[dst] = scratch0[x] ?? 0
					samples[dst + 1] = scratch1[x] ?? 0
					samples[dst + 2] = scratch2[x] ?? 0
				}
			} else {
				const dstRow = row * width * 3
				for (let x = 0; x < width; x += 1) {
					const y = ((scratch0[x] ?? 0) << 20) + 524_288
					const cb = (scratch1[x] ?? 0) - 128
					const cr = (scratch2[x] ?? 0) - 128
					const rr = (y + cr * ycbcrRed) >> 20
					const gg = (y - cr * ycbcrGreen + ((cb * -ycbcrMixed) & 0xffff_0000)) >> 20
					const bb = (y + cb * ycbcrBlue) >> 20
					const dst = dstRow + x * 3
					samples[dst] = rr < 0 ? 0 : rr > 255 ? 255 : rr
					samples[dst + 1] = gg < 0 ? 0 : gg > 255 ? 255 : gg
					samples[dst + 2] = bb < 0 ? 0 : bb > 255 ? 255 : bb
				}
			}
		}
		return { width, height, channels, inverted, samples }
	}

	#prepareUpsample(
		frame: JPEGFrame,
	): readonly [
		rowScratch: readonly Uint8Array[],
		compHoriz: readonly number[],
		compVert: readonly number[],
		compSrcWidth: readonly number[],
	] {
		const width = frame.width
		const rowScratch = frame.components.map((component) => {
			const horizontal = frame.horizontal / component.horizontal
			const scaledWidth = Math.floor((width + horizontal - 1) / horizontal) * horizontal
			return new Uint8Array(Math.max(width, scaledWidth))
		})
		const compHoriz = frame.components.map((component) => frame.horizontal / component.horizontal)
		const compVert = frame.components.map((component) => frame.vertical / component.vertical)
		const compSrcWidth = compHoriz.map((horizontal) =>
			Math.floor((width + horizontal - 1) / horizontal),
		)
		return [rowScratch, compHoriz, compVert, compSrcWidth]
	}

	#upsampleRow(
		frame: JPEGFrame,
		planes: readonly Uint8Array[],
		rowScratch: readonly Uint8Array[],
		compHoriz: readonly number[],
		compVert: readonly number[],
		compSrcWidth: readonly number[],
		row: number,
	): void {
		const compCount = frame.components.length
		const width = frame.width
		for (let c = 0; c < compCount; c += 1) {
			const component = frame.components[c]
			const plane = planes[c]
			const scratch = rowScratch[c]
			if (component === undefined || plane === undefined || scratch === undefined) continue
			const horizontal = compHoriz[c] ?? 1
			const vertical = compVert[c] ?? 1
			const srcWidth = compSrcWidth[c] ?? width
			const compHeight = component.height
			const compStride = component.stride
			if (horizontal === 1 && vertical === 1) {
				const near = row < compHeight ? row : compHeight - 1
				const nearOffset = near * compStride
				scratch.set(plane.subarray(nearOffset, nearOffset + srcWidth), 0)
			} else {
				const half = vertical >> 1
				const pos = half + row
				const wraps = Math.floor(pos / vertical)
				const later = wraps < compHeight ? wraps : compHeight - 1
				const earlier = wraps <= 1 ? 0 : wraps - 1 < compHeight ? wraps - 1 : compHeight - 1
				const laterFirst = pos % vertical >= half
				const near = laterFirst ? later : earlier
				const far = laterFirst ? earlier : later
				this.#resampleChromaInto(
					plane,
					near * compStride,
					far * compStride,
					srcWidth,
					horizontal,
					vertical,
					scratch,
				)
			}
		}
	}

	static #buildInverseZigzag(): Uint8Array {
		const inv = new Uint8Array(64)
		for (let zig = 0; zig < 64; zig += 1) {
			inv[JPEG_ZIGZAG[zig] ?? 0] = zig
		}
		return inv
	}

	#readByte(bytes: Uint8Array, offset: number): readonly [value: number, offset: number] {
		return offset < bytes.length ? [bytes[offset] ?? 0, offset + 1] : [0, offset]
	}

	#readWord(bytes: Uint8Array, offset: number): readonly [value: number, offset: number] {
		const [high, middle] = this.#readByte(bytes, offset)
		const [low, end] = this.#readByte(bytes, middle)
		return [high * 256 + low, end]
	}

	#readBytes(
		bytes: Uint8Array,
		offset: number,
		count: number,
	): readonly [values: Uint8Array, offset: number] {
		const values = Uint8Array.from({ length: count }, (_, index) => bytes[offset + index] ?? 0)
		return [values, offset >= bytes.length ? offset : Math.min(offset + count, bytes.length)]
	}

	#findFill(bytes: Uint8Array, offset: number): number {
		for (let index = offset; index < bytes.length; index += 1) {
			if (bytes[index] !== 0xff) return index
		}
		return Math.max(offset, bytes.length)
	}

	#findMarker(
		bytes: Uint8Array,
		offset: number,
	): readonly [marker: number | undefined, offset: number] {
		for (let index = offset; index + 1 < bytes.length; index += 1) {
			const code = bytes[index + 1] ?? 0
			if (bytes[index] === 0xff && code !== 0 && code !== 0xff) return [code, index + 2]
		}
		return [undefined, Math.max(offset, bytes.length)]
	}

	#readMarker(
		bytes: Uint8Array,
		offset: number,
		pending: number | undefined,
	): readonly [marker: number | undefined, offset: number] {
		if (pending !== undefined) return [pending, offset]
		const [lead, after] = this.#readByte(bytes, offset)
		if (lead !== 0xff) return [undefined, after]
		return this.#readByte(bytes, this.#findFill(bytes, after))
	}

	#seekMarker(bytes: Uint8Array, offset: number): readonly [marker: number, offset: number] {
		let position = offset
		for (let step = 0; step <= bytes.length; step += 1) {
			const [marker, after] = this.#readMarker(bytes, position, undefined)
			if (marker !== undefined) return [marker, after]
			if (after >= bytes.length) break
			position = after
		}
		throw new ImageError('JPEG stream ended before its start-of-frame marker.', {
			code: 'FORMAT',
			context: { offset: position },
		})
	}

	#matchesRestart(marker: number | undefined): boolean {
		return (
			marker !== undefined && marker >= JPEG_MARKERS.restart && marker <= JPEG_MARKERS.restart + 7
		)
	}

	#matchesShort(left: number, right: number): boolean {
		if (right === 0 || right === -1) return true
		if (left >= 0 === right >= 0) return left <= Math.trunc(32_767 / right)
		if (right < 0) return left <= Math.trunc(-32_768 / right)
		return left >= Math.trunc(-32_768 / right)
	}

	#buildHuffman(counts: readonly number[], values: Uint8Array): JPEGHuffman {
		const total = counts.reduce((sum, count) => sum + count, 0)
		if (total > 256) {
			throw new ImageError(`JPEG Huffman table defines ${total} symbols, past 256.`, {
				code: 'FORMAT',
				context: { total },
			})
		}
		const fastBits = JPEGDecoder.#fastBits
		const lengths = new Uint8Array(257)
		const codes = new Uint16Array(256)
		const limits = new Uint32Array(18)
		const offsets = new Int32Array(17)
		let index = 0
		let code = 0
		for (let length = 1; length <= 16; length += 1) {
			const count = counts[length - 1] ?? 0
			offsets[length] = index - code
			lengths.fill(length, index, index + count)
			for (let symbol = 0; symbol < count; symbol += 1) codes[index + symbol] = code + symbol
			if (count > 0 && code + count - 1 >= 2 ** length) {
				throw new ImageError(`JPEG Huffman table ${length}-bit codes overflow.`, {
					code: 'FORMAT',
					context: { length },
				})
			}
			index += count
			limits[length] = (code + count) * 2 ** (16 - length)
			code = (code + count) * 2
		}
		limits[17] = 0xffff_ffff
		const fastSize = 1 << fastBits
		const fast = new Uint8Array(fastSize)
		for (let prefix = 0; prefix < fastSize; prefix += 1) {
			const padded = prefix << (16 - fastBits)
			let found = 255
			for (let length = 1; length <= fastBits; length += 1) {
				if (padded < (limits[length] ?? 0)) {
					found = (prefix >> (fastBits - length)) + (offsets[length] ?? 0)
					break
				}
			}
			fast[prefix] = found
		}
		const stored = new Uint8Array(256)
		stored.set(values.subarray(0, 256))
		const combined = new Int16Array(fastSize)
		const fastMask = fastSize - 1
		for (let prefix = 0; prefix < fastSize; prefix += 1) {
			const symbol = fast[prefix] ?? 255
			if (symbol >= 255) continue
			const pair = stored[symbol] ?? 0
			const length = lengths[symbol] ?? 0
			const magnitude = pair & 15
			if (magnitude === 0 || length + magnitude > fastBits) continue
			const raw = ((prefix << length) & fastMask) >> (fastBits - magnitude)
			const value = raw < 1 << (magnitude - 1) ? raw - (1 << magnitude) + 1 : raw
			if (value >= -128 && value <= 127) {
				combined[prefix] = value * 256 + ((pair >> 4) & 15) * 16 + length + magnitude
			}
		}
		return { fast, codes, lengths, values: stored, limits, offsets, combined }
	}

	// Mutable bit reader stored in Int32Array(5): [offset, buffer, count, marker (-1=none), ended (0/1)]
	#fillBitsInPlace(bytes: Uint8Array, state: Int32Array): void {
		const byteLen = bytes.length
		let offset = state[0] ?? 0
		let buffer = (state[1] ?? 0) >>> 0
		let count = state[2] ?? 0
		const ended = (state[4] ?? 0) !== 0
		for (let step = 0; step < 8; step += 1) {
			if (ended) {
				count += 8
				if (count > 24) break
				continue
			}
			const byte = offset < byteLen ? (bytes[offset] ?? 0) : 0
			if (offset < byteLen) offset += 1
			if (byte === 0xff) {
				let scan = offset
				for (let probe = offset; probe < byteLen && bytes[probe] === 0xff; probe += 1) {
					scan = probe + 1
				}
				const code = scan < byteLen ? (bytes[scan] ?? 0) : 0
				const next = scan < byteLen ? scan + 1 : scan
				if (code !== 0) {
					state[0] = next
					state[1] = buffer
					state[2] = count
					state[3] = code
					state[4] = 1
					return
				}
				offset = next
			}
			buffer = (buffer | (byte << (24 - count))) >>> 0
			count += 8
			if (count > 24) break
		}
		state[0] = offset
		state[1] = buffer
		state[2] = count
	}

	#decodeHuffmanInPlace(bytes: Uint8Array, state: Int32Array, table: JPEGHuffman): number {
		if ((state[2] ?? 0) < 16) this.#fillBitsInPlace(bytes, state)
		const buffer = (state[1] ?? 0) >>> 0
		const count = state[2] ?? 0
		const fastBits = JPEGDecoder.#fastBits
		const symbol = table.fast[buffer >>> (32 - fastBits)] ?? 255
		if (symbol < 255) {
			const length = table.lengths[symbol] ?? 0
			if (length > count) return -1
			state[1] = (buffer << length) >>> 0
			state[2] = count - length
			return table.values[symbol] ?? 0
		}
		const prefix = buffer >>> 16
		let length = 17
		for (let candidate = fastBits + 1; candidate < 17; candidate += 1) {
			if (prefix < (table.limits[candidate] ?? 0)) {
				length = candidate
				break
			}
		}
		if (length === 17) {
			state[2] = count - 16
			return -1
		}
		if (length > count) return -1
		const index = (buffer >>> (32 - length)) + (table.offsets[length] ?? 0)
		if (index < 0 || index >= 256) return -1
		state[1] = (buffer << length) >>> 0
		state[2] = count - length
		return table.values[index] ?? 0
	}

	#readBitsInPlace(bytes: Uint8Array, state: Int32Array, count: number): number {
		if (count === 0) return 0
		if ((state[2] ?? 0) < count) this.#fillBitsInPlace(bytes, state)
		const avail = state[2] ?? 0
		if (avail < count) return 0
		const buffer = (state[1] ?? 0) >>> 0
		const value = buffer >>> (32 - count)
		state[1] = (buffer << count) >>> 0
		state[2] = avail - count
		return value
	}

	#receiveBitsInPlace(bytes: Uint8Array, state: Int32Array, count: number): number {
		if (count === 0) return 0
		if ((state[2] ?? 0) < count) this.#fillBitsInPlace(bytes, state)
		const avail = state[2] ?? 0
		if (avail < count) return 0
		const buffer = (state[1] ?? 0) >>> 0
		const value = buffer >>> (32 - count)
		state[1] = (buffer << count) >>> 0
		state[2] = avail - count
		return buffer >>> 31 === 1 ? value : value + 1 - (1 << count)
	}

	#readBitInPlace(bytes: Uint8Array, state: Int32Array): boolean {
		if ((state[2] ?? 0) < 1) this.#fillBitsInPlace(bytes, state)
		const avail = state[2] ?? 0
		if (avail < 1) return false
		const buffer = (state[1] ?? 0) >>> 0
		state[1] = (buffer << 1) >>> 0
		state[2] = avail - 1
		return buffer >>> 31 === 1
	}

	#readQuantizers(
		bytes: Uint8Array,
		offset: number,
		tables: JPEGTables,
	): readonly [tables: JPEGTables, offset: number] {
		const [declared, start] = this.#readWord(bytes, offset)
		const invZig = JPEGDecoder.#inverseZigzag
		let left = declared - 2
		let position = start
		let quantizers = tables.quantizers
		for (let step = 0; step < declared; step += 1) {
			if (left <= 0) break
			const [code, after] = this.#readByte(bytes, position)
			if (code >> 4 > 1 || (code & 15) > 3) {
				throw new ImageError(
					`JPEG quantization table ${code & 15} has invalid precision ${code >> 4}.`,
					{ code: 'FORMAT', context: { offset: position, code } },
				)
			}
			const wide = code >> 4 === 1
			const [values, end] = this.#readBytes(bytes, after, wide ? 128 : 64)
			const table = new Uint16Array(64)
			for (let natural = 0; natural < 64; natural += 1) {
				const zig = invZig[natural] ?? 0
				table[natural] = wide
					? (values[zig * 2] ?? 0) * 256 + (values[zig * 2 + 1] ?? 0)
					: (values[zig] ?? 0)
			}
			quantizers = quantizers.with(code & 15, table)
			left -= wide ? 129 : 65
			position = end
		}
		if (left !== 0) {
			throw new ImageError('JPEG quantization segment length does not match its tables.', {
				code: 'FORMAT',
				context: { offset, length: declared },
			})
		}
		return [{ ...tables, quantizers }, position]
	}

	#readHuffmanTables(
		bytes: Uint8Array,
		offset: number,
		tables: JPEGTables,
	): readonly [tables: JPEGTables, offset: number] {
		const [declared, start] = this.#readWord(bytes, offset)
		let left = declared - 2
		let position = start
		let dc = tables.dc
		let ac = tables.ac
		for (let step = 0; step < declared; step += 1) {
			if (left <= 0) break
			const [code, after] = this.#readByte(bytes, position)
			const [sizes, listed] = this.#readBytes(bytes, after, 16)
			const counts = Array.from(sizes)
			const total = counts.reduce((sum, count) => sum + count, 0)
			if (code >> 4 > 1 || (code & 15) > 3 || total > 256) {
				throw new ImageError(
					`JPEG Huffman table ${code & 15} class ${code >> 4} with ${total} symbols is invalid.`,
					{ code: 'FORMAT', context: { offset: position, code, total } },
				)
			}
			const [values, end] = this.#readBytes(bytes, listed, total)
			const table = this.#buildHuffman(counts, values)
			dc = code >> 4 === 0 ? dc.with(code & 15, table) : dc
			ac = code >> 4 === 1 ? ac.with(code & 15, table) : ac
			left -= 17 + total
			position = end
		}
		if (left !== 0) {
			throw new ImageError('JPEG Huffman segment length does not match its tables.', {
				code: 'FORMAT',
				context: { offset, length: declared },
			})
		}
		return [{ ...tables, dc, ac }, position]
	}

	#readApplication(
		bytes: Uint8Array,
		offset: number,
		marker: number,
		tables: JPEGTables,
	): readonly [tables: JPEGTables, offset: number] {
		const [declared, start] = this.#readWord(bytes, offset)
		if (declared < 2) {
			throw new ImageError(
				`JPEG marker 0x${marker.toString(16)} declares invalid segment length ${declared}.`,
				{ code: 'FORMAT', context: { offset, length: declared } },
			)
		}
		const length = declared - 2
		if (marker === 0xe0 && length >= 5) {
			const [tag, after] = this.#readBytes(bytes, start, 5)
			const jfif = JPEG_TAGS.jfif.every((value, index) => tag[index] === value)
			return [jfif ? { ...tables, jfif } : tables, after + length - 5]
		}
		if (marker === 0xee && length >= 12) {
			const [tag, after] = this.#readBytes(bytes, start, 6)
			const [fields, end] = this.#readBytes(bytes, after, 6)
			if (!JPEG_TAGS.adobe.every((value, index) => tag[index] === value)) {
				return [tables, after + length - 6]
			}
			return [{ ...tables, transform: fields[5] ?? 0 }, end + length - 12]
		}
		return [tables, start + length]
	}

	#readTables(
		bytes: Uint8Array,
		offset: number,
		marker: number | undefined,
		tables: JPEGTables,
	): readonly [tables: JPEGTables, offset: number] {
		if (marker === undefined) {
			throw new ImageError('JPEG stream holds non-marker bytes where a marker belongs.', {
				code: 'FORMAT',
				context: { offset },
			})
		}
		if (marker === JPEG_MARKERS.interval) {
			const [length, after] = this.#readWord(bytes, offset)
			const [interval, end] = this.#readWord(bytes, after)
			if (length !== 4) {
				throw new ImageError(`JPEG DRI segment declares length ${length}, not 4.`, {
					code: 'FORMAT',
					context: { offset, length },
				})
			}
			return [{ ...tables, interval }, end]
		}
		if (marker === JPEG_MARKERS.quantization) return this.#readQuantizers(bytes, offset, tables)
		if (marker === JPEG_MARKERS.huffman) return this.#readHuffmanTables(bytes, offset, tables)
		if ((marker >= 0xe0 && marker <= 0xef) || marker === JPEG_MARKERS.comment) {
			return this.#readApplication(bytes, offset, marker, tables)
		}
		const code = `0x${marker.toString(16)}`
		if (JPEG_ARITHMETIC.some((value) => value === marker)) {
			throw new ImageError(`JPEG marker ${code} uses unsupported arithmetic coding.`, {
				code: 'UNSUPPORTED',
				context: { offset, marker },
			})
		}
		if (JPEG_LOSSLESS.some((value) => value === marker)) {
			throw new ImageError(
				`JPEG marker ${code} uses unsupported lossless or hierarchical coding.`,
				{
					code: 'UNSUPPORTED',
					context: { offset, marker },
				},
			)
		}
		throw new ImageError(`JPEG stream holds unsupported or unknown marker ${code}.`, {
			code: 'FORMAT',
			context: { offset, marker },
		})
	}

	#readFrame(
		bytes: Uint8Array,
		offset: number,
		progressive: boolean,
		useComponentChannels = false,
	): readonly [frame: JPEGFrame, offset: number] {
		const [length, measured] = this.#readWord(bytes, offset)
		const [precision, sized] = this.#readByte(bytes, measured)
		const [height, tall] = this.#readWord(bytes, sized)
		const [width, wide] = this.#readWord(bytes, tall)
		const [count, counted] = this.#readByte(bytes, wide)
		if (length < 11) {
			throw new ImageError(`JPEG frame header declares invalid length ${length}.`, {
				code: 'FORMAT',
				context: { offset, length },
			})
		}
		if (precision !== 8) {
			throw new ImageError(`JPEG frame stores ${precision}-bit samples; only 8-bit is supported.`, {
				code: 'UNSUPPORTED',
				context: { offset: measured, precision },
			})
		}
		if (height === 0 || width === 0) {
			throw new ImageError(`JPEG frame declares invalid dimensions ${width}x${height}.`, {
				code: 'FORMAT',
				context: { offset: sized, width, height },
			})
		}
		if ((count !== 1 && count !== 3 && count !== 4) || length !== 8 + 3 * count) {
			throw new ImageError(
				`JPEG frame declares ${count} components in length ${length}; expected 1, 3, or 4.`,
				{ code: 'FORMAT', context: { offset: wide, components: count, length } },
			)
		}
		const [fields, end] = this.#readBytes(bytes, counted, 3 * count)
		const parsed = Array.from({ length: count }, (_, index) => ({
			id: fields[index * 3] ?? 0,
			horizontal: (fields[index * 3 + 1] ?? 0) >> 4,
			vertical: (fields[index * 3 + 1] ?? 0) & 15,
			quantizer: fields[index * 3 + 2] ?? 0,
		}))
		const horizontal = Math.max(1, ...parsed.map((component) => component.horizontal))
		const vertical = Math.max(1, ...parsed.map((component) => component.vertical))
		const invalid = parsed.findIndex(
			(component) =>
				component.horizontal < 1 ||
				component.horizontal > 4 ||
				component.vertical < 1 ||
				component.vertical > 4 ||
				component.quantizer > 3 ||
				horizontal % component.horizontal !== 0 ||
				vertical % component.vertical !== 0,
		)
		if (invalid >= 0) {
			throw new ImageError(
				`JPEG component ${invalid} declares invalid sampling factors or quantization table.`,
				{ code: 'FORMAT', context: { offset: counted, component: invalid } },
			)
		}
		const columns = Math.floor((width + horizontal * 8 - 1) / (horizontal * 8))
		const rows = Math.floor((height + vertical * 8 - 1) / (vertical * 8))
		const components: readonly JPEGComponent[] = parsed.map((component) => ({
			...component,
			width: Math.floor((width * component.horizontal + horizontal - 1) / horizontal),
			height: Math.floor((height * component.vertical + vertical - 1) / vertical),
			stride: columns * component.horizontal * 8,
			rows: rows * component.vertical * 8,
		}))
		const rgbBytes = width * height * 3
		const sampleBytes = width * height * (useComponentChannels ? count : 3)
		const coeffBytes = components.reduce(
			(total, component) => total + component.stride * component.rows * 2,
			0,
		)
		const exceedsCeiling =
			!Number.isSafeInteger(rgbBytes) ||
			!Number.isSafeInteger(sampleBytes) ||
			!Number.isSafeInteger(coeffBytes) ||
			width * height > JPEG_SAMPLE_LIMIT ||
			count * width * height > JPEG_SAMPLE_LIMIT ||
			rgbBytes + 1 > JPEG_SAMPLE_LIMIT ||
			components.some(
				(component) =>
					component.stride * component.rows * (progressive ? 2 : 1) + 15 > JPEG_SAMPLE_LIMIT,
			)
		if (exceedsCeiling) {
			throw new ImageError(
				`JPEG dimensions ${width}x${height} exceed the 32-bit sample limit (${JPEG_SAMPLE_LIMIT}).`,
				{ code: 'LIMIT', context: { offset: sized, width, height } },
			)
		}
		if (this.#limits !== undefined) {
			if (
				(this.#limits.side !== undefined &&
					(width > this.#limits.side || height > this.#limits.side)) ||
				(this.#limits.pixels !== undefined && width * height > this.#limits.pixels) ||
				(this.#limits.bytes !== undefined &&
					(sampleBytes > this.#limits.bytes || coeffBytes > this.#limits.bytes * 2))
			) {
				throw new ImageError(
					`JPEG dimensions ${width}x${height} exceed the configured ImageLimits budget.`,
					{
						code: 'LIMIT',
						context: { width, height, sampleBytes, coeffBytes, limits: this.#limits },
					},
				)
			}
		}
		return [{ width, height, progressive, components, horizontal, vertical, columns, rows }, end]
	}

	#parseHeader(
		bytes: Uint8Array,
		useComponentChannels = false,
	): readonly [frame: JPEGFrame, tables: JPEGTables, offset: number] {
		const [first, opened] = this.#readMarker(bytes, 0, undefined)
		if (first !== JPEG_MARKERS.start) {
			throw new ImageError('JPEG stream opens with no start-of-image marker.', {
				code: 'FORMAT',
				context: { offset: 0 },
			})
		}
		const frames: readonly number[] = [
			JPEG_MARKERS.baseline,
			JPEG_MARKERS.extended,
			JPEG_MARKERS.progressive,
		]
		const [opening, after] = this.#readMarker(bytes, opened, undefined)
		const empty: JPEGTables = {
			quantizers: [undefined, undefined, undefined, undefined],
			dc: [undefined, undefined, undefined, undefined],
			ac: [undefined, undefined, undefined, undefined],
			interval: 0,
			jfif: false,
			transform: undefined,
		}
		let marker = opening
		let offset = after
		let tables = empty
		for (let step = 0; step < bytes.length; step += 1) {
			if (marker !== undefined && frames.includes(marker)) break
			const [read, consumed] = this.#readTables(bytes, offset, marker, tables)
			const [next, later] = this.#seekMarker(bytes, consumed)
			tables = read
			marker = next
			offset = later
		}
		if (marker === undefined || !frames.includes(marker)) {
			throw new ImageError('JPEG stream ended before its start-of-frame marker.', {
				code: 'FORMAT',
				context: { offset },
			})
		}
		const [frame, end] = this.#readFrame(
			bytes,
			offset,
			marker === JPEG_MARKERS.progressive,
			useComponentChannels,
		)
		return [frame, tables, end]
	}

	#readScan(
		bytes: Uint8Array,
		offset: number,
		frame: JPEGFrame,
	): readonly [scan: JPEGScan, offset: number] {
		const [length, measured] = this.#readWord(bytes, offset)
		const [count, counted] = this.#readByte(bytes, measured)
		if (count < 1 || count > 4 || count > frame.components.length || length !== 6 + 2 * count) {
			throw new ImageError(`JPEG scan header declares ${count} components in length ${length}.`, {
				code: 'FORMAT',
				context: { offset, components: count, length },
			})
		}
		const [fields, listed] = this.#readBytes(bytes, counted, 2 * count)
		const ids = Array.from({ length: count }, (_, index) => fields[index * 2] ?? 0)
		const codes = Array.from({ length: count }, (_, index) => fields[index * 2 + 1] ?? 0)
		const components = ids.map((id) =>
			frame.components.findIndex((component) => component.id === id),
		)
		const defect = components.findIndex(
			(component, index) =>
				component < 0 || (codes[index] ?? 0) >> 4 > 3 || ((codes[index] ?? 0) & 15) > 3,
		)
		if (defect >= 0) {
			throw new ImageError(
				`JPEG scan references unknown component ${ids[defect] ?? 0} or table past 3.`,
				{ code: 'FORMAT', context: { offset: counted, component: ids[defect] ?? 0 } },
			)
		}
		if (new Set(components).size !== components.length) {
			throw new ImageError('JPEG scan header lists a duplicate component identifier.', {
				code: 'FORMAT',
				context: { offset: counted, ids },
			})
		}
		const [spectral, end] = this.#readBytes(bytes, listed, 3)
		const start = spectral[0] ?? 0
		const stop = spectral[1] ?? 0
		const high = (spectral[2] ?? 0) >> 4
		const low = (spectral[2] ?? 0) & 15
		const refused = frame.progressive
			? start > 63 ||
				stop > 63 ||
				start > stop ||
				high > 13 ||
				low > 13 ||
				(start === 0 && stop !== 0) ||
				(start > 0 && count !== 1) ||
				(high !== 0 && high !== low + 1)
			: start !== 0 || stop !== 63 || high !== 0 || low !== 0
		if (refused) {
			throw new ImageError(
				`JPEG scan spectral range ${start}..${stop} (bits ${high}/${low}) is invalid.`,
				{ code: 'FORMAT', context: { offset: listed, start, end: stop, high, low } },
			)
		}
		return [
			{
				components,
				dc: codes.map((code) => code >> 4),
				ac: codes.map((code) => code & 15),
				start,
				end: frame.progressive ? stop : 63,
				high,
				low,
			},
			end,
		]
	}

	#decodeSequentialBlockInPlace(
		bytes: Uint8Array,
		state: Int32Array,
		dc: JPEGHuffman,
		ac: JPEGHuffman,
		prediction: number,
		plane: Int16Array,
		blockOffset: number,
	): number {
		const byteLen = bytes.length
		const zigzag = JPEGDecoder.#zigzag
		const fastBits = JPEGDecoder.#fastBits
		const fastShift = 32 - fastBits
		plane.fill(0, blockOffset, blockOffset + 64)
		if ((state[2] ?? 0) < 16) {
			const off = state[0] ?? 0
			if ((state[4] ?? 0) === 0 && off + 4 <= byteLen) {
				const b0 = bytes[off] ?? 0
				const b1 = bytes[off + 1] ?? 0
				const b2 = bytes[off + 2] ?? 0
				const b3 = bytes[off + 3] ?? 0
				if (b0 !== 0xff && b1 !== 0xff && b2 !== 0xff && b3 !== 0xff) {
					const c0 = state[2] ?? 0
					const buf0 = (state[1] ?? 0) >>> 0
					const buf1 = (buf0 | (b0 << (24 - c0))) >>> 0
					const c1 = c0 + 8
					const buf2 = (buf1 | (b1 << (24 - c1))) >>> 0
					const c2 = c1 + 8
					const buf3 = c2 <= 24 ? (buf2 | (b2 << (24 - c2))) >>> 0 : buf2
					const c3 = c2 <= 24 ? c2 + 8 : c2
					const buf4 = c3 <= 24 ? (buf3 | (b3 << (24 - c3))) >>> 0 : buf3
					const c4 = c3 <= 24 ? c3 + 8 : c3
					state[0] = off + (c2 <= 24 ? (c3 <= 24 ? 4 : 3) : 2)
					state[1] = buf4
					state[2] = c4
				} else {
					this.#fillBitsInPlace(bytes, state)
				}
			} else {
				this.#fillBitsInPlace(bytes, state)
			}
		}
		const size = this.#decodeHuffmanInPlace(bytes, state, dc)
		if (size < 0 || size > 15) {
			throw new ImageError('JPEG block holds an undefined DC Huffman code.', {
				code: 'FORMAT',
				context: { offset: state[0] ?? 0 },
			})
		}
		const difference = size === 0 ? 0 : this.#receiveBitsInPlace(bytes, state, size)
		const value = prediction + difference
		if ((value | 0) !== value || value < -32_768 || value > 32_767) {
			throw new ImageError(`JPEG DC value ${value} overflows 16-bit signed coefficient range.`, {
				code: 'FORMAT',
				context: { offset: state[0] ?? 0, value },
			})
		}
		plane[blockOffset] = value
		const acCombined = ac.combined
		let offset = state[0] ?? 0
		let buffer = (state[1] ?? 0) >>> 0
		let count = state[2] ?? 0
		let ended = state[4] ?? 0
		let position = 1
		for (let step = 0; step < 64; step += 1) {
			if (count < 16) {
				if (ended === 0 && offset + 4 <= byteLen) {
					const b0 = bytes[offset] ?? 0
					const b1 = bytes[offset + 1] ?? 0
					const b2 = bytes[offset + 2] ?? 0
					const b3 = bytes[offset + 3] ?? 0
					if (b0 !== 0xff && b1 !== 0xff && b2 !== 0xff && b3 !== 0xff) {
						buffer = (buffer | (b0 << (24 - count))) >>> 0
						count += 8
						buffer = (buffer | (b1 << (24 - count))) >>> 0
						count += 8
						offset += 2
						if (count <= 24) {
							buffer = (buffer | (b2 << (24 - count))) >>> 0
							count += 8
							offset += 1
							if (count <= 24) {
								buffer = (buffer | (b3 << (24 - count))) >>> 0
								count += 8
								offset += 1
							}
						}
					} else {
						state[0] = offset
						state[1] = buffer
						state[2] = count
						this.#fillBitsInPlace(bytes, state)
						offset = state[0] ?? 0
						buffer = (state[1] ?? 0) >>> 0
						count = state[2] ?? 0
						ended = state[4] ?? 0
					}
				} else {
					state[0] = offset
					state[1] = buffer
					state[2] = count
					this.#fillBitsInPlace(bytes, state)
					offset = state[0] ?? 0
					buffer = (state[1] ?? 0) >>> 0
					count = state[2] ?? 0
					ended = state[4] ?? 0
				}
			}
			const fast = acCombined[buffer >>> fastShift] ?? 0
			if (fast !== 0) {
				const length = fast & 15
				if (length > count) {
					throw new ImageError('JPEG stream ended inside an AC Huffman code.', {
						code: 'FORMAT',
						context: { offset },
					})
				}
				const runZeros = (fast >> 4) & 15
				const zig = zigzag[position + runZeros] ?? 63
				plane[blockOffset + zig] = fast >> 8
				position += runZeros + 1
				buffer = (buffer << length) >>> 0
				count -= length
			} else {
				state[0] = offset
				state[1] = buffer
				state[2] = count
				const symbol = this.#decodeHuffmanInPlace(bytes, state, ac)
				if (symbol < 0) {
					throw new ImageError('JPEG block holds an undefined AC Huffman code.', {
						code: 'FORMAT',
						context: { offset: state[0] ?? 0 },
					})
				}
				const mag = symbol & 15
				if (mag === 0) {
					offset = state[0] ?? 0
					buffer = (state[1] ?? 0) >>> 0
					count = state[2] ?? 0
					ended = state[4] ?? 0
					if (symbol !== 0xf0) break
					position += 16
				} else {
					const runZeros = symbol >> 4
					const zig = zigzag[position + runZeros] ?? 63
					plane[blockOffset + zig] = this.#receiveBitsInPlace(bytes, state, mag)
					position += runZeros + 1
					offset = state[0] ?? 0
					buffer = (state[1] ?? 0) >>> 0
					count = state[2] ?? 0
					ended = state[4] ?? 0
				}
			}
			if (position >= 64) break
		}
		state[0] = offset
		state[1] = buffer
		state[2] = count
		return value
	}

	#decodeProgressiveDCInPlace(
		bytes: Uint8Array,
		state: Int32Array,
		table: JPEGHuffman | undefined,
		prediction: number,
		scan: JPEGScan,
		plane: Int16Array,
		blockOffset: number,
	): number {
		if (scan.end !== 0) {
			throw new ImageError('Progressive JPEG scan mixes DC and AC coefficients.', {
				code: 'FORMAT',
				context: { offset: state[0] ?? 0, end: scan.end },
			})
		}
		if ((state[2] ?? 0) < 16) this.#fillBitsInPlace(bytes, state)
		if (scan.high !== 0) {
			if (this.#readBitInPlace(bytes, state)) {
				plane[blockOffset] = (plane[blockOffset] ?? 0) + (1 << scan.low)
			}
			return prediction
		}
		if (table === undefined) {
			throw new ImageError('Progressive JPEG DC scan references a missing Huffman table.', {
				code: 'FORMAT',
				context: { offset: state[0] ?? 0 },
			})
		}
		const size = this.#decodeHuffmanInPlace(bytes, state, table)
		if (size < 0 || size > 15) {
			throw new ImageError('Progressive JPEG block holds an undefined DC Huffman code.', {
				code: 'FORMAT',
				context: { offset: state[0] ?? 0 },
			})
		}
		const difference = size === 0 ? 0 : this.#receiveBitsInPlace(bytes, state, size)
		const value = prediction + difference
		if ((value | 0) !== value || !this.#matchesShort(value, 1 << scan.low)) {
			throw new ImageError(`Progressive JPEG DC value ${value} overflows 16-bit range.`, {
				code: 'FORMAT',
				context: { offset: state[0] ?? 0, value },
			})
		}
		plane[blockOffset] = value * (1 << scan.low)
		return value
	}

	#decodeProgressiveACInPlace(
		bytes: Uint8Array,
		state: Int32Array,
		table: JPEGHuffman,
		run: number,
		scan: JPEGScan,
		plane: Int16Array,
		blockOffset: number,
	): number {
		if (scan.start === 0) {
			throw new ImageError('Progressive JPEG AC scan starts at DC position 0.', {
				code: 'FORMAT',
				context: { offset: state[0] ?? 0 },
			})
		}
		if (run > 0) return run - 1
		const zigzag = JPEGDecoder.#zigzag
		const fastBits = JPEGDecoder.#fastBits
		const fastShift = 32 - fastBits
		const combined = table.combined
		const scale = 1 << scan.low
		const scanEnd = scan.end
		let position = scan.start
		let left = 0
		for (let step = 0; step < 64; step += 1) {
			if ((state[2] ?? 0) < 16) this.#fillBitsInPlace(bytes, state)
			const buffer = (state[1] ?? 0) >>> 0
			const count = state[2] ?? 0
			const fast = combined[buffer >>> fastShift] ?? 0
			if (fast !== 0) {
				const length = fast & 15
				if (length > count) {
					throw new ImageError('JPEG stream ended inside an AC Huffman code.', {
						code: 'FORMAT',
						context: { offset: state[0] ?? 0 },
					})
				}
				const runZeros = (fast >> 4) & 15
				const zig = zigzag[position + runZeros] ?? 63
				plane[blockOffset + zig] = (fast >> 8) * scale
				position += runZeros + 1
				state[1] = (buffer << length) >>> 0
				state[2] = count - length
			} else {
				const symbol = this.#decodeHuffmanInPlace(bytes, state, table)
				if (symbol < 0) {
					throw new ImageError('Progressive JPEG block holds an undefined AC Huffman code.', {
						code: 'FORMAT',
						context: { offset: state[0] ?? 0 },
					})
				}
				const mag = symbol & 15
				const zeros = symbol >> 4
				if (mag === 0 && zeros < 15) {
					const extra = zeros === 0 ? 0 : this.#readBitsInPlace(bytes, state, zeros)
					left = (1 << zeros) + extra - 1
					break
				}
				if (mag === 0) {
					position += 16
				} else {
					const zig = zigzag[position + zeros] ?? 63
					plane[blockOffset + zig] = this.#receiveBitsInPlace(bytes, state, mag) * scale
					position += zeros + 1
				}
			}
			if (position > scanEnd) break
		}
		return left
	}

	#refineProgressiveACInPlace(
		bytes: Uint8Array,
		state: Int32Array,
		table: JPEGHuffman,
		run: number,
		scan: JPEGScan,
		plane: Int16Array,
		blockOffset: number,
	): number {
		if (scan.start === 0) {
			throw new ImageError('Progressive JPEG AC refinement scan starts at DC position 0.', {
				code: 'FORMAT',
				context: { offset: state[0] ?? 0 },
			})
		}
		const zigzag = JPEGDecoder.#zigzag
		const bit = 1 << scan.low
		const scanEnd = scan.end
		let position = scan.start
		let left = run > 0 ? run - 1 : 0
		for (let step = 0; step < 64; step += 1) {
			const symbol = run > 0 ? 0 : this.#decodeHuffmanInPlace(bytes, state, table)
			const mag = symbol & 15
			if (symbol < 0 || (mag !== 0 && mag !== 1)) {
				throw new ImageError('Progressive JPEG block holds an invalid AC refinement code.', {
					code: 'FORMAT',
					context: { offset: state[0] ?? 0 },
				})
			}
			const zeros = symbol >> 4
			const ending = run === 0 && mag === 0 && zeros < 15
			const extra = ending && zeros > 0 ? this.#readBitsInPlace(bytes, state, zeros) : 0
			const value = mag === 1 ? (this.#readBitInPlace(bytes, state) ? bit : -bit) : 0
			const skips = run > 0 || ending ? 64 : zeros
			if (ending) left = (1 << zeros) - 1 + extra
			let skipped = skips
			let reached = position
			for (let index = position; index <= scanEnd; index += 1) {
				const zig = zigzag[index] ?? 63
				const slot = blockOffset + zig
				const coefficient = plane[slot] ?? 0
				reached = index + 1
				if (coefficient !== 0) {
					if (this.#readBitInPlace(bytes, state) && (coefficient & bit) === 0) {
						plane[slot] = coefficient > 0 ? coefficient + bit : coefficient - bit
					}
				} else if (skipped === 0) {
					plane[slot] = value
					break
				} else {
					skipped -= 1
				}
			}
			position = reached
			if (position > scanEnd) break
		}
		return left
	}

	#collectUnit(
		frame: JPEGFrame,
		scan: JPEGScan,
	): ReadonlyArray<readonly [component: number, position: number, column: number, row: number]> {
		return scan.components.flatMap((component, position) => {
			const horizontal = frame.components[component]?.horizontal ?? 1
			const vertical = frame.components[component]?.vertical ?? 1
			return Array.from(
				{ length: horizontal * vertical },
				(_, cell) =>
					[component, position, cell % horizontal, Math.floor(cell / horizontal)] as const,
			)
		})
	}

	#decodeScan(
		bytes: Uint8Array,
		offset: number,
		frame: JPEGFrame,
		scan: JPEGScan,
		tables: JPEGTables,
		coefficients: readonly Int16Array[],
	): readonly [offset: number, marker: number | undefined] {
		const needDC = !frame.progressive || (scan.start === 0 && scan.high === 0)
		const needAC = !frame.progressive || scan.start > 0
		for (let pos = 0; pos < scan.components.length; pos += 1) {
			const compIndex = scan.components[pos] ?? 0
			const comp = frame.components[compIndex]
			if (comp === undefined || tables.quantizers[comp.quantizer] === undefined) {
				throw new ImageError(
					`JPEG scan references missing quantization table ${comp?.quantizer ?? 0}.`,
					{ code: 'FORMAT', context: { offset, component: comp?.id } },
				)
			}
			const dcIndex = scan.dc[pos] ?? 0
			if (needDC && tables.dc[dcIndex] === undefined) {
				throw new ImageError(`JPEG scan references missing DC Huffman table ${dcIndex}.`, {
					code: 'FORMAT',
					context: { offset, table: dcIndex },
				})
			}
			const acIndex = scan.ac[pos] ?? 0
			if (needAC && tables.ac[acIndex] === undefined) {
				throw new ImageError(`JPEG scan references missing AC Huffman table ${acIndex}.`, {
					code: 'FORMAT',
					context: { offset, table: acIndex },
				})
			}
		}

		const unit = this.#collectUnit(frame, scan)
		const unitLen = unit.length
		const single = scan.components.length === 1
		const singleComp = scan.components[0] ?? 0
		const only = frame.components[singleComp]
		const singleAcross = ((only?.width ?? 0) + 7) >> 3
		const singleDown = ((only?.height ?? 0) + 7) >> 3
		const singleGrid = (only?.stride ?? 0) >> 3
		const total = single ? singleAcross * singleDown : frame.columns * frame.rows * unitLen
		const interval = tables.interval === 0 ? 0x7fff_ffff : tables.interval

		const state = new Int32Array(5)
		state[0] = offset
		state[3] = -1
		const predictions = new Int32Array(4)
		let run = 0
		let todo = interval
		for (let index = 0; index < total; index += 1) {
			const unitIdx = single ? 0 : index % unitLen
			const unitEntry = single ? undefined : unit[unitIdx]
			const component = single ? singleComp : (unitEntry?.[0] ?? 0)
			const position = single ? 0 : (unitEntry?.[1] ?? 0)
			const last = single ? true : unitIdx === unitLen - 1
			const described = frame.components[component]
			const block = single
				? (index % singleAcross) + Math.floor(index / singleAcross) * singleGrid
				: (Math.floor(index / unitLen) % frame.columns) * (described?.horizontal ?? 1) +
					(unitEntry?.[2] ?? 0) +
					(Math.floor(Math.floor(index / unitLen) / frame.columns) * (described?.vertical ?? 1) +
						(unitEntry?.[3] ?? 0)) *
						((described?.stride ?? 0) >> 3)
			const plane = coefficients[component]
			if (plane === undefined) continue
			const blockOffset = block * 64
			const dc = tables.dc[scan.dc[position] ?? 0]
			const ac = tables.ac[scan.ac[position] ?? 0]
			const prediction = predictions[component] ?? 0
			if (!frame.progressive) {
				if (dc === undefined || ac === undefined) {
					throw new ImageError('JPEG sequential scan is missing required Huffman tables.', {
						code: 'FORMAT',
						context: { offset: state[0] ?? 0 },
					})
				}
				predictions[component] = this.#decodeSequentialBlockInPlace(
					bytes,
					state,
					dc,
					ac,
					prediction,
					plane,
					blockOffset,
				)
			} else if (!single || scan.start === 0) {
				predictions[component] = this.#decodeProgressiveDCInPlace(
					bytes,
					state,
					dc,
					prediction,
					scan,
					plane,
					blockOffset,
				)
			} else {
				if (ac === undefined) {
					throw new ImageError('JPEG progressive AC scan is missing its Huffman table.', {
						code: 'FORMAT',
						context: { offset: state[0] ?? 0 },
					})
				}
				run =
					scan.high === 0
						? this.#decodeProgressiveACInPlace(bytes, state, ac, run, scan, plane, blockOffset)
						: this.#refineProgressiveACInPlace(bytes, state, ac, run, scan, plane, blockOffset)
			}
			if (last) {
				todo -= 1
				if (todo <= 0) {
					if ((state[2] ?? 0) < 24) this.#fillBitsInPlace(bytes, state)
					const marker = state[3] === -1 ? undefined : state[3]
					if (!this.#matchesRestart(marker)) {
						return [state[0] ?? 0, marker]
					}
					state[1] = 0
					state[2] = 0
					state[3] = -1
					state[4] = 0
					predictions.fill(0)
					run = 0
					todo = interval
				}
			}
		}
		const finalMarker = state[3] === -1 ? undefined : state[3]
		return [state[0] ?? 0, finalMarker]
	}

	#decodeScans(
		bytes: Uint8Array,
		frame: JPEGFrame,
		tables: JPEGTables,
		offset: number,
	): readonly [coefficients: readonly Int16Array[], tables: JPEGTables] {
		const [opening, after] = this.#readMarker(bytes, offset, undefined)
		const coefficients = frame.components.map(
			(component) => new Int16Array(component.stride * component.rows),
		)
		let marker = opening
		let position = after
		let current = tables
		let decodedAnyScan = false
		for (let step = 0; step < bytes.length; step += 1) {
			if (marker === JPEG_MARKERS.end) break
			if (marker === undefined && !this.#complete && decodedAnyScan && position >= bytes.length) {
				return [coefficients, current]
			}
			if (
				marker === JPEG_MARKERS.baseline ||
				marker === JPEG_MARKERS.extended ||
				marker === JPEG_MARKERS.progressive
			) {
				throw new ImageError('JPEG stream contains a duplicate start-of-frame marker.', {
					code: 'FORMAT',
					context: { offset: position, marker },
				})
			}
			if (marker === JPEG_MARKERS.scan) {
				const [scan, scanned] = this.#readScan(bytes, position, frame)
				const [endOffset, bitsMarker] = this.#decodeScan(
					bytes,
					scanned,
					frame,
					scan,
					current,
					coefficients,
				)
				const [pending, resumed] =
					bitsMarker === undefined ? this.#findMarker(bytes, endOffset) : [bitsMarker, endOffset]
				const [next, later] = this.#readMarker(bytes, resumed, pending)
				const [following, end] = this.#matchesRestart(next)
					? this.#readMarker(bytes, later, undefined)
					: [next, later]
				decodedAnyScan = true
				marker = following
				position = end
			} else if (marker === JPEG_MARKERS.lines) {
				const [length, counted] = this.#readWord(bytes, position)
				const [lines, end] = this.#readWord(bytes, counted)
				if (length !== 4 || lines !== frame.height) {
					throw new ImageError(
						`JPEG DNL segment declares ${lines} lines (length ${length}); frame has ${frame.height}.`,
						{ code: 'FORMAT', context: { offset: position, length, lines } },
					)
				}
				const [next, later] = this.#readMarker(bytes, end, undefined)
				marker = next
				position = later
			} else {
				const [read, consumed] = this.#readTables(bytes, position, marker, current)
				const [next, later] = this.#readMarker(bytes, consumed, undefined)
				current = read
				marker = next
				position = later
			}
		}
		if (!decodedAnyScan) {
			throw new ImageError('JPEG stream contains no entropy-coded scan before end-of-image.', {
				code: 'FORMAT',
				context: { offset: position },
			})
		}
		if (marker !== JPEG_MARKERS.end && this.#complete) {
			throw new ImageError('JPEG stream ended before its end-of-image marker.', {
				code: 'FORMAT',
				context: { offset: position },
			})
		}
		return [coefficients, current]
	}

	#decodePlanes(
		bytes: Uint8Array,
		frame: JPEGFrame,
		tables: JPEGTables,
		offset: number,
	): readonly [readonly Uint8Array[], JPEGTables] {
		const [coefficients, finalTables] = this.#decodeScans(bytes, frame, tables, offset)
		const idctWork = new Int32Array(64)
		const planes = frame.components.map((component, index) => {
			const stored = coefficients[index] ?? new Int16Array(0)
			const quantizer = finalTables.quantizers[component.quantizer]
			if (quantizer === undefined) {
				throw new ImageError(
					`JPEG component ${component.id} references missing quantization table ${component.quantizer}.`,
					{ code: 'FORMAT', context: { component: component.id, quantizer: component.quantizer } },
				)
			}
			return this.#computePlane(component, stored, quantizer, idctWork)
		})
		return [planes, finalTables]
	}

	#computePlane(
		component: JPEGComponent,
		coefficients: Int16Array,
		quantizer: Uint16Array,
		work: Int32Array,
	): Uint8Array {
		const [c0, c1, c2, c3, c4, c5, c6, c7, c8, c9, c10, c11] = JPEG_IDCT
		const stride = component.stride
		const plane = new Uint8Array(stride * component.rows)
		const across = (component.width + 7) >> 3
		const down = (component.height + 7) >> 3
		const grid = stride >> 3
		const pass1Bias = 1 << 9
		const bias = (1 << 16) + 128 * (1 << 17)
		for (let blockRow = 0; blockRow < down; blockRow += 1) {
			const rowBlockBase = blockRow * grid
			const pixelRowBase = blockRow * 8 * stride
			for (let blockCol = 0; blockCol < across; blockCol += 1) {
				const at = (rowBlockBase + blockCol) * 64
				for (let column = 0; column < 8; column += 1) {
					const s0 = (coefficients[at + column] ?? 0) * (quantizer[column] ?? 0)
					const s1 = (coefficients[at + column + 8] ?? 0) * (quantizer[column + 8] ?? 0)
					const s2 = (coefficients[at + column + 16] ?? 0) * (quantizer[column + 16] ?? 0)
					const s3 = (coefficients[at + column + 24] ?? 0) * (quantizer[column + 24] ?? 0)
					const s4 = (coefficients[at + column + 32] ?? 0) * (quantizer[column + 32] ?? 0)
					const s5 = (coefficients[at + column + 40] ?? 0) * (quantizer[column + 40] ?? 0)
					const s6 = (coefficients[at + column + 48] ?? 0) * (quantizer[column + 48] ?? 0)
					const s7 = (coefficients[at + column + 56] ?? 0) * (quantizer[column + 56] ?? 0)
					if (s1 === 0 && s2 === 0 && s3 === 0 && s4 === 0 && s5 === 0 && s6 === 0 && s7 === 0) {
						const dc = s0 * 4
						work[column] = dc
						work[column + 8] = dc
						work[column + 16] = dc
						work[column + 24] = dc
						work[column + 32] = dc
						work[column + 40] = dc
						work[column + 48] = dc
						work[column + 56] = dc
					} else {
						const rotated = (s2 + s6) * c0
						const even2 = rotated + s6 * c1
						const even3 = rotated + s2 * c2
						const even0 = (s0 + s4) * 4096
						const even1 = (s0 - s4) * 4096
						const shared = (s7 + s3 + s5 + s1) * c3
						const p1 = shared + (s7 + s1) * c8
						const p2 = shared + (s5 + s3) * c9
						const p3 = (s7 + s3) * c10
						const p4 = (s5 + s1) * c11
						const x0 = even0 + even3 + pass1Bias
						const x1 = even1 + even2 + pass1Bias
						const x2 = even1 - even2 + pass1Bias
						const x3 = even0 - even3 + pass1Bias
						const t0 = s7 * c4 + p1 + p3
						const t1 = s5 * c5 + p2 + p4
						const t2 = s3 * c6 + p2 + p3
						const t3 = s1 * c7 + p1 + p4
						work[column] = (x0 + t3) >> 10
						work[column + 8] = (x1 + t2) >> 10
						work[column + 16] = (x2 + t1) >> 10
						work[column + 24] = (x3 + t0) >> 10
						work[column + 32] = (x3 - t0) >> 10
						work[column + 40] = (x2 - t1) >> 10
						work[column + 48] = (x1 - t2) >> 10
						work[column + 56] = (x0 - t3) >> 10
					}
				}
				const colOffset = pixelRowBase + blockCol * 8
				for (let line = 0; line < 8; line += 1) {
					const base = line * 8
					const s0 = work[base] ?? 0
					const s1 = work[base + 1] ?? 0
					const s2 = work[base + 2] ?? 0
					const s3 = work[base + 3] ?? 0
					const s4 = work[base + 4] ?? 0
					const s5 = work[base + 5] ?? 0
					const s6 = work[base + 6] ?? 0
					const s7 = work[base + 7] ?? 0
					const dst = colOffset + line * stride
					if (s1 === 0 && s2 === 0 && s3 === 0 && s4 === 0 && s5 === 0 && s6 === 0 && s7 === 0) {
						const v = (s0 * 4096 + bias) >> 17
						const clamped = v < 0 ? 0 : v > 255 ? 255 : v
						plane[dst] = clamped
						plane[dst + 1] = clamped
						plane[dst + 2] = clamped
						plane[dst + 3] = clamped
						plane[dst + 4] = clamped
						plane[dst + 5] = clamped
						plane[dst + 6] = clamped
						plane[dst + 7] = clamped
					} else {
						const rotated = (s2 + s6) * c0
						const even2 = rotated + s6 * c1
						const even3 = rotated + s2 * c2
						const even0 = (s0 + s4) * 4096
						const even1 = (s0 - s4) * 4096
						const shared = (s7 + s3 + s5 + s1) * c3
						const p1 = shared + (s7 + s1) * c8
						const p2 = shared + (s5 + s3) * c9
						const p3 = (s7 + s3) * c10
						const p4 = (s5 + s1) * c11
						const x0 = even0 + even3 + bias
						const x1 = even1 + even2 + bias
						const x2 = even1 - even2 + bias
						const x3 = even0 - even3 + bias
						const t0 = s7 * c4 + p1 + p3
						const t1 = s5 * c5 + p2 + p4
						const t2 = s3 * c6 + p2 + p3
						const t3 = s1 * c7 + p1 + p4
						const v0 = (x0 + t3) >> 17
						const v1 = (x1 + t2) >> 17
						const v2 = (x2 + t1) >> 17
						const v3 = (x3 + t0) >> 17
						const v4 = (x3 - t0) >> 17
						const v5 = (x2 - t1) >> 17
						const v6 = (x1 - t2) >> 17
						const v7 = (x0 - t3) >> 17
						plane[dst] = v0 < 0 ? 0 : v0 > 255 ? 255 : v0
						plane[dst + 1] = v1 < 0 ? 0 : v1 > 255 ? 255 : v1
						plane[dst + 2] = v2 < 0 ? 0 : v2 > 255 ? 255 : v2
						plane[dst + 3] = v3 < 0 ? 0 : v3 > 255 ? 255 : v3
						plane[dst + 4] = v4 < 0 ? 0 : v4 > 255 ? 255 : v4
						plane[dst + 5] = v5 < 0 ? 0 : v5 > 255 ? 255 : v5
						plane[dst + 6] = v6 < 0 ? 0 : v6 > 255 ? 255 : v6
						plane[dst + 7] = v7 < 0 ? 0 : v7 > 255 ? 255 : v7
					}
				}
			}
		}
		return plane
	}

	#resampleChromaInto(
		plane: Uint8Array,
		nearOffset: number,
		farOffset: number,
		width: number,
		horizontal: number,
		vertical: number,
		out: Uint8Array,
	): void {
		if (horizontal === 1 && vertical === 1) {
			out.set(plane.subarray(nearOffset, nearOffset + width), 0)
			return
		}
		if (horizontal === 1 && vertical === 2) {
			for (let index = 0; index < width; index += 1) {
				out[index] =
					(3 * (plane[nearOffset + index] ?? 0) + (plane[farOffset + index] ?? 0) + 2) >> 2
			}
			return
		}
		if (horizontal === 2 && vertical === 1) {
			const last = width - 1
			const outLen = width * 2
			if (width === 1) {
				const v = plane[nearOffset] ?? 0
				out[0] = v
				out[1] = v
				return
			}
			out[0] = plane[nearOffset] ?? 0
			out[1] = ((plane[nearOffset] ?? 0) * 3 + (plane[nearOffset + 1] ?? 0) + 2) >> 2
			// Preserve stb_image 2.32 penultimate weight for baseline422.jpg parity.
			for (let sample = 1; sample < last; sample += 1) {
				const cur = plane[nearOffset + sample] ?? 0
				const triple = cur * 3 + 2
				out[sample * 2] = (triple + (plane[nearOffset + sample - 1] ?? 0)) >> 2
				out[sample * 2 + 1] = (triple + (plane[nearOffset + sample + 1] ?? 0)) >> 2
			}
			out[2 * last] =
				((plane[nearOffset + last - 1] ?? 0) * 3 + (plane[nearOffset + last] ?? 0) + 2) >> 2
			out[outLen - 1] = plane[nearOffset + last] ?? 0
			return
		}
		if (horizontal === 2 && vertical === 2) {
			if (width === 1) {
				const v = (3 * (plane[nearOffset] ?? 0) + (plane[farOffset] ?? 0) + 2) >> 2
				out[0] = v
				out[1] = v
				return
			}
			const first = 3 * (plane[nearOffset] ?? 0) + (plane[farOffset] ?? 0)
			out[0] = (first + 2) >> 2
			let previous = first
			for (let sample = 1; sample < width; sample += 1) {
				const current = 3 * (plane[nearOffset + sample] ?? 0) + (plane[farOffset + sample] ?? 0)
				out[sample * 2 - 1] = (3 * previous + current + 8) >> 4
				out[sample * 2] = (3 * current + previous + 8) >> 4
				previous = current
			}
			out[width * 2 - 1] = (previous + 2) >> 2
			return
		}
		for (let sample = 0; sample < width; sample += 1) {
			const v = plane[nearOffset + sample] ?? 0
			const base = sample * horizontal
			for (let rep = 0; rep < horizontal; rep += 1) {
				out[base + rep] = v
			}
		}
	}
}
