import type { InflateDecoderInterface, InflateDecoderOptions } from './types.js'
import {
	defaultOption,
	isBoolean,
	isSafeInteger,
	isUint8Array,
	optionalOption,
	optionFaultToError,
	resolveOptionFields,
} from '@orkestrel/contract'
import {
	DEFLATE_CODE_ORDER,
	DEFLATE_DISTANCE_CODES,
	DEFLATE_FIXED_DISTANCE_LENGTHS,
	DEFLATE_FIXED_LITERAL_LENGTHS,
	DEFLATE_LENGTH_CODES,
} from './constants.js'
import { ImageError } from './errors.js'
import { computeAdler32 } from './helpers.js'

/**
 * Decodes RFC 1950 zlib and RFC 1951 raw deflate byte streams in pure TypeScript.
 *
 * @remarks
 * Supports full-stream decompression with optional output byte caps and Adler-32 checksum checks,
 * as well as bounded prefix decompression for streams whose trailing bytes are ignored.
 *
 * @example
 * ```ts
 * const decoder = new InflateDecoder(compressedBytes, { limit: 1_048_576 })
 * const output = decoder.decompress()
 * ```
 */
export class InflateDecoder implements InflateDecoderInterface {
	readonly #bytes: Uint8Array
	readonly #limit: number | undefined
	readonly #checksum: boolean

	/**
	 * Creates one inflate decoder bound to a compressed byte sequence.
	 *
	 * @param bytes - Compressed zlib or raw deflate bytes
	 * @param options - Optional output limit and checksum validation settings
	 */
	constructor(bytes: Uint8Array, options?: InflateDecoderOptions) {
		if (!isUint8Array(bytes)) {
			throw new ImageError('InflateDecoder requires a Uint8Array input.', { code: 'ARGUMENT' })
		}
		const resolved = resolveOptionFields(
			options ?? {},
			{
				limit: optionalOption(
					(value: unknown): value is number => isSafeInteger(value) && value > 0,
				),
				checksum: defaultOption(isBoolean, true),
			},
			{
				door: 'InflateDecoder',
				refuse: (fault) =>
					new ImageError(optionFaultToError(fault, 'InflateDecoder').message, {
						code: 'ARGUMENT',
						context: { path: fault.path, reason: fault.reason },
					}),
			},
		)
		this.#bytes = bytes
		this.#limit = resolved.limit
		this.#checksum = resolved.checksum
	}

