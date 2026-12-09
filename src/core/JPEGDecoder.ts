import type {
	ImageLimits,
	JPEGBits,
	JPEGColorFallback,
	JPEGComponent,
	JPEGDecoderInterface,
	JPEGDecoderOptions,
	JPEGFrame,
	JPEGHuffman,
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
	JPEG_LOSSLESS,
	JPEG_MARKERS,
	JPEG_SAMPLE_LIMIT,
	JPEG_TAGS,
	JPEG_YCBCR,
	JPEG_ZIGZAG,
} from './constants.js'
import { ImageError } from './errors.js'
import { computeJPEGIDCT, readJPEGHeader } from './helpers.js'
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
		const [coefficients, finalTables] = this.#decodeScans(bytes, frame, tables, offset)
		const unitQuantizer = new Uint16Array(64).fill(1)
		const planes = frame.components.map((component, index) => {
			const stored = coefficients[index] ?? new Int16Array(0)
			const quantizer = finalTables.quantizers[component.quantizer]
			const dequantized = frame.progressive ? this.#dequantize(stored, quantizer) : stored
			return this.#computePlane(component, dequantized, unitQuantizer)
		})
		const samples = new Uint8Array(frame.width * frame.height * 3)
		for (let row = 0; row < frame.height; row += 1) {
			samples.set(this.#computeRow(frame, planes, finalTables, row), row * frame.width * 3)
		}
		return { width: frame.width, height: frame.height, samples }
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
		const fast = Uint8Array.from({ length: 1 << JPEG_FAST_BITS }, (_, prefix) => {
			const padded = prefix << (16 - JPEG_FAST_BITS)
			for (let length = 1; length <= JPEG_FAST_BITS; length += 1) {
				if (padded < (limits[length] ?? 0)) {
					return (prefix >> (JPEG_FAST_BITS - length)) + (offsets[length] ?? 0)
				}
			}
			return 255
		})
		const stored = new Uint8Array(256)
		stored.set(values.subarray(0, 256))
		const combined = new Int16Array(1 << JPEG_FAST_BITS)
		for (let prefix = 0; prefix < combined.length; prefix += 1) {
			const symbol = fast[prefix] ?? 255
			const pair = stored[symbol] ?? 0
			const length = lengths[symbol] ?? 0
			const magnitude = pair & 15
			const raw = ((prefix << length) & ((1 << JPEG_FAST_BITS) - 1)) >> (JPEG_FAST_BITS - magnitude)
			const value = raw < 1 << (magnitude - 1) ? raw - (1 << magnitude) + 1 : raw
			const fits = symbol < 255 && magnitude !== 0 && length + magnitude <= JPEG_FAST_BITS
			if (fits && value >= -128 && value <= 127) {
				combined[prefix] = value * 256 + ((pair >> 4) & 15) * 16 + length + magnitude
			}
		}
		return { fast, codes, lengths, values: stored, limits, offsets, combined }
	}

	#fillBits(bytes: Uint8Array, bits: JPEGBits): JPEGBits {
		let offset = bits.offset
		let buffer = bits.buffer
		let count = bits.count
		for (let step = 0; step < 8; step += 1) {
			const [byte, after] = bits.ended ? [0, offset] : this.#readByte(bytes, offset)
			const [code, next] =
				byte === 0xff ? this.#readByte(bytes, this.#findFill(bytes, after)) : [0, after]
			if (code !== 0) return { offset: next, buffer, count, marker: code, ended: true }
			offset = next
			buffer = (buffer | (byte << (24 - count))) >>> 0
			count += 8
			if (count > 24) break
		}
		return { offset, buffer, count, marker: bits.marker, ended: bits.ended }
	}

	#decodeHuffman(
		bytes: Uint8Array,
		bits: JPEGBits,
		table: JPEGHuffman | undefined,
	): readonly [symbol: number, bits: JPEGBits] {
		const filled = bits.count < 16 ? this.#fillBits(bytes, bits) : bits
		if (table === undefined) return [0, filled]
		const symbol = table.fast[filled.buffer >>> (32 - JPEG_FAST_BITS)] ?? 255
		if (symbol < 255) {
			const length = table.lengths[symbol] ?? 0
			if (length > filled.count) return [-1, filled]
			const buffer = (filled.buffer << length) >>> 0
			return [table.values[symbol] ?? 0, { ...filled, buffer, count: filled.count - length }]
		}
		const prefix = filled.buffer >>> 16
		let length = 17
		for (let candidate = JPEG_FAST_BITS + 1; candidate < 17; candidate += 1) {
			if (prefix < (table.limits[candidate] ?? 0)) {
				length = candidate
				break
			}
		}
		if (length === 17) return [-1, { ...filled, count: filled.count - 16 }]
		if (length > filled.count) return [-1, filled]
		const index = (filled.buffer >>> (32 - length)) + (table.offsets[length] ?? 0)
		if (index < 0 || index >= 256) return [-1, filled]
		const buffer = (filled.buffer << length) >>> 0
		return [table.values[index] ?? 0, { ...filled, buffer, count: filled.count - length }]
	}

	#readBits(
		bytes: Uint8Array,
		bits: JPEGBits,
		count: number,
	): readonly [value: number, bits: JPEGBits] {
		const filled = bits.count < count ? this.#fillBits(bytes, bits) : bits
		if (filled.count < count) return [0, filled]
		const rotated = ((filled.buffer << count) | (filled.buffer >>> (-count & 31))) >>> 0
		const mask = (1 << count) - 1
		const buffer = (rotated & ~mask) >>> 0
		return [rotated & mask, { ...filled, buffer, count: filled.count - count }]
	}

	#receiveBits(
		bytes: Uint8Array,
		bits: JPEGBits,
		count: number,
	): readonly [value: number, bits: JPEGBits] {
		const filled = bits.count < count ? this.#fillBits(bytes, bits) : bits
		if (filled.count < count) return [0, filled]
		const [value, after] = this.#readBits(bytes, filled, count)
		return [filled.buffer >>> 31 === 1 ? value : value + 1 - (1 << count), after]
	}

	#readBit(bytes: Uint8Array, bits: JPEGBits): readonly [set: boolean, bits: JPEGBits] {
		const filled = bits.count < 1 ? this.#fillBits(bytes, bits) : bits
		if (filled.count < 1) return [false, filled]
		const buffer = (filled.buffer << 1) >>> 0
		return [filled.buffer >>> 31 === 1, { ...filled, buffer, count: filled.count - 1 }]
	}

	#readQuantizers(
		bytes: Uint8Array,
		offset: number,
		tables: JPEGTables,
	): readonly [tables: JPEGTables, offset: number] {
		const [declared, start] = this.#readWord(bytes, offset)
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
			const table = Uint16Array.from({ length: 64 }, (_, natural) => {
				const zig = JPEG_ZIGZAG.findIndex((entry) => entry === natural)
				return wide ? (values[zig * 2] ?? 0) * 256 + (values[zig * 2 + 1] ?? 0) : (values[zig] ?? 0)
			})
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
		const coeffBytes = components.reduce(
			(total, component) => total + component.stride * component.rows * 2,
			0,
		)
		const exceedsCeiling =
			!Number.isSafeInteger(rgbBytes) ||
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
					(rgbBytes > this.#limits.bytes || coeffBytes > this.#limits.bytes * 2))
			) {
				throw new ImageError(
					`JPEG dimensions ${width}x${height} exceed the configured ImageLimits budget.`,
					{ code: 'LIMIT', context: { width, height, rgbBytes, coeffBytes, limits: this.#limits } },
				)
			}
		}
		return [{ width, height, progressive, components, horizontal, vertical, columns, rows }, end]
	}

	#parseHeader(bytes: Uint8Array): readonly [frame: JPEGFrame, tables: JPEGTables, offset: number] {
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
		const [frame, end] = this.#readFrame(bytes, offset, marker === JPEG_MARKERS.progressive)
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
		const latest = codes
		const [spectral, end] = this.#readBytes(bytes, listed, 3)
		const start = spectral[0] ?? 0
		const stop = spectral[1] ?? 0
		const high = (spectral[2] ?? 0) >> 4
		const low = (spectral[2] ?? 0) & 15
		const refused = frame.progressive
			? start > 63 || stop > 63 || start > stop || high > 13 || low > 13
			: start !== 0 || high !== 0 || low !== 0
		if (refused) {
			throw new ImageError(
				`JPEG scan spectral range ${start}..${stop} (bits ${high}/${low}) is invalid.`,
				{ code: 'FORMAT', context: { offset: listed, start, end: stop, high, low } },
			)
		}
		return [
			{
				components,
				dc: latest.map((code) => code >> 4),
				ac: latest.map((code) => code & 15),
				start,
				end: frame.progressive ? stop : 63,
				high,
				low,
			},
			end,
		]
	}

	#decodeSequentialBlock(
		bytes: Uint8Array,
		bits: JPEGBits,
		dc: JPEGHuffman | undefined,
		ac: JPEGHuffman | undefined,
		prediction: number,
		quantizer: Uint16Array | undefined,
	): readonly [block: Int16Array, bits: JPEGBits, prediction: number] {
		const [size, coded] = this.#decodeHuffman(
			bytes,
			bits.count < 16 ? this.#fillBits(bytes, bits) : bits,
			dc,
		)
		if (size < 0 || size > 15) {
			throw new ImageError('JPEG block holds an undefined DC Huffman code.', {
				code: 'FORMAT',
				context: { offset: coded.offset },
			})
		}
		const [difference, received] = size === 0 ? [0, coded] : this.#receiveBits(bytes, coded, size)
		const value = prediction + difference
		const scale = quantizer?.[0] ?? 0
		if ((value | 0) !== value || !this.#matchesShort(value, scale)) {
			throw new ImageError(`JPEG DC value ${value} overflows 16-bit signed coefficient range.`, {
				code: 'FORMAT',
				context: { offset: received.offset, value },
			})
		}
		const entries: Array<readonly [natural: number, value: number]> = [[0, value * scale]]
		let position = 1
		let state = received
		for (let step = 0; step < 64; step += 1) {
			const ready = state.count < 16 ? this.#fillBits(bytes, state) : state
			const fast = ac?.combined[ready.buffer >>> (32 - JPEG_FAST_BITS)] ?? 0
			const [symbol, decoded] = fast === 0 ? this.#decodeHuffman(bytes, ready, ac) : [0, ready]
			if (symbol < 0) {
				throw new ImageError('JPEG block holds an undefined AC Huffman code.', {
					code: 'FORMAT',
					context: { offset: ready.offset },
				})
			}
			if (fast !== 0) {
				const length = fast & 15
				if (length > ready.count) {
					throw new ImageError('JPEG stream ended inside an AC Huffman code.', {
						code: 'FORMAT',
						context: { offset: ready.offset },
					})
				}
				const zig = JPEG_ZIGZAG[position + ((fast >> 4) & 15)] ?? 63
				entries.push([zig, (fast >> 8) * (quantizer?.[zig] ?? 0)])
				position += ((fast >> 4) & 15) + 1
				state = { ...ready, buffer: (ready.buffer << length) >>> 0, count: ready.count - length }
			} else if ((symbol & 15) === 0) {
				state = decoded
				if (symbol !== 0xf0) break
				position += 16
			} else {
				const zig = JPEG_ZIGZAG[position + (symbol >> 4)] ?? 63
				const [coefficient, after] = this.#receiveBits(bytes, decoded, symbol & 15)
				entries.push([zig, coefficient * (quantizer?.[zig] ?? 0)])
				position += (symbol >> 4) + 1
				state = after
			}
			if (position >= 64) break
		}
		const assigned = new Map(entries)
		const block = Int16Array.from({ length: 64 }, (_, index) => assigned.get(index) ?? 0)
		return [block, state, value]
	}

	#decodeProgressiveDC(
		bytes: Uint8Array,
		bits: JPEGBits,
		previous: Int16Array,
		table: JPEGHuffman | undefined,
		prediction: number,
		scan: JPEGScan,
	): readonly [block: Int16Array, bits: JPEGBits, prediction: number] {
		if (scan.end !== 0) {
			throw new ImageError('Progressive JPEG scan mixes DC and AC coefficients.', {
				code: 'FORMAT',
				context: { offset: bits.offset, end: scan.end },
			})
		}
		const filled = bits.count < 16 ? this.#fillBits(bytes, bits) : bits
		if (scan.high !== 0) {
			const [set, after] = this.#readBit(bytes, filled)
			const nextDC = set ? (previous[0] ?? 0) + (1 << scan.low) : (previous[0] ?? 0)
			const block = Int16Array.from(previous, (entry, index) => (index === 0 ? nextDC : entry))
			return [block, after, prediction]
		}
		const [size, coded] = this.#decodeHuffman(bytes, filled, table)
		if (size < 0 || size > 15) {
			throw new ImageError('Progressive JPEG block holds an undefined DC Huffman code.', {
				code: 'FORMAT',
				context: { offset: filled.offset },
			})
		}
		const [difference, received] = size === 0 ? [0, coded] : this.#receiveBits(bytes, coded, size)
		const value = prediction + difference
		if ((value | 0) !== value || !this.#matchesShort(value, 1 << scan.low)) {
			throw new ImageError(`Progressive JPEG DC value ${value} overflows 16-bit range.`, {
				code: 'FORMAT',
				context: { offset: received.offset, value },
			})
		}
		const nextDC = value * (1 << scan.low)
		const block = Int16Array.from(previous, (entry, index) => (index === 0 ? nextDC : entry))
		return [block, received, value]
	}

	#decodeProgressiveAC(
		bytes: Uint8Array,
		bits: JPEGBits,
		previous: Int16Array,
		table: JPEGHuffman | undefined,
		run: number,
		scan: JPEGScan,
	): readonly [block: Int16Array, bits: JPEGBits, run: number] {
		if (scan.start === 0) {
			throw new ImageError('Progressive JPEG AC scan starts at DC position 0.', {
				code: 'FORMAT',
				context: { offset: bits.offset },
			})
		}
		if (run > 0) return [previous, bits, run - 1]
		const entries: Array<readonly [natural: number, value: number]> = []
		let position = scan.start
		let state = bits
		let left = 0
		for (let step = 0; step < 64; step += 1) {
			const ready = state.count < 16 ? this.#fillBits(bytes, state) : state
			const fast = table?.combined[ready.buffer >>> (32 - JPEG_FAST_BITS)] ?? 0
			const [symbol, decoded] = fast === 0 ? this.#decodeHuffman(bytes, ready, table) : [0, ready]
			if (symbol < 0) {
				throw new ImageError('Progressive JPEG block holds an undefined AC Huffman code.', {
					code: 'FORMAT',
					context: { offset: ready.offset },
				})
			}
			if (fast !== 0) {
				const length = fast & 15
				if (length > ready.count) {
					throw new ImageError('JPEG stream ended inside an AC Huffman code.', {
						code: 'FORMAT',
						context: { offset: ready.offset },
					})
				}
				const zig = JPEG_ZIGZAG[position + ((fast >> 4) & 15)] ?? 63
				entries.push([zig, (fast >> 8) * (1 << scan.low)])
				position += ((fast >> 4) & 15) + 1
				state = { ...ready, buffer: (ready.buffer << length) >>> 0, count: ready.count - length }
			} else if ((symbol & 15) === 0 && symbol >> 4 < 15) {
				const zeros = symbol >> 4
				const [extra, after] = zeros === 0 ? [0, decoded] : this.#readBits(bytes, decoded, zeros)
				left = (1 << zeros) + extra - 1
				state = after
				break
			} else if ((symbol & 15) === 0) {
				position += 16
				state = decoded
			} else {
				const zig = JPEG_ZIGZAG[position + (symbol >> 4)] ?? 63
				const [coefficient, after] = this.#receiveBits(bytes, decoded, symbol & 15)
				entries.push([zig, coefficient * (1 << scan.low)])
				position += (symbol >> 4) + 1
				state = after
			}
			if (position > scan.end) break
		}
		if (entries.length === 0) return [previous, state, left]
		const updates = new Map(entries)
		const block = Int16Array.from(previous, (entry, index) => updates.get(index) ?? entry)
		return [block, state, left]
	}

	#refineProgressiveAC(
		bytes: Uint8Array,
		bits: JPEGBits,
		previous: Int16Array,
		table: JPEGHuffman | undefined,
		run: number,
		scan: JPEGScan,
	): readonly [block: Int16Array, bits: JPEGBits, run: number] {
		if (scan.start === 0) {
			throw new ImageError('Progressive JPEG AC refinement scan starts at DC position 0.', {
				code: 'FORMAT',
				context: { offset: bits.offset },
			})
		}
		const bit = 1 << scan.low
		const entries: Array<readonly [natural: number, value: number]> = []
		let position = scan.start
		let state = bits
		let left = run > 0 ? run - 1 : 0
		for (let step = 0; step < 64; step += 1) {
			const [symbol, decoded] = run > 0 ? [0, state] : this.#decodeHuffman(bytes, state, table)
			if (symbol < 0 || ((symbol & 15) !== 0 && (symbol & 15) !== 1)) {
				throw new ImageError('Progressive JPEG block holds an invalid AC refinement code.', {
					code: 'FORMAT',
					context: { offset: state.offset },
				})
			}
			const ending = run === 0 && (symbol & 15) === 0 && symbol >> 4 < 15
			const zeros = symbol >> 4
			const [extra, counted] =
				ending && zeros > 0 ? this.#readBits(bytes, decoded, zeros) : [0, decoded]
			const [sign, signed] = (symbol & 15) === 1 ? this.#readBit(bytes, counted) : [false, counted]
			const value = (symbol & 15) === 1 ? (sign ? bit : -bit) : 0
			const skips = run > 0 || ending ? 64 : zeros
			if (ending) left = (1 << zeros) - 1 + extra
			let skipped = skips
			let inner = signed
			let reached = position
			for (let index = position; index <= scan.end; index += 1) {
				const zig = JPEG_ZIGZAG[index] ?? 63
				const coefficient = previous[zig] ?? 0
				reached = index + 1
				if (coefficient !== 0) {
					const [set, after] = this.#readBit(bytes, inner)
					inner = after
					if (set && (coefficient & bit) === 0) {
						entries.push([zig, coefficient > 0 ? coefficient + bit : coefficient - bit])
					}
				} else if (skipped === 0) {
					entries.push([zig, value])
					break
				} else {
					skipped -= 1
				}
			}
			position = reached
			state = inner
			if (position > scan.end) break
		}
		if (entries.length === 0) return [previous, state, left]
		const updates = new Map(entries)
		const block = Int16Array.from(previous, (entry, index) => updates.get(index) ?? entry)
		return [block, state, left]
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

	#locateBlock(
		frame: JPEGFrame,
		scan: JPEGScan,
		unit: ReadonlyArray<
			readonly [component: number, position: number, column: number, row: number]
		>,
		index: number,
	): readonly [component: number, position: number, block: number, last: boolean] {
		if (scan.components.length === 1) {
			const component = scan.components[0] ?? 0
			const across = ((frame.components[component]?.width ?? 0) + 7) >> 3
			const grid = (frame.components[component]?.stride ?? 0) >> 3
			return [component, 0, (index % across) + Math.floor(index / across) * grid, true]
		}
		const [component, position, column, row] = unit[index % unit.length] ?? [0, 0, 0, 0]
		const described = frame.components[component]
		const cell = Math.floor(index / unit.length)
		const x = (cell % frame.columns) * (described?.horizontal ?? 1) + column
		const y = Math.floor(cell / frame.columns) * (described?.vertical ?? 1) + row
		const block = x + y * ((described?.stride ?? 0) >> 3)
		return [component, position, block, index % unit.length === unit.length - 1]
	}

	#mergeScanPlanes(
		coefficients: readonly Int16Array[],
		scan: JPEGScan,
		decodedBlocks: ReadonlyArray<readonly [component: number, block: number, samples: Int16Array]>,
	): readonly Int16Array[] {
		return coefficients.map((plane, component) => {
			if (!scan.components.includes(component)) return plane
			const byBlock = new Map(
				decodedBlocks.flatMap(([entryComponent, block, samples]) =>
					entryComponent === component ? [[block, samples] as const] : [],
				),
			)
			if (byBlock.size === 0) return plane
			return Int16Array.from(plane, (prior, index) => {
				const updated = byBlock.get(index >> 6)
				return updated !== undefined ? (updated[index & 63] ?? 0) : prior
			})
		})
	}

	#decodeScan(
		bytes: Uint8Array,
		offset: number,
		frame: JPEGFrame,
		scan: JPEGScan,
		tables: JPEGTables,
		coefficients: readonly Int16Array[],
	): readonly [coefficients: readonly Int16Array[], bits: JPEGBits] {
		const decodedBlocks: Array<readonly [component: number, block: number, samples: Int16Array]> =
			[]
		const unit = this.#collectUnit(frame, scan)
		const single = scan.components.length === 1
		const only = frame.components[scan.components[0] ?? 0]
		const blocks = (((only?.width ?? 0) + 7) >> 3) * (((only?.height ?? 0) + 7) >> 3)
		const total = single ? blocks : frame.columns * frame.rows * unit.length
		const interval = tables.interval === 0 ? 0x7fff_ffff : tables.interval
		const reset: JPEGBits = { offset, buffer: 0, count: 0, marker: undefined, ended: false }
		let bits = reset
		let predictions: readonly number[] = [0, 0, 0, 0]
		let run = 0
		let todo = interval
		for (let index = 0; index < total; index += 1) {
			const [component, position, block, last] = this.#locateBlock(frame, scan, unit, index)
			const plane = coefficients[component] ?? new Int16Array(64)
			const previous = plane.subarray(block * 64, block * 64 + 64)
			const dc = tables.dc[scan.dc[position] ?? 0]
			const ac = tables.ac[scan.ac[position] ?? 0]
			const prediction = predictions[component] ?? 0
			if (!frame.progressive) {
				const quantizer = tables.quantizers[frame.components[component]?.quantizer ?? 0]
				const [decoded, after, value] = this.#decodeSequentialBlock(
					bytes,
					bits,
					dc,
					ac,
					prediction,
					quantizer,
				)
				decodedBlocks.push([component, block, decoded])
				bits = after
				predictions = predictions.with(component, value)
			} else if (!single || (!bits.ended && scan.start === 0)) {
				const [decoded, after, value] = this.#decodeProgressiveDC(
					bytes,
					bits,
					previous,
					dc,
					prediction,
					scan,
				)
				decodedBlocks.push([component, block, decoded])
				bits = after
				predictions = predictions.with(component, value)
			} else if (!bits.ended) {
				const [decoded, after, left] =
					scan.high === 0
						? this.#decodeProgressiveAC(bytes, bits, previous, ac, run, scan)
						: this.#refineProgressiveAC(bytes, bits, previous, ac, run, scan)
				decodedBlocks.push([component, block, decoded])
				bits = after
				run = left
			}
			todo -= last ? 1 : 0
			const ready = last && todo <= 0 && bits.count < 24 ? this.#fillBits(bytes, bits) : bits
			if (last && todo <= 0 && !this.#matchesRestart(ready.marker)) {
				return [this.#mergeScanPlanes(coefficients, scan, decodedBlocks), ready]
			}
			if (last && todo <= 0) {
				bits = { ...reset, offset: ready.offset }
				predictions = [0, 0, 0, 0]
				run = 0
				todo = interval
			}
		}
		return [this.#mergeScanPlanes(coefficients, scan, decodedBlocks), bits]
	}

	#decodeScans(
		bytes: Uint8Array,
		frame: JPEGFrame,
		tables: JPEGTables,
		offset: number,
	): readonly [coefficients: readonly Int16Array[], tables: JPEGTables] {
		const [opening, after] = this.#readMarker(bytes, offset, undefined)
		const empty = frame.components.map(
			(component) => new Int16Array(component.stride * component.rows),
		)
		let marker = opening
		let position = after
		let current = tables
		let coefficients: readonly Int16Array[] = empty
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
				const [decoded, bits] = this.#decodeScan(bytes, scanned, frame, scan, current, coefficients)
				const [pending, resumed] =
					bits.marker === undefined
						? this.#findMarker(bytes, bits.offset)
						: [bits.marker, bits.offset]
				const [next, later] = this.#readMarker(bytes, resumed, pending)
				const [following, end] = this.#matchesRestart(next)
					? this.#readMarker(bytes, later, undefined)
					: [next, later]
				coefficients = decoded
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

	#dequantize(coefficients: Int16Array, quantizer: Uint16Array | undefined): Int16Array {
		return Int16Array.from(coefficients, (value, index) => value * (quantizer?.[index % 64] ?? 0))
	}

	#computePlane(
		component: JPEGComponent,
		coefficients: Int16Array,
		unitQuantizer: Uint16Array,
	): Uint8Array {
		const plane = new Uint8Array(component.stride * component.rows)
		const across = (component.width + 7) >> 3
		const down = (component.height + 7) >> 3
		for (let index = 0; index < across * down; index += 1) {
			const column = index % across
			const row = Math.floor(index / across)
			const at = (column + row * (component.stride >> 3)) * 64
			const samples = computeJPEGIDCT(coefficients.subarray(at, at + 64), unitQuantizer)
			for (let line = 0; line < 8; line += 1) {
				const start = (row * 8 + line) * component.stride + column * 8
				plane.set(samples.subarray(line * 8, line * 8 + 8), start)
			}
		}
		return plane
	}

	#computeChromaRows(
		row: number,
		vertical: number,
		height: number,
	): readonly [near: number, far: number] {
		const half = vertical >> 1
		const wraps = Math.floor((half + row) / vertical)
		const later = Math.min(wraps, height - 1)
		const earlier = Math.min(Math.max(wraps - 1, 0), height - 1)
		return (half + row) % vertical >= half ? [later, earlier] : [earlier, later]
	}

	#resampleChroma(
		near: Uint8Array,
		far: Uint8Array,
		width: number,
		horizontal: number,
		vertical: number,
	): Uint8Array {
		if (horizontal === 1 && vertical === 1) return near
		if (horizontal === 1 && vertical === 2) {
			return Uint8Array.from(
				{ length: width },
				(_, index) => (3 * (near[index] ?? 0) + (far[index] ?? 0) + 2) >> 2,
			)
		}
		if (horizontal === 2 && vertical === 1) {
			const last = width - 1
			return Uint8Array.from({ length: width * 2 }, (_, index) => {
				const sample = index >> 1
				if (width === 1 || index === 0) return near[0] ?? 0
				if (index === 2 * last + 1) return near[last] ?? 0
				if (index === 1) return ((near[0] ?? 0) * 3 + (near[1] ?? 0) + 2) >> 2
				if (index === 2 * last) return ((near[last - 1] ?? 0) * 3 + (near[last] ?? 0) + 2) >> 2
				const side = index % 2 === 0 ? sample - 1 : sample + 1
				return (3 * (near[sample] ?? 0) + 2 + (near[side] ?? 0)) >> 2
			})
		}
		if (horizontal === 2 && vertical === 2) {
			return Uint8Array.from({ length: width * 2 }, (_, index) => {
				const sample = index === 0 ? 0 : index === 2 * width - 1 ? width - 1 : (index + 1) >> 1
				const current = 3 * (near[sample] ?? 0) + (far[sample] ?? 0)
				if (width === 1 || index === 0 || index === 2 * width - 1) return (current + 2) >> 2
				const previous = 3 * (near[sample - 1] ?? 0) + (far[sample - 1] ?? 0)
				return index % 2 === 1
					? (3 * previous + current + 8) >> 4
					: (3 * current + previous + 8) >> 4
			})
		}
		return Uint8Array.from(
			{ length: width * horizontal },
			(_, index) => near[Math.floor(index / horizontal)] ?? 0,
		)
	}

	#convertYCbCr(luma: Uint8Array, blue: Uint8Array, red: Uint8Array, width: number): Uint8Array {
		const samples = new Uint8ClampedArray(width * 3)
		for (let index = 0; index < width; index += 1) {
			const y = ((luma[index] ?? 0) << 20) + (1 << 19)
			const cr = (red[index] ?? 0) - 128
			const cb = (blue[index] ?? 0) - 128
			samples[index * 3] = (y + cr * JPEG_YCBCR.red) >> 20
			samples[index * 3 + 1] =
				(y - cr * JPEG_YCBCR.green + ((cb * -JPEG_YCBCR.mixed) & 0xffff_0000)) >> 20
			samples[index * 3 + 2] = (y + cb * JPEG_YCBCR.blue) >> 20
		}
		return new Uint8Array(samples.buffer)
	}

	#computeProduct(left: number, right: number): number {
		const product = left * right + 128
		return (product + (product >> 8)) >> 8
	}

	#convertCMYK(
		cyan: Uint8Array,
		magenta: Uint8Array,
		yellow: Uint8Array,
		black: Uint8Array,
		width: number,
	): Uint8Array {
		const lines = [cyan, magenta, yellow]
		return Uint8Array.from({ length: width * 3 }, (_, index) =>
			this.#computeProduct(
				lines[index % 3]?.[Math.floor(index / 3)] ?? 0,
				black[Math.floor(index / 3)] ?? 0,
			),
		)
	}

	#convertYCCK(
		luma: Uint8Array,
		blue: Uint8Array,
		red: Uint8Array,
		black: Uint8Array,
		width: number,
	): Uint8Array {
		return this.#convertYCbCr(luma, blue, red, width).map((sample, index) =>
			this.#computeProduct(255 - sample, black[Math.floor(index / 3)] ?? 0),
		)
	}

	#computeRow(
		frame: JPEGFrame,
		planes: readonly Uint8Array[],
		tables: JPEGTables,
		row: number,
	): Uint8Array {
		const lines = frame.components.map((component, index) => {
			const plane = planes[index] ?? new Uint8Array(0)
			const horizontal = frame.horizontal / component.horizontal
			const vertical = frame.vertical / component.vertical
			const [near, far] = this.#computeChromaRows(row, vertical, component.height)
			const width = Math.floor((frame.width + horizontal - 1) / horizontal)
			const nearer = plane.subarray(near * component.stride, (near + 1) * component.stride)
			const farther = plane.subarray(far * component.stride, (far + 1) * component.stride)
			return this.#resampleChroma(nearer, farther, width, horizontal, vertical)
		})
		const [luma = new Uint8Array(0), blue = luma, red = luma, black = luma] = lines
		if (lines.length === 4) {
			if (tables.transform === 0 || (tables.transform === undefined && this.#fallback === 'cmyk')) {
				return this.#convertCMYK(luma, blue, red, black, frame.width)
			}
			if (tables.transform === 2) {
				return this.#convertYCCK(luma, blue, red, black, frame.width)
			}
			return this.#convertYCbCr(luma, blue, red, frame.width)
		}
		const named = frame.components.every(
			(component, index) => component.id === JPEG_TAGS.rgb[index],
		)
		const rgb = lines.length === 3 && (named || (tables.transform === 0 && !tables.jfif))
		if (lines.length >= 3 && !rgb) return this.#convertYCbCr(luma, blue, red, frame.width)
		return Uint8Array.from(
			{ length: frame.width * 3 },
			(_, index) => lines[lines.length === 3 ? index % 3 : 0]?.[Math.floor(index / 3)] ?? 0,
		)
	}
}
