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
	static readonly #fixedLiterals: readonly [primary: Int32Array, secondary: Int32Array] =
		InflateDecoder.#buildTablesStatic(DEFLATE_FIXED_LITERAL_LENGTHS)
	static readonly #fixedDistances: readonly [primary: Int32Array, secondary: Int32Array] =
		InflateDecoder.#buildTablesStatic(DEFLATE_FIXED_DISTANCE_LENGTHS)
	static readonly #lengthBase: Uint16Array = Uint16Array.from(
		DEFLATE_LENGTH_CODES,
		([base]) => base,
	)
	static readonly #lengthExtra: Uint8Array = Uint8Array.from(
		DEFLATE_LENGTH_CODES,
		([, extra]) => extra,
	)
	static readonly #distBase: Uint16Array = Uint16Array.from(
		DEFLATE_DISTANCE_CODES,
		([base]) => base,
	)
	static readonly #distExtra: Uint8Array = Uint8Array.from(
		DEFLATE_DISTANCE_CODES,
		([, extra]) => extra,
	)
	static readonly #codeOrder: Uint8Array = Uint8Array.from(DEFLATE_CODE_ORDER)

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
		const [endByte, output] = this.#inflateStream(body, this.#limit, false)
		if (this.#checksum) {
			const trailerOffset = 2 + endByte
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

	static #reverseCodeStatic(code: number, bits: number): number {
		const pairs = ((code & 0xaaaa) >>> 1) | ((code & 0x5555) << 1)
		const nibbles = ((pairs & 0xcccc) >>> 2) | ((pairs & 0x3333) << 2)
		const octets = ((nibbles & 0xf0f0) >>> 4) | ((nibbles & 0x0f0f) << 4)
		return (((octets & 0xff00) >>> 8) | ((octets & 0x00ff) << 8)) >>> (16 - bits)
	}

	static #buildTablesStatic(
		lengths: ArrayLike<number>,
	): readonly [primary: Int32Array, secondary: Int32Array] {
		const counts = new Uint16Array(16)
		const lenCount = lengths.length
		for (let symbol = 0; symbol < lenCount; symbol += 1) {
			const bits = lengths[symbol] ?? 0
			if (bits > 0 && bits < 16) {
				counts[bits] = (counts[bits] ?? 0) + 1
			}
		}
		const firsts = new Uint32Array(16)
		const nextCode = new Uint32Array(16)
		for (let bits = 1; bits < 16; bits += 1) {
			const count = counts[bits] ?? 0
			const start = bits === 1 ? 0 : ((firsts[bits - 1] ?? 0) + (counts[bits - 1] ?? 0)) << 1
			if (count > 0 && start + count > 1 << bits) {
				throw new ImageError(
					`The deflate stream defines ${count} codes of length ${bits}, overflowing prefix space.`,
					{ code: 'FORMAT', context: { length: bits, count } },
				)
			}
			firsts[bits] = start
			nextCode[bits] = start
		}
		const primary = new Int32Array(512)
		const subMax = new Uint8Array(512)
		const codes = new Uint16Array(lenCount)
		let hasLong = false
		for (let symbol = 0; symbol < lenCount; symbol += 1) {
			const bits = lengths[symbol] ?? 0
			if (bits === 0) continue
			const code = nextCode[bits] ?? 0
			nextCode[bits] = code + 1
			const rev = InflateDecoder.#reverseCodeStatic(code, bits)
			codes[symbol] = rev
			if (bits <= 9) {
				const entry = (symbol << 4) | bits
				const step = 1 << bits
				for (let slot = rev; slot < 512; slot += step) {
					primary[slot] = entry
				}
			} else {
				hasLong = true
				const prefix = rev & 511
				if (bits > (subMax[prefix] ?? 0)) {
					subMax[prefix] = bits
				}
			}
		}
		if (!hasLong) return [primary, new Int32Array(0)]
		let subTotal = 0
		for (let prefix = 0; prefix < 512; prefix += 1) {
			const maxLen = subMax[prefix] ?? 0
			if (maxLen > 9) {
				const subBits = maxLen - 9
				primary[prefix] = ~((subTotal << 4) | subBits)
				subTotal += 1 << subBits
			}
		}
		const secondary = new Int32Array(subTotal)
		for (let symbol = 0; symbol < lenCount; symbol += 1) {
			const bits = lengths[symbol] ?? 0
			if (bits <= 9) continue
			const rev = codes[symbol] ?? 0
			const subDesc = ~(primary[rev & 511] ?? 0)
			const subOffset = subDesc >>> 4
			const subLimit = 1 << (subDesc & 15)
			const subLen = bits - 9
			const subEntry = (symbol << 4) | subLen
			const step = 1 << subLen
			for (let slot = rev >>> 9; slot < subLimit; slot += step) {
				secondary[subOffset + slot] = subEntry
			}
		}
		return [primary, secondary]
	}

	#growOutput(
		output: Uint8Array<ArrayBuffer>,
		written: number,
		need: number,
		limit: number | undefined,
	): Uint8Array<ArrayBuffer> {
		if (written + need <= output.length) return output
		const doubled = output.length === 0 ? Math.max(1024, need) : output.length * 2
		const wanted = Math.max(doubled, written + need)
		const nextSize = limit !== undefined ? Math.min(limit, wanted) : wanted
		const grown = new Uint8Array(nextSize)
		if (written > 0) {
			grown.set(output.subarray(0, written))
		}
		return grown
	}

	#refillBits(
		bytes: Uint8Array,
		initBytePos: number,
		initBitBuf: number,
		initBitCount: number,
		need: number,
	): readonly [bytePos: number, bitBuf: number, bitCount: number] {
		const byteLen = bytes.length
		let bytePos = initBytePos
		let bitBuf = initBitBuf >>> 0
		let bitCount = initBitCount
		for (let i = 0; i < 4; i += 1) {
			if (bitCount >= need || bytePos >= byteLen) break
			bitBuf = (bitBuf | ((bytes[bytePos] ?? 0) << bitCount)) >>> 0
			bytePos += 1
			bitCount += 8
		}
		return [bytePos, bitBuf, bitCount]
	}

	#readCodeLengths(
		bytes: Uint8Array,
		initBytePos: number,
		initBitBuf: number,
		initBitCount: number,
		codeCount: number,
	): readonly [codeLengths: Uint8Array, bytePos: number, bitBuf: number, bitCount: number] {
		const byteLen = bytes.length
		const codeOrder = InflateDecoder.#codeOrder
		const codeLengths = new Uint8Array(19)
		let bytePos = initBytePos
		let bitBuf = initBitBuf >>> 0
		let bitCount = initBitCount
		for (let rank = 0; rank < codeCount; rank += 1) {
			const [nextPos, nextBuf, nextCount] = this.#refillBits(bytes, bytePos, bitBuf, bitCount, 3)
			if (nextCount < 3) {
				throw new ImageError(
					`The deflate stream ends inside dynamic code-length lengths at byte ${nextPos}.`,
					{ code: 'FORMAT', context: { bytePos: nextPos, length: byteLen } },
				)
			}
			codeLengths[codeOrder[rank] ?? 0] = nextBuf & 7
			bytePos = nextPos
			bitBuf = nextBuf >>> 3
			bitCount = nextCount - 3
		}
		return [codeLengths, bytePos, bitBuf, bitCount]
	}

	#readDynamicTables(
		bytes: Uint8Array,
		initBytePos: number,
		initBitBuf: number,
		initBitCount: number,
	): readonly [
		litPrimary: Int32Array,
		litSecondary: Int32Array,
		distPrimary: Int32Array,
		distSecondary: Int32Array,
		bytePos: number,
		bitBuf: number,
		bitCount: number,
	] {
		const byteLen = bytes.length
		const [headPos, headBuf, headCount] = this.#refillBits(
			bytes,
			initBytePos,
			initBitBuf,
			initBitCount,
			14,
		)
		if (headCount < 14) {
			throw new ImageError(`The deflate stream ends inside a dynamic header at byte ${headPos}.`, {
				code: 'FORMAT',
				context: { bytePos: headPos, length: byteLen },
			})
		}
		const literalCount = (headBuf & 31) + 257
		const distanceCount = ((headBuf >>> 5) & 31) + 1
		const codeCount = ((headBuf >>> 10) & 15) + 4
		const [codeLengths, clPos, clBuf, clCount] = this.#readCodeLengths(
			bytes,
			headPos,
			headBuf >>> 14,
			headCount - 14,
			codeCount,
		)
		const [codePrimary] = InflateDecoder.#buildTablesStatic(codeLengths)
		const total = literalCount + distanceCount
		const lengths = new Uint8Array(total)
		let filled = 0
		let bytePos = clPos
		let bitBuf = clBuf
		let bitCount = clCount
		for (let step = 0; step < total; step += 1) {
			const [refPos, refBuf, refCount] = this.#refillBits(bytes, bytePos, bitBuf, bitCount, 15)
			const entry = codePrimary[refBuf & 511] ?? 0
			const bits = entry & 15
			if (bits === 0) {
				throw new ImageError(
					`The deflate stream holds an undefined code-length Huffman code at byte ${refPos}.`,
					{ code: 'FORMAT', context: { bytePos: refPos } },
				)
			}
			if (bits > refCount) {
				throw new ImageError(
					`The deflate stream ends inside a code-length Huffman code at byte ${refPos}.`,
					{ code: 'FORMAT', context: { bytePos: refPos, length: byteLen } },
				)
			}
			const symbol = entry >>> 4
			const afterPos = refPos
			const afterBuf = refBuf >>> bits
			const afterCount = refCount - bits
			if (symbol < 16) {
				lengths[filled] = symbol
				filled += 1
				bytePos = afterPos
				bitBuf = afterBuf
				bitCount = afterCount
			} else {
				const extra = symbol === 16 ? 2 : symbol === 17 ? 3 : 7
				const [repPos, repBuf, repCount] = this.#refillBits(
					bytes,
					afterPos,
					afterBuf,
					afterCount,
					extra,
				)
				if (repCount < extra) {
					throw new ImageError(
						`The deflate stream ends inside a code-length repeat at byte ${repPos}.`,
						{ code: 'FORMAT', context: { bytePos: repPos, length: byteLen } },
					)
				}
				const repeat = (symbol === 18 ? 11 : 3) + (repBuf & ((1 << extra) - 1))
				bytePos = repPos
				bitBuf = repBuf >>> extra
				bitCount = repCount - extra
				if ((symbol === 16 && filled === 0) || filled + repeat > total) {
					throw new ImageError(
						`Dynamic deflate code-length repeat (${repeat} at ${filled}/${total}) is invalid.`,
						{ code: 'FORMAT', context: { filled, repeat, total } },
					)
				}
				const value = symbol === 16 ? (lengths[filled - 1] ?? 0) : 0
				lengths.fill(value, filled, filled + repeat)
				filled += repeat
			}
			if (filled === total) {
				const [litPrimary, litSecondary] = InflateDecoder.#buildTablesStatic(
					lengths.subarray(0, literalCount),
				)
				const [distPrimary, distSecondary] = InflateDecoder.#buildTablesStatic(
					lengths.subarray(literalCount),
				)
				return [litPrimary, litSecondary, distPrimary, distSecondary, bytePos, bitBuf, bitCount]
			}
		}
		throw new ImageError('Dynamic deflate stream ended short of its code-length tables.', {
			code: 'FORMAT',
			context: { filled, total },
		})
	}

	#inflateHuffmanBlock(
		bytes: Uint8Array,
		initBytePos: number,
		initBitBuf: number,
		initBitCount: number,
		litPrimary: Int32Array,
		litSecondary: Int32Array,
		distPrimary: Int32Array,
		distSecondary: Int32Array,
		buffer: Uint8Array<ArrayBuffer>,
		written: number,
		limit: number | undefined,
		stopAtLimit: boolean,
	): readonly [
		output: Uint8Array<ArrayBuffer>,
		written: number,
		bytePos: number,
		bitBuf: number,
		bitCount: number,
	] {
		const byteLen = bytes.length
		const lengthBase = InflateDecoder.#lengthBase
		const lengthExtra = InflateDecoder.#lengthExtra
		const distBase = InflateDecoder.#distBase
		const distExtra = InflateDecoder.#distExtra
		const maxSteps = (byteLen - initBytePos) * 8 + initBitCount + 1
		let bytePos = initBytePos
		let bitBuf = initBitBuf >>> 0
		let bitCount = initBitCount
		let output = buffer
		let end = written
		for (let step = 0; step <= maxSteps; step += 1) {
			if (stopAtLimit && limit !== undefined && end >= limit) {
				return [output, limit, bytePos, bitBuf, bitCount]
			}
			if (bitCount < 15) {
				if (bytePos < byteLen) {
					bitBuf = (bitBuf | ((bytes[bytePos] ?? 0) << bitCount)) >>> 0
					bytePos += 1
					bitCount += 8
				}
				if (bitCount < 15 && bytePos < byteLen) {
					bitBuf = (bitBuf | ((bytes[bytePos] ?? 0) << bitCount)) >>> 0
					bytePos += 1
					bitCount += 8
				}
			}
			const litEntry = litPrimary[bitBuf & 511] ?? 0
			const litSymbol =
				litEntry > 0
					? litEntry >>> 4
					: litEntry < 0
						? (litSecondary[(~litEntry >>> 4) + ((bitBuf >>> 9) & ((1 << (~litEntry & 15)) - 1))] ??
								0) >>> 4
						: -1
			const litBits =
				litEntry > 0
					? litEntry & 15
					: litEntry < 0
						? ((litSecondary[
								(~litEntry >>> 4) + ((bitBuf >>> 9) & ((1 << (~litEntry & 15)) - 1))
							] ?? 0) &
								15) +
							9
						: 0
			if (litSymbol < 0 || litBits === 0 || (litEntry < 0 && litBits === 9)) {
				throw new ImageError(
					`The deflate stream holds an undefined Huffman code at byte ${bytePos}.`,
					{ code: 'FORMAT', context: { bytePos } },
				)
			}
			if (litBits > bitCount) {
				throw new ImageError(`The deflate stream ends inside a Huffman code at byte ${bytePos}.`, {
					code: 'FORMAT',
					context: { bytePos, length: byteLen },
				})
			}
			bitBuf >>>= litBits
			bitCount -= litBits
			if (litSymbol === 256) {
				return [output, end, bytePos, bitBuf, bitCount]
			}
			if (litSymbol < 256) {
				if (!stopAtLimit && limit !== undefined && end + 1 > limit) {
					throw new ImageError(`Inflated output exceeds the configured limit (${limit} bytes).`, {
						code: 'LIMIT',
						context: { length: end + 1, limit },
					})
				}
				if (end >= output.length) {
					output = this.#growOutput(output, end, 1, limit)
				}
				output[end] = litSymbol
				end += 1
			} else {
				const lenIdx = litSymbol - 257
				if (lenIdx >= 29) {
					throw new ImageError(`Deflate length symbol ${litSymbol} is past 285.`, {
						code: 'FORMAT',
						context: { symbol: litSymbol, bytePos },
					})
				}
				const extraL = lengthExtra[lenIdx] ?? 0
				if (extraL > 0) {
					if (bitCount < extraL) {
						if (bytePos >= byteLen) {
							throw new ImageError(
								`The deflate stream ends inside length extra bits at byte ${bytePos}.`,
								{ code: 'FORMAT', context: { bytePos, length: byteLen } },
							)
						}
						bitBuf = (bitBuf | ((bytes[bytePos] ?? 0) << bitCount)) >>> 0
						bytePos += 1
						bitCount += 8
					}
					if (bitCount < extraL) {
						throw new ImageError(
							`The deflate stream ends inside length extra bits at byte ${bytePos}.`,
							{ code: 'FORMAT', context: { bytePos, length: byteLen } },
						)
					}
				}
				const size = (lengthBase[lenIdx] ?? 3) + (extraL > 0 ? bitBuf & ((1 << extraL) - 1) : 0)
				bitBuf >>>= extraL
				bitCount -= extraL

				if (bitCount < 15) {
					if (bytePos < byteLen) {
						bitBuf = (bitBuf | ((bytes[bytePos] ?? 0) << bitCount)) >>> 0
						bytePos += 1
						bitCount += 8
					}
					if (bitCount < 15 && bytePos < byteLen) {
						bitBuf = (bitBuf | ((bytes[bytePos] ?? 0) << bitCount)) >>> 0
						bytePos += 1
						bitCount += 8
					}
				}
				const distEntry = distPrimary[bitBuf & 511] ?? 0
				const distSymbol =
					distEntry > 0
						? distEntry >>> 4
						: distEntry < 0
							? (distSecondary[
									(~distEntry >>> 4) + ((bitBuf >>> 9) & ((1 << (~distEntry & 15)) - 1))
								] ?? 0) >>> 4
							: -1
				const distBits =
					distEntry > 0
						? distEntry & 15
						: distEntry < 0
							? ((distSecondary[
									(~distEntry >>> 4) + ((bitBuf >>> 9) & ((1 << (~distEntry & 15)) - 1))
								] ?? 0) &
									15) +
								9
							: 0
				if (distSymbol < 0 || distBits === 0 || (distEntry < 0 && distBits === 9)) {
					throw new ImageError(
						`The deflate stream holds an undefined distance Huffman code at byte ${bytePos}.`,
						{ code: 'FORMAT', context: { bytePos } },
					)
				}
				if (distBits > bitCount) {
					throw new ImageError(
						`The deflate stream ends inside a distance Huffman code at byte ${bytePos}.`,
						{ code: 'FORMAT', context: { bytePos, length: byteLen } },
					)
				}
				bitBuf >>>= distBits
				bitCount -= distBits
				if (distSymbol >= 30) {
					throw new ImageError(`Deflate distance symbol ${distSymbol} is past 29.`, {
						code: 'FORMAT',
						context: { symbol: distSymbol, bytePos },
					})
				}
				const extraD = distExtra[distSymbol] ?? 0
				if (extraD > 0) {
					if (bitCount < extraD) {
						if (bytePos < byteLen) {
							bitBuf = (bitBuf | ((bytes[bytePos] ?? 0) << bitCount)) >>> 0
							bytePos += 1
							bitCount += 8
						}
						if (bitCount < extraD && bytePos < byteLen) {
							bitBuf = (bitBuf | ((bytes[bytePos] ?? 0) << bitCount)) >>> 0
							bytePos += 1
							bitCount += 8
						}
					}
					if (bitCount < extraD) {
						throw new ImageError(
							`The deflate stream ends inside distance extra bits at byte ${bytePos}.`,
							{ code: 'FORMAT', context: { bytePos, length: byteLen } },
						)
					}
				}
				const distance =
					(distBase[distSymbol] ?? 1) + (extraD > 0 ? bitBuf & ((1 << extraD) - 1) : 0)
				bitBuf >>>= extraD
				bitCount -= extraD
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
				if (end + copyLength > output.length) {
					output = this.#growOutput(output, end, copyLength, limit)
				}
				if (distance >= copyLength) {
					output.copyWithin(end, end - distance, end - distance + copyLength)
				} else if (distance === 1) {
					output.fill(output[end - 1] ?? 0, end, end + copyLength)
				} else {
					for (let index = 0; index < copyLength; index += 1) {
						output[end + index] = output[end + index - distance] ?? 0
					}
				}
				end += copyLength
			}
		}
		throw new ImageError('Deflate block ended before its end-of-block symbol.', {
			code: 'FORMAT',
			context: { bytePos },
		})
	}

	#inflateStream(
		bytes: Uint8Array,
		limit: number | undefined,
		stopAtLimit: boolean,
	): readonly [endByte: number, output: Uint8Array<ArrayBuffer>] {
		const byteLen = bytes.length
		const [fixedLitPrimary, fixedLitSecondary] = InflateDecoder.#fixedLiterals
		const [fixedDistPrimary, fixedDistSecondary] = InflateDecoder.#fixedDistances
		const initialSize =
			limit !== undefined ? Math.min(limit, Math.max(16, byteLen * 2)) : Math.max(1024, byteLen * 2)
		let output: Uint8Array<ArrayBuffer> = new Uint8Array(initialSize)
		let written = 0
		let bytePos = 0
		let bitBuf = 0
		let bitCount = 0
		for (let block = 0; block <= byteLen * 8; block += 1) {
			const [refPos, refBuf, refCount] = this.#refillBits(bytes, bytePos, bitBuf, bitCount, 3)
			if (refCount < 3) {
				throw new ImageError(`The deflate stream ends inside a block header at byte ${refPos}.`, {
					code: 'FORMAT',
					context: { bytePos: refPos, length: byteLen },
				})
			}
			const final = refBuf & 1
			const encoding = (refBuf >>> 1) & 3
			const headPos = refPos
			const headBuf = refBuf >>> 3
			const headCount = refCount - 3
			if (encoding === 3) {
				throw new ImageError(`Deflate stream holds reserved block type 3 at byte ${headPos}.`, {
					code: 'FORMAT',
					context: { bytePos: headPos },
				})
			}
			if (encoding === 0) {
				const alignedByte = headPos - (headCount >> 3)
				if (alignedByte + 4 > byteLen) {
					throw new ImageError(
						`Stored deflate block header at byte ${alignedByte} runs past ${byteLen} bytes.`,
						{ code: 'FORMAT', context: { offset: alignedByte, length: byteLen } },
					)
				}
				const size = (bytes[alignedByte] ?? 0) | ((bytes[alignedByte + 1] ?? 0) << 8)
				const check = (bytes[alignedByte + 2] ?? 0) | ((bytes[alignedByte + 3] ?? 0) << 8)
				if (check !== (size ^ 0xffff)) {
					throw new ImageError(
						`Stored deflate block length ${size} does not match complement ${check}.`,
						{ code: 'FORMAT', context: { size, check } },
					)
				}
				const dataStart = alignedByte + 4
				const dataEnd = dataStart + size
				if (dataEnd > byteLen) {
					throw new ImageError(
						`Stored deflate block of ${size} bytes runs past the ${byteLen}-byte stream.`,
						{ code: 'FORMAT', context: { size, length: byteLen } },
					)
				}
				const nextLength = written + size
				if (!stopAtLimit && limit !== undefined && nextLength > limit) {
					throw new ImageError(
						`Inflated output (${nextLength} bytes) exceeds the configured limit (${limit} bytes).`,
						{ code: 'LIMIT', context: { length: nextLength, limit } },
					)
				}
				const copySize =
					stopAtLimit && limit !== undefined ? Math.min(size, Math.max(0, limit - written)) : size
				if (written + copySize > output.length) {
					output = this.#growOutput(output, written, copySize, limit)
				}
				if (copySize > 0) {
					output.set(bytes.subarray(dataStart, dataStart + copySize), written)
					written += copySize
				}
				bytePos = dataEnd
				bitBuf = 0
				bitCount = 0
			} else if (encoding === 1) {
				const [nextOutput, nextWritten, nextPos, nextBuf, nextCount] = this.#inflateHuffmanBlock(
					bytes,
					headPos,
					headBuf,
					headCount,
					fixedLitPrimary,
					fixedLitSecondary,
					fixedDistPrimary,
					fixedDistSecondary,
					output,
					written,
					limit,
					stopAtLimit,
				)
				output = nextOutput
				written = nextWritten
				bytePos = nextPos
				bitBuf = nextBuf
				bitCount = nextCount
			} else {
				const [litPrimary, litSecondary, distPrimary, distSecondary, dynPos, dynBuf, dynCount] =
					this.#readDynamicTables(bytes, headPos, headBuf, headCount)
				const [nextOutput, nextWritten, nextPos, nextBuf, nextCount] = this.#inflateHuffmanBlock(
					bytes,
					dynPos,
					dynBuf,
					dynCount,
					litPrimary,
					litSecondary,
					distPrimary,
					distSecondary,
					output,
					written,
					limit,
					stopAtLimit,
				)
				output = nextOutput
				written = nextWritten
				bytePos = nextPos
				bitBuf = nextBuf
				bitCount = nextCount
			}
			if (final === 1 || (stopAtLimit && limit !== undefined && written >= limit)) {
				const finalCount = stopAtLimit && limit !== undefined ? Math.min(written, limit) : written
				const endByte = bytePos - (bitCount >> 3)
				return [endByte, finalCount === output.length ? output : output.slice(0, finalCount)]
			}
		}
		throw new ImageError('Deflate stream holds no final block.', {
			code: 'FORMAT',
			context: { length: byteLen },
		})
	}
}
