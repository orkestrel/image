import type { DeflateEncoderInterface } from './types.js'
import { isUint8Array } from '@orkestrel/contract'
import {
	DEFLATE_BLOCK,
	DEFLATE_CHAIN_LIMIT,
	DEFLATE_CODE_ORDER,
	DEFLATE_DISTANCE_CODES,
	DEFLATE_FIXED_DISTANCE_LENGTHS,
	DEFLATE_FIXED_LITERAL_LENGTHS,
	DEFLATE_HASH_MULTIPLIER,
	DEFLATE_HASH_SHIFT,
	DEFLATE_LENGTH_CODES,
	DEFLATE_MATCH_LIMIT,
	DEFLATE_NICE_LENGTH,
	DEFLATE_TOO_FAR,
	DEFLATE_WINDOW,
} from './constants.js'
import { ImageError } from './errors.js'
import { computeAdler32 } from './helpers.js'

/**
 * Encodes uncompressed byte sequences into RFC 1950 zlib and RFC 1951 deflate streams in pure TypeScript.
 *
 * @example
 * ```ts
 * const encoder = new DeflateEncoder(rawBytes)
 * const compressed = encoder.compress()
 * ```
 */
export class DeflateEncoder implements DeflateEncoderInterface {
	readonly #bytes: Uint8Array

	/**
	 * Creates one deflate encoder bound to an uncompressed byte sequence.
	 *
	 * @param bytes - Uncompressed input bytes
	 */
	constructor(bytes: Uint8Array) {
		if (!isUint8Array(bytes)) {
			throw new ImageError('DeflateEncoder requires a Uint8Array input.', { code: 'ARGUMENT' })
		}
		this.#bytes = bytes
	}