	/**
	 * Decompresses the full RFC 1950 zlib stream.
	 *
	 * @returns Decompressed bytes
	 */
	decompress(): Uint8Array<ArrayBuffer> {
		this.#checkZlibHeader(true)
		const body = this.#bytes.subarray(2)
		const [endBit, output] = this.#inflateStream(body, this.#limit, false)
		if (this.#checksum) {
			const trailerOffset = 2 + Math.ceil(endBit / 8)
			if (trailerOffset + 4 > this.#bytes.length) {
				throw new ImageError('The zlib stream is missing its 4-byte Adler-32 trailer.', {
					code: 'FORMAT',
					context: { trailerOffset, length: this.#bytes.length },
				})
			}
			const view = new DataView(this.#bytes.buffer, this.#bytes.byteOffset + trailerOffset, 4)
			const expected = view.getUint32(0, false)
			const actual = computeAdler32(output)
			if (actual !== expected) {
				throw new ImageError(
					`Zlib Adler-32 mismatch: expected 0x${expected.toString(16)}, computed 0x${actual.toString(16)}.`,
					{ code: 'FORMAT', context: { expected, actual } },
				)
			}
		}
		return output
	}

	/**
	 * Decompresses the full RFC 1951 raw deflate stream.
	 *
	 * @returns Decompressed bytes
	 */
	raw(): Uint8Array<ArrayBuffer> {
		const [, output] = this.#inflateStream(this.#bytes, this.#limit, false)
		return output
	}

	/**
	 * Decompresses up to `length` leading bytes from an RFC 1950 zlib stream.
	 *
	 * @param length - Maximum leading byte count to decompress
	 * @returns Leading decompressed bytes
	 */
	prefix(length: number): Uint8Array<ArrayBuffer> {
		if (!isSafeInteger(length) || length < 0) {
			throw new ImageError(
				`Prefix length must be a non-negative integer; received ${String(length)}.`,
				{
					code: 'ARGUMENT',
					context: { length },
				},
			)
		}
		if (this.#limit !== undefined && length > this.#limit) {
			throw new ImageError(`Requested prefix length ${length} exceeds limit ${this.#limit}.`, {
				code: 'LIMIT',
				context: { length, limit: this.#limit },
			})
		}
		this.#checkZlibHeader(false)
		if (length === 0) return new Uint8Array(0)
		const [, output] = this.#inflateStream(this.#bytes.subarray(2), length, true)
		return output
	}

	/**
	 * Decompresses up to `length` leading bytes from an RFC 1951 raw deflate stream.
	 *
	 * @param length - Maximum leading byte count to decompress
	 * @returns Leading decompressed bytes
	 */
	rawPrefix(length: number): Uint8Array<ArrayBuffer> {
		if (!isSafeInteger(length) || length < 0) {
			throw new ImageError(
				`Prefix length must be a non-negative integer; received ${String(length)}.`,
				{
					code: 'ARGUMENT',
					context: { length },
				},
			)
		}
		if (this.#limit !== undefined && length > this.#limit) {
			throw new ImageError(`Requested prefix length ${length} exceeds limit ${this.#limit}.`, {
				code: 'LIMIT',
				context: { length, limit: this.#limit },
			})
		}
		if (length === 0) return new Uint8Array(0)
		const [, output] = this.#inflateStream(this.#bytes, length, true)
		return output
	}

	#checkZlibHeader(checkWindow: boolean): void {
		const method = this.#bytes[0] ?? 0
		const flags = this.#bytes[1] ?? 0
		if (
			this.#bytes.length <= 2 ||
			(method * 256 + flags) % 31 !== 0 ||
			(flags & 32) !== 0 ||
			(method & 15) !== 8 ||
			(checkWindow && method >>> 4 > 7)
		) {
			throw new ImageError(
				`Invalid RFC 1950 zlib header bytes (0x${method.toString(16)}, 0x${flags.toString(16)}).`,
				{ code: 'FORMAT', context: { method, flags, length: this.#bytes.length } },
			)
		}
	}

	#peekBits(bytes: Uint8Array, position: number, count: number): number {
		const index = Math.floor(position / 8)
		const word =
			((bytes[index] ?? 0) |
				((bytes[index + 1] ?? 0) << 8) |
				((bytes[index + 2] ?? 0) << 16) |
				((bytes[index + 3] ?? 0) << 24)) >>>
			0
		return (word >>> (position % 8)) & ((1 << count) - 1)
	}

	#readBits(bytes: Uint8Array, position: number, count: number): number {
		if (position + count > bytes.length * 8) {
			throw new ImageError(
				`The deflate stream ends inside a block at bit ${position} (need ${count} bits).`,
				{ code: 'FORMAT', context: { position, count, length: bytes.length } },
			)
		}
		return this.#peekBits(bytes, position, count)
	}

	#reverseCode(code: number, bits: number): number {
		const pairs = ((code & 0xaaaa) >>> 1) | ((code & 0x5555) << 1)
		const nibbles = ((pairs & 0xcccc) >>> 2) | ((pairs & 0x3333) << 2)
		const octets = ((nibbles & 0xf0f0) >>> 4) | ((nibbles & 0x0f0f) << 4)
		return (((octets & 0xff00) >>> 8) | ((octets & 0x00ff) << 8)) >>> (16 - bits)
	}

	#buildTable(lengths: ArrayLike<number>): Int32Array {
		const sizes = Array.from(lengths)
		const counts = Array.from({ length: 16 }, (_, bits) =>
			bits === 0 ? 0 : sizes.filter((size) => size === bits).length,
		)
		const firsts = new Uint32Array(16)
		const offsets = new Uint32Array(16)
		for (let bits = 2; bits < 16; bits += 1) {
			firsts[bits] = ((firsts[bits - 1] ?? 0) + (counts[bits - 1] ?? 0)) << 1
			offsets[bits] = (offsets[bits - 1] ?? 0) + (counts[bits - 1] ?? 0)
		}
		const crowded = counts.findIndex(
			(count, bits) => count > 0 && (firsts[bits] ?? 0) + count > 1 << bits,
		)
		if (crowded !== -1) {
			throw new ImageError(
				`The deflate stream defines ${counts[crowded] ?? 0} codes of length ${crowded}, overflowing prefix space.`,
				{ code: 'FORMAT', context: { length: crowded, count: counts[crowded] ?? 0 } },
			)
		}
		const order = sizes
			.flatMap((size, symbol) => (size > 0 ? [symbol] : []))
			.toSorted((left, right) => (sizes[left] ?? 0) - (sizes[right] ?? 0))
		const ranks = new Map(order.map((symbol, rank) => [symbol, rank] as const))
		const maxBits = sizes.reduce((peak, size) => Math.max(peak, size), 1)
		const levels = Array.from(
			{ length: maxBits + 1 },
			(_, bits) =>
				new Map(
					sizes.flatMap((size, symbol) => {
						if (size !== bits || bits <= 0) return []
						const rank = ranks.get(symbol) ?? 0
						const code = (firsts[bits] ?? 0) + rank - (offsets[bits] ?? 0)
						return [[this.#reverseCode(code, bits), (symbol << 4) | bits] as const]
					}),
				),
		)
		return Int32Array.from({ length: 1 << maxBits }, (_, slot) => {
			for (let bits = 1; bits <= maxBits; bits += 1) {
				const found = levels[bits]?.get(slot & ((1 << bits) - 1))
				if (found !== undefined) return found
			}
			return 0
		})
	}

	#readSymbol(bytes: Uint8Array, position: number, table: Int32Array): number {
		const entry = table[this.#peekBits(bytes, position, 31 - Math.clz32(table.length))] ?? 0
		const bits = entry & 15
		if (bits === 0) {
			throw new ImageError(
				`The deflate stream holds an undefined Huffman code at bit ${position}.`,
				{ code: 'FORMAT', context: { position } },
			)
		}
		if (position + bits > bytes.length * 8) {
			throw new ImageError(`The deflate stream ends inside a Huffman code at bit ${position}.`, {
				code: 'FORMAT',
				context: { position, length: bytes.length },
			})
		}
		return entry
	}

	#growOutput(
		output: Uint8Array<ArrayBuffer>,
		length: number,
		need: number,
	): Uint8Array<ArrayBuffer> {
		if (length + need <= output.length) return output
		const grown = new Uint8Array(Math.max(output.length * 2, length + need))
		grown.set(output.subarray(0, length))
		return grown
	}

	#inflateStored(
		bytes: Uint8Array,
		position: number,
		history: Uint8Array<ArrayBuffer>,
		limit: number | undefined,
		stopAtLimit: boolean,
	): readonly [position: number, output: Uint8Array<ArrayBuffer>] {
		const start = Math.ceil(position / 8)
		const size = this.#readBits(bytes, start * 8, 16)
		const check = this.#readBits(bytes, start * 8 + 16, 16)
		if (check !== (size ^ 0xffff)) {
			throw new ImageError(
				`Stored deflate block length ${size} does not match complement ${check}.`,
				{ code: 'FORMAT', context: { size, check } },
			)
		}
		const end = start + 4 + size
		if (end > bytes.length) {
			throw new ImageError(
				`Stored deflate block of ${size} bytes runs past the ${bytes.length}-byte stream.`,
				{ code: 'FORMAT', context: { size, length: bytes.length } },
			)
		}
		const nextLength = history.length + size
		if (!stopAtLimit && limit !== undefined && nextLength > limit) {
			throw new ImageError(
				`Inflated output (${nextLength} bytes) exceeds the configured limit (${limit} bytes).`,
				{ code: 'LIMIT', context: { length: nextLength, limit } },
			)
		}
		const targetLength =
			stopAtLimit && limit !== undefined ? Math.min(nextLength, limit) : nextLength
		const copySize = targetLength - history.length
		const output = new Uint8Array(targetLength)
		output.set(history)
		output.set(bytes.subarray(start + 4, start + 4 + copySize), history.length)
		return [end * 8, output]
	}

	#readDynamicTables(
		bytes: Uint8Array,
		position: number,
	): readonly [position: number, literals: Int32Array, distances: Int32Array] {
		const literalCount = this.#readBits(bytes, position, 5) + 257
		const distanceCount = this.#readBits(bytes, position + 5, 5) + 1
		const codeCount = this.#readBits(bytes, position + 10, 4) + 4
		const codes = this.#buildTable(
			Array.from({ length: 19 }, (_, symbol) => {
				const rank = DEFLATE_CODE_ORDER.findIndex((entry) => entry === symbol)
				return rank < codeCount ? this.#readBits(bytes, position + 14 + rank * 3, 3) : 0
			}),
		)
		const total = literalCount + distanceCount
		const lengths = new Uint8Array(total)
		let cursor = position + 14 + codeCount * 3
		let filled = 0
		for (let step = 0; step < total; step += 1) {
			const entry = this.#readSymbol(bytes, cursor, codes)
			const symbol = entry >>> 4
			cursor += entry & 15
			if (symbol < 16) {
				lengths[filled] = symbol
				filled += 1
			} else {
				const extra = symbol === 16 ? 2 : symbol === 17 ? 3 : 7
				const repeat = (symbol === 18 ? 11 : 3) + this.#readBits(bytes, cursor, extra)
				cursor += extra
				if ((symbol === 16 && filled === 0) || filled + repeat > total) {
					throw new ImageError(
						`Dynamic deflate code-length repeat (${repeat} at ${filled}/${total}) is invalid.`,
						{ code: 'FORMAT', context: { filled, repeat, total } },
					)
				}
				const value = symbol === 16 ? (lengths[filled - 1] ?? 0) : 0
				for (let index = 0; index < repeat; index += 1) {
					lengths[filled + index] = value
				}
				filled += repeat
			}
			if (filled === total) {
				return [
					cursor,
					this.#buildTable(lengths.subarray(0, literalCount)),
					this.#buildTable(lengths.subarray(literalCount)),
				]
			}
		}
		throw new ImageError('Dynamic deflate stream ended short of its code-length tables.', {
			code: 'FORMAT',
			context: { filled, total },
		})
	}

	#inflateHuffmanBlock(
		bytes: Uint8Array,
		position: number,
		literals: Int32Array,
		distances: Int32Array,
		history: Uint8Array<ArrayBuffer>,
		limit: number | undefined,
		stopAtLimit: boolean,
	): readonly [position: number, output: Uint8Array<ArrayBuffer>] {
		let cursor = position
		let output = this.#growOutput(history, history.length, Math.max(1024, history.length))
		let end = history.length
		const steps = bytes.length * 8 - position
		for (let step = 0; step <= steps; step += 1) {
			if (stopAtLimit && limit !== undefined && end >= limit) {
				return [cursor, output.slice(0, limit)]
			}
			const entry = this.#readSymbol(bytes, cursor, literals)
			const symbol = entry >>> 4
			cursor += entry & 15
			if (symbol === 256) return [cursor, output.slice(0, end)]
			if (symbol < 256) {
				if (!stopAtLimit && limit !== undefined && end + 1 > limit) {
					throw new ImageError(`Inflated output exceeds the configured limit (${limit} bytes).`, {
						code: 'LIMIT',
						context: { length: end + 1, limit },
					})
				}
				output = this.#growOutput(output, end, 1)
				output[end] = symbol
				end += 1
			} else {
				const lengthEntry = DEFLATE_LENGTH_CODES[symbol - 257]
				if (lengthEntry === undefined) {
					throw new ImageError(`Deflate length symbol ${symbol} is past 285.`, {
						code: 'FORMAT',
						context: { symbol, position: cursor },
					})
				}
				const [base, extra] = lengthEntry
				const size = base + this.#readBits(bytes, cursor, extra)
				cursor += extra
				const code = this.#readSymbol(bytes, cursor, distances)
				cursor += code & 15
				const distanceEntry = DEFLATE_DISTANCE_CODES[code >>> 4]
				if (distanceEntry === undefined) {
					throw new ImageError(`Deflate distance symbol ${code >>> 4} is past 29.`, {
						code: 'FORMAT',
						context: { symbol: code >>> 4, position: cursor },
					})
				}
				const [start, more] = distanceEntry
				const distance = start + this.#readBits(bytes, cursor, more)
				cursor += more
				if (distance > end) {
					throw new ImageError(
						`Deflate back-reference distance ${distance} exceeds ${end} written bytes.`,
						{ code: 'FORMAT', context: { distance, written: end } },
					)
				}
				if (!stopAtLimit && limit !== undefined && end + size > limit) {
					throw new ImageError(
						`Inflated output (${end + size} bytes) exceeds the configured limit (${limit} bytes).`,
						{ code: 'LIMIT', context: { length: end + size, limit } },
					)
				}
				const copyLength =
					stopAtLimit && limit !== undefined ? Math.min(size, Math.max(0, limit - end)) : size
				output = this.#growOutput(output, end, copyLength)
				for (let index = 0; index < copyLength; index += 1) {
					output[end + index] = output[end + index - distance] ?? 0
				}
				end += copyLength
			}
		}
		throw new ImageError('Deflate block ended before its end-of-block symbol.', {
			code: 'FORMAT',
			context: { position: cursor },
		})
	}

	#inflateStream(
		bytes: Uint8Array,
		limit: number | undefined,
		stopAtLimit: boolean,
	): readonly [position: number, output: Uint8Array<ArrayBuffer>] {
		let position = 0
		let output: Uint8Array<ArrayBuffer> = new Uint8Array(0)
		for (let block = 0; block <= bytes.length * 8; block += 1) {
			const final = this.#readBits(bytes, position, 1)
			const encoding = this.#readBits(bytes, position + 1, 2)
			if (encoding === 3) {
				throw new ImageError(`Deflate stream holds reserved block type 3 at bit ${position}.`, {
					code: 'FORMAT',
					context: { position },
				})
			}
			if (encoding === 0) {
				const [after, inflated] = this.#inflateStored(
					bytes,
					position + 3,
					output,
					limit,
					stopAtLimit,
				)
				position = after
				output = inflated
			} else if (encoding === 1) {
				const [after, inflated] = this.#inflateHuffmanBlock(
					bytes,
					position + 3,
					this.#buildTable(DEFLATE_FIXED_LITERAL_LENGTHS),
					this.#buildTable(DEFLATE_FIXED_DISTANCE_LENGTHS),
					output,
					limit,
					stopAtLimit,
				)
				position = after
				output = inflated
			} else {
				const [start, literals, distances] = this.#readDynamicTables(bytes, position + 3)
				const [after, inflated] = this.#inflateHuffmanBlock(
					bytes,
					start,
					literals,
					distances,
					output,
					limit,
					stopAtLimit,
				)
				position = after
				output = inflated
			}
			if (final === 1 || (stopAtLimit && limit !== undefined && output.length >= limit)) {
				return [position, stopAtLimit && limit !== undefined ? output.slice(0, limit) : output]
			}
		}
		throw new ImageError('Deflate stream holds no final block.', {
			code: 'FORMAT',
			context: { length: bytes.length },
		})
	}
}