	/**
	 * Compresses the input bytes as an RFC 1950 zlib stream with LZ77 and Huffman coding.
	 *
	 * @returns Compressed zlib bytes
	 */
	compress(): Uint8Array<ArrayBuffer> {
		const raw = this.raw()
		const output = new Uint8Array(2 + raw.length + 4)
		output[0] = 0x78
		output[1] = 0x9c
		output.set(raw, 2)
		new DataView(output.buffer).setUint32(2 + raw.length, computeAdler32(this.#bytes), false)
		return output
	}

	/**
	 * Compresses the input bytes as an RFC 1951 raw deflate stream with LZ77 and Huffman coding.
	 *
	 * @returns Compressed raw deflate bytes
	 */
	raw(): Uint8Array<ArrayBuffer> {
		const bytes = this.#bytes
		if (bytes.length === 0) return this.#encodeStored(bytes, true)
		const fixedLitCodes = this.#buildCode(DEFLATE_FIXED_LITERAL_LENGTHS)
		const fixedDistCodes = this.#buildCode(DEFLATE_FIXED_DISTANCE_LENGTHS)
		const parts: Uint8Array[] = []
		let carryBits = 0
		let carryCount = 0
		for (let chunkStart = 0; chunkStart < bytes.length; chunkStart += DEFLATE_BLOCK) {
			const chunkEnd = Math.min(chunkStart + DEFLATE_BLOCK, bytes.length)
			const chunk = bytes.subarray(chunkStart, chunkEnd)
			const chunkLen = chunk.length
			const isFinal = chunkEnd === bytes.length
			const [byHash, byPos] = this.#buildIndex(chunk)
			const tokens = new Uint32Array(chunkLen)
			const litLog = new Uint16Array(chunkLen + 1)
			const distLog = new Uint16Array(chunkLen)
			let tokenCount = 0
			let distCount = 0
			let opTotal = 1
			let next = 0
			let extraBits = 0
			for (let pos = 0; pos < chunkLen; pos += 1) {
				if (pos >= next) {
					const [bestLen, bestDist] = this.#findMatch(chunk, pos, byHash, byPos)
					if (bestLen >= 3) {
						const [lenIndex, lenExtra, lenExtraVal] = this.#encodeLength(bestLen)
						const [distIndex, distExtra, distExtraVal] = this.#encodeDistance(bestDist)
						tokens[tokenCount] =
							(0x1000_0000 |
								(lenIndex << 23) |
								(lenExtraVal << 18) |
								(distIndex << 13) |
								distExtraVal) >>>
							0
						litLog[tokenCount] = 257 + lenIndex
						distLog[distCount] = distIndex
						tokenCount += 1
						distCount += 1
						opTotal += 2 + (lenExtra > 0 ? 1 : 0) + (distExtra > 0 ? 1 : 0)
						next = pos + bestLen
						extraBits += lenExtra + distExtra
					} else {
						const literal = chunk[pos] ?? 0
						tokens[tokenCount] = literal
						litLog[tokenCount] = literal
						tokenCount += 1
						opTotal += 1
						next = pos + 1
					}
				}
			}
			litLog[tokenCount] = 256
			const litCounts = this.#countSymbols(litLog, tokenCount + 1, 286)
			const distCounts = this.#countSymbols(distLog, distCount, 30)
			const storedPadding = (8 - ((carryCount + 3) & 7)) & 7
			const storedBits = 3 + storedPadding + 32 + chunkLen * 8
			const fixedBits =
				3 +
				extraBits +
				this.#computeBits(litCounts, DEFLATE_FIXED_LITERAL_LENGTHS) +
				this.#computeBits(distCounts, DEFLATE_FIXED_DISTANCE_LENGTHS)
			const litLengths = this.#buildLengths(litCounts, 15)
			const distLengths =
				distCount > 0
					? this.#buildLengths(distCounts, 15)
					: Uint8Array.from({ length: 30 }, (_, index) => (index === 0 ? 1 : 0))
			let hlit = 257
			for (let s = 285; s >= 257; s -= 1) {
				if ((litLengths[s] ?? 0) > 0) {
					hlit = s + 1
					break
				}
			}
			let hdist = 1
			for (let d = 29; d >= 1; d -= 1) {
				if ((distLengths[d] ?? 0) > 0) {
					hdist = d + 1
					break
				}
			}
			const combinedLengths = new Uint8Array(hlit + hdist)
			combinedLengths.set(litLengths.subarray(0, hlit), 0)
			combinedLengths.set(distLengths.subarray(0, hdist), hlit)
			const rle = this.#encodeLengths(combinedLengths)
			const clLog = Uint16Array.from(rle, (entry) => entry & 0xff)
			const clCounts = this.#countSymbols(clLog, clLog.length, 19)
			const rleExtraBits = Array.from(clLog).reduce(
				(sum, sym) => sum + (sym === 16 ? 2 : sym === 17 ? 3 : sym === 18 ? 7 : 0),
				0,
			)
			const clLengths = this.#buildLengths(clCounts, 7)
			let hclen = 4
			for (let rank = DEFLATE_CODE_ORDER.length - 1; rank >= 4; rank -= 1) {
				if ((clLengths[DEFLATE_CODE_ORDER[rank] ?? 0] ?? 0) > 0) {
					hclen = rank + 1
					break
				}
			}
			const dynamicBits =
				3 +
				14 +
				hclen * 3 +
				rleExtraBits +
				extraBits +
				this.#computeBits(clCounts, clLengths) +
				this.#computeBits(litCounts, litLengths) +
				this.#computeBits(distCounts, distLengths)
			if (storedBits <= fixedBits && storedBits <= dynamicBits) {
				const stored = this.#encodeStored(chunk, isFinal)
				if (carryCount === 0) {
					parts.push(stored)
				} else {
					const [headBytes, paddedBits, paddedCount] = this.#packBits(
						[((stored[0] ?? 0) << 5) | 3],
						1,
						carryBits,
						carryCount,
					)
					parts.push(
						headBytes,
						...(paddedCount > 0 ? [Uint8Array.of(paddedBits & 0xff)] : []),
						stored.subarray(1),
					)
				}
				carryBits = 0
				carryCount = 0
			} else {
				const useDynamic = dynamicBits < fixedBits
				const activeLitCodes = useDynamic ? this.#buildCode(litLengths) : fixedLitCodes
				const activeDistCodes = useDynamic ? this.#buildCode(distLengths) : fixedDistCodes
				const clCodes = useDynamic ? this.#buildCode(clLengths) : new Uint32Array(0)
				const headerOps = useDynamic
					? [
							(((isFinal ? 1 : 0) | 4) << 5) | 3,
							((hlit - 257) << 5) | 5,
							((hdist - 1) << 5) | 5,
							((hclen - 4) << 5) | 4,
							...Array.from(
								{ length: hclen },
								(_, rank) => ((clLengths[DEFLATE_CODE_ORDER[rank] ?? 0] ?? 0) << 5) | 3,
							),
							...Array.from(rle).flatMap((packed) => {
								const sym = packed & 0xff
								const codeEntry = clCodes[sym] ?? 0
								const codeOp = ((codeEntry & 0xffff) << 5) | (codeEntry >>> 16)
								if (sym < 16) return [codeOp]
								const rleWidth = sym === 16 ? 2 : sym === 17 ? 3 : 7
								return [codeOp, ((packed >>> 8) << 5) | rleWidth]
							}),
						]
					: [(((isFinal ? 1 : 0) | 2) << 5) | 3]
				const tokenOps = new Uint32Array(opTotal)
				let tokenOpCount = 0
				for (let tokenIndex = 0; tokenIndex < tokenCount; tokenIndex += 1) {
					const token = tokens[tokenIndex] ?? 0
					if ((token & 0x1000_0000) === 0) {
						const entry = activeLitCodes[token] ?? 0
						tokenOps[tokenOpCount] = ((entry & 0xffff) << 5) | (entry >>> 16)
						tokenOpCount += 1
					} else {
						const lenIndex = (token >>> 23) & 31
						const lenExtraVal = (token >>> 18) & 31
						const distIndex = (token >>> 13) & 31
						const distExtraVal = token & 0x1fff
						const litEntry = activeLitCodes[257 + lenIndex] ?? 0
						tokenOps[tokenOpCount] = ((litEntry & 0xffff) << 5) | (litEntry >>> 16)
						tokenOpCount += 1
						const lenExtra = DEFLATE_LENGTH_CODES[lenIndex]?.[1] ?? 0
						if (lenExtra > 0) {
							tokenOps[tokenOpCount] = (lenExtraVal << 5) | lenExtra
							tokenOpCount += 1
						}
						const distEntry = activeDistCodes[distIndex] ?? 0
						tokenOps[tokenOpCount] = ((distEntry & 0xffff) << 5) | (distEntry >>> 16)
						tokenOpCount += 1
						const distExtra = DEFLATE_DISTANCE_CODES[distIndex]?.[1] ?? 0
						if (distExtra > 0) {
							tokenOps[tokenOpCount] = (distExtraVal << 5) | distExtra
							tokenOpCount += 1
						}
					}
				}
				const eobEntry = activeLitCodes[256] ?? 0
				tokenOps[tokenOpCount] = ((eobEntry & 0xffff) << 5) | (eobEntry >>> 16)
				const [headBytes, midBits, midCount] = this.#packBits(
					headerOps,
					headerOps.length,
					carryBits,
					carryCount,
				)
				const [bodyBytes, nextCarryBits, nextCarryCount] = this.#packBits(
					tokenOps,
					tokenOpCount + 1,
					midBits,
					midCount,
				)
				parts.push(headBytes, bodyBytes)
				carryBits = nextCarryBits
				carryCount = nextCarryCount
			}
		}
		return this.#joinParts(carryCount > 0 ? [...parts, Uint8Array.of(carryBits & 0xff)] : parts)
	}

	/**
	 * Emits the input bytes as RFC 1951 uncompressed stored deflate blocks.
	 *
	 * @param final - If `true`, marks the final stored block with BFINAL=1; if `false`, leaves it open. Default: `true`
	 * @returns Raw stored deflate block bytes
	 */
	stored(final = true): Uint8Array<ArrayBuffer> {
		return this.#encodeStored(this.#bytes, final)
	}

	#encodeStored(bytes: Uint8Array, final: boolean): Uint8Array<ArrayBuffer> {
		if (bytes.length === 0) return Uint8Array.of(final ? 1 : 0, 0, 0, 0xff, 0xff)
		const blocks = Math.ceil(bytes.length / DEFLATE_BLOCK)
		const output = new Uint8Array(bytes.length + blocks * 5)
		let offset = 0
		for (let block = 0; block < blocks; block += 1) {
			const start = block * DEFLATE_BLOCK
			const length = Math.min(DEFLATE_BLOCK, bytes.length - start)
			const isLast = final && block === blocks - 1
			output[offset] = isLast ? 1 : 0
			output[offset + 1] = length & 0xff
			output[offset + 2] = (length >>> 8) & 0xff
			output[offset + 3] = ~length & 0xff
			output[offset + 4] = (~length >>> 8) & 0xff
			output.set(bytes.subarray(start, start + length), offset + 5)
			offset += 5 + length
		}
		return output
	}

	#reverseCode(code: number, bits: number): number {
		const pairs = ((code & 0xaaaa) >>> 1) | ((code & 0x5555) << 1)
		const nibbles = ((pairs & 0xcccc) >>> 2) | ((pairs & 0x3333) << 2)
		const octets = ((nibbles & 0xf0f0) >>> 4) | ((nibbles & 0x0f0f) << 4)
		return (((octets & 0xff00) >>> 8) | ((octets & 0x00ff) << 8)) >>> (16 - bits)
	}

	#countSymbols(symbols: ArrayLike<number>, count: number, alphabet: number): Uint32Array {
		const raw = new Uint16Array(count)
		for (let index = 0; index < count; index += 1) {
			raw[index] = symbols[index] ?? 0
		}
		const sorted = raw.toSorted()
		const counts = new Uint32Array(alphabet)
		let start = 0
		for (let symbol = 0; symbol < alphabet; symbol += 1) {
			let run = 0
			for (let scan = start; scan < count && (sorted[scan] ?? 0) === symbol; scan += 1) {
				run += 1
			}
			counts[symbol] = run
			start += run
		}
		return counts
	}

	#mergeLevel(
		leaves: ReadonlyArray<readonly [weight: number, symbol: number, left: number, right: number]>,
		levels: ReadonlyArray<
			ReadonlyArray<readonly [weight: number, symbol: number, left: number, right: number]>
		>,
		remaining: number,
	): ReadonlyArray<
		ReadonlyArray<readonly [weight: number, symbol: number, left: number, right: number]>
	> {
		if (remaining <= 0) return levels
		const previous = levels.at(-1) ?? leaves
		const pairCount = Math.floor(previous.length / 2)
		const packages = Array.from({ length: pairCount }, (_, pair) => {
			const left = previous[pair * 2]
			const right = previous[pair * 2 + 1]
			return [(left?.[0] ?? 0) + (right?.[0] ?? 0), -1, pair * 2, pair * 2 + 1] as const
		})
		const merged = [...leaves, ...packages].toSorted(
			(left, right) => left[0] - right[0] || (left[1] >= 0 ? 0 : 1) - (right[1] >= 0 ? 0 : 1),
		)
		return this.#mergeLevel(leaves, [...levels, merged], remaining - 1)
	}

	#expandLevel(
		levels: ReadonlyArray<
			ReadonlyArray<readonly [weight: number, symbol: number, left: number, right: number]>
		>,
		depth: number,
		indices: readonly number[],
	): readonly number[] {
		const row = levels[depth] ?? []
		const leafSymbols = indices.flatMap((index) => {
			const symbol = row[index]?.[1] ?? -1
			return symbol >= 0 ? [symbol] : []
		})
		if (depth <= 0) return leafSymbols
		const childIndices = indices.flatMap((index) => {
			const entry = row[index]
			return entry !== undefined && entry[1] < 0 ? [entry[2], entry[3]] : []
		})
		if (childIndices.length === 0) return leafSymbols
		return [...leafSymbols, ...this.#expandLevel(levels, depth - 1, childIndices)]
	}

	#buildLengths(counts: ArrayLike<number>, limit: number): Uint8Array {
		const leafOrder = Array.from({ length: counts.length }, (_, symbol) => symbol)
			.filter((symbol) => (counts[symbol] ?? 0) > 0)
			.toSorted((left, right) => (counts[left] ?? 0) - (counts[right] ?? 0) || left - right)
		if (leafOrder.length === 0) return new Uint8Array(counts.length)
		if (leafOrder.length === 1) {
			const single = leafOrder[0] ?? 0
			return Uint8Array.from({ length: counts.length }, (_, symbol) => (symbol === single ? 1 : 0))
		}
		const leaves = leafOrder.map((symbol) => [counts[symbol] ?? 0, symbol, -1, -1] as const)
		const levels = this.#mergeLevel(leaves, [leaves], limit - 1)
		const selected = Array.from({ length: 2 * leafOrder.length - 2 }, (_, index) => index)
		const expanded = this.#expandLevel(levels, levels.length - 1, selected)
		return Uint8Array.from(this.#countSymbols(expanded, expanded.length, counts.length))
	}

	#buildCode(lengths: ArrayLike<number>): Uint32Array {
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
		const order = sizes
			.flatMap((size, symbol) => (size > 0 ? [symbol] : []))
			.toSorted((left, right) => (sizes[left] ?? 0) - (sizes[right] ?? 0))
		const ranks = new Map(order.map((symbol, rank) => [symbol, rank] as const))
		return Uint32Array.from(sizes, (bits, symbol) => {
			if (bits <= 0) return 0
			const rank = ranks.get(symbol) ?? 0
			const code = (firsts[bits] ?? 0) + rank - (offsets[bits] ?? 0)
			return ((bits << 16) | this.#reverseCode(code, bits)) >>> 0
		})
	}

	#encodeLengths(lengths: ArrayLike<number>): Uint16Array {
		const encoded = new Uint16Array(lengths.length)
		let count = 0
		let next = 0
		let previous = -1
		for (let index = 0; index < lengths.length; index += 1) {
			if (index >= next) {
				const value = lengths[index] ?? 0
				let run = 1
				for (
					let scan = index + 1;
					scan < lengths.length && (lengths[scan] ?? 0) === value;
					scan += 1
				) {
					run += 1
				}
				if (value === 0) {
					previous = 0
					if (run >= 11) {
						const take = Math.min(138, run)
						encoded[count] = 18 | ((take - 11) << 8)
						count += 1
						next = index + take
					} else if (run >= 3) {
						encoded[count] = 17 | ((run - 3) << 8)
						count += 1
						next = index + run
					} else {
						encoded[count] = 0
						count += 1
						next = index + 1
					}
				} else if (value === previous && run >= 3) {
					const take = Math.min(6, run)
					encoded[count] = 16 | ((take - 3) << 8)
					count += 1
					next = index + take
				} else {
					encoded[count] = value
					count += 1
					previous = value
					next = index + 1
				}
			}
		}
		return encoded.slice(0, count)
	}

	#encodeLength(length: number): readonly [index: number, extraBits: number, extraValue: number] {
		let index = DEFLATE_LENGTH_CODES.length - 1
		for (let entry = 1; entry < DEFLATE_LENGTH_CODES.length; entry += 1) {
			if ((DEFLATE_LENGTH_CODES[entry]?.[0] ?? 0) > length) {
				index = entry - 1
				break
			}
		}
		const code = DEFLATE_LENGTH_CODES[index]
		return [index, code?.[1] ?? 0, length - (code?.[0] ?? 3)]
	}

	#encodeDistance(
		distance: number,
	): readonly [index: number, extraBits: number, extraValue: number] {
		let index = DEFLATE_DISTANCE_CODES.length - 1
		for (let entry = 1; entry < DEFLATE_DISTANCE_CODES.length; entry += 1) {
			if ((DEFLATE_DISTANCE_CODES[entry]?.[0] ?? 0) > distance) {
				index = entry - 1
				break
			}
		}
		const code = DEFLATE_DISTANCE_CODES[index]
		return [index, code?.[1] ?? 0, distance - (code?.[0] ?? 1)]
	}

	#buildIndex(chunk: Uint8Array): readonly [byHash: Uint32Array, byPos: Uint32Array] {
		const count = Math.max(0, chunk.length - 2)
		const raw = new Uint32Array(count)
		for (let index = 0; index < count; index += 1) {
			const triplet =
				((chunk[index] ?? 0) << 16) | ((chunk[index + 1] ?? 0) << 8) | (chunk[index + 2] ?? 0)
			const hash = Math.imul(triplet, DEFLATE_HASH_MULTIPLIER) >>> DEFLATE_HASH_SHIFT
			raw[index] = ((hash << 16) | index) >>> 0
		}
		const byHash = raw.toSorted()
		const pairs = new Uint32Array(count)
		for (let slot = 0; slot < count; slot += 1) {
			pairs[slot] = ((((byHash[slot] ?? 0) & 0xffff) << 16) | slot) >>> 0
		}
		return [byHash, pairs.toSorted()]
	}

	#findMatch(
		chunk: Uint8Array,
		pos: number,
		byHash: Uint32Array,
		byPos: Uint32Array,
	): readonly [length: number, distance: number] {
		if (pos + 2 >= chunk.length) return [0, 0]
		const slot = (byPos[pos] ?? 0) & 0xffff
		const hash = (byHash[slot] ?? 0) >>> 16
		const limit = Math.min(DEFLATE_CHAIN_LIMIT, slot)
		const maxLen = Math.min(DEFLATE_MATCH_LIMIT, chunk.length - pos)
		const b0 = chunk[pos] ?? 0
		const b1 = chunk[pos + 1] ?? 0
		const b2 = chunk[pos + 2] ?? 0
		let bestLen = 0
		let bestDist = 0
		for (let step = 1; step <= limit; step += 1) {
			const entry = byHash[slot - step] ?? 0
			if (entry >>> 16 !== hash) break
			const candidate = entry & 0xffff
			const distance = pos - candidate
			if (distance <= 0 || distance > DEFLATE_WINDOW) break
			if (
				(bestLen < 3 || chunk[candidate + bestLen] === chunk[pos + bestLen]) &&
				chunk[candidate] === b0 &&
				chunk[candidate + 1] === b1 &&
				chunk[candidate + 2] === b2
			) {
				let matchLen = 3
				for (
					let check = 3;
					check < maxLen && chunk[candidate + check] === chunk[pos + check];
					check += 1
				) {
					matchLen = check + 1
				}
				if (matchLen > bestLen) {
					bestLen = matchLen
					bestDist = distance
					if (bestLen >= DEFLATE_NICE_LENGTH || bestLen >= maxLen) break
				}
			}
		}
		return bestLen >= 4 || (bestLen === 3 && bestDist <= DEFLATE_TOO_FAR)
			? [bestLen, bestDist]
			: [0, 0]
	}

	#computeBits(counts: ArrayLike<number>, lengths: ArrayLike<number>): number {
		const limit = Math.min(counts.length, lengths.length)
		let total = 0
		for (let index = 0; index < limit; index += 1) {
			const count = counts[index] ?? 0
			if (count > 0) total += count * (lengths[index] ?? 0)
		}
		return total
	}

	#packBits(
		entries: ArrayLike<number>,
		count: number,
		carryBits: number,
		carryCount: number,
	): readonly [bytes: Uint8Array<ArrayBuffer>, carryBits: number, carryCount: number] {
		const safeCarryCount = Math.max(0, Math.min(7, carryCount))
		const output = new Uint8Array(Math.ceil((safeCarryCount + count * 16) / 8) + 1)
		let bytePos = 0
		let bitBuf = safeCarryCount === 0 ? 0 : carryBits & ((1 << safeCarryCount) - 1)
		let bitCount = safeCarryCount
		for (let index = 0; index < count; index += 1) {
			const entry = entries[index] ?? 0
			const width = Math.min(16, entry & 31)
			const mask = width === 0 ? 0 : (1 << width) - 1
			bitBuf |= ((entry >>> 5) & mask) << bitCount
			bitCount += width
			if (bitCount >= 8) {
				output[bytePos] = bitBuf & 0xff
				bytePos += 1
				bitBuf >>>= 8
				bitCount -= 8
			}
			if (bitCount >= 8) {
				output[bytePos] = bitBuf & 0xff
				bytePos += 1
				bitBuf >>>= 8
				bitCount -= 8
			}
		}
		return [output.slice(0, bytePos), bitBuf, bitCount]
	}

	#joinParts(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
		const total = parts.reduce((sum, part) => sum + part.length, 0)
		const output = new Uint8Array(total)
		let offset = 0
		for (let index = 0; index < parts.length; index += 1) {
			const part = parts[index]
			if (part !== undefined) {
				output.set(part, offset)
				offset += part.length
			}
		}
		return output
	}
}
