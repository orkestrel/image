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
	static readonly #fixedLitCodes: Uint32Array = DeflateEncoder.#buildCodeInto(
		DEFLATE_FIXED_LITERAL_LENGTHS,
		new Uint32Array(DEFLATE_FIXED_LITERAL_LENGTHS.length),
		new Uint16Array(16),
		new Uint32Array(16),
	)
	static readonly #fixedDistCodes: Uint32Array = DeflateEncoder.#buildCodeInto(
		DEFLATE_FIXED_DISTANCE_LENGTHS,
		new Uint32Array(DEFLATE_FIXED_DISTANCE_LENGTHS.length),
		new Uint16Array(16),
		new Uint32Array(16),
	)
	static readonly #fixedLitLengths: Uint8Array = Uint8Array.from(DEFLATE_FIXED_LITERAL_LENGTHS)
	static readonly #fixedDistLengths: Uint8Array = Uint8Array.from(DEFLATE_FIXED_DISTANCE_LENGTHS)
	static readonly #codeOrder: Uint8Array = Uint8Array.from(DEFLATE_CODE_ORDER)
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
	static readonly #lengthSym: Uint8Array = DeflateEncoder.#buildLengthSym()
	static readonly #distSymLow: Uint8Array = DeflateEncoder.#buildDistSymLow()
	static readonly #distSymHigh: Uint8Array = DeflateEncoder.#buildDistSymHigh()
	static readonly #packageBits = 15
	static readonly #literalCount = 257 + DEFLATE_LENGTH_CODES.length
	static readonly #symbolCap = DEFLATE_FIXED_LITERAL_LENGTHS.length
	static readonly #levelWidth = DeflateEncoder.#symbolCap * 2
	static readonly #leafOrder = new Int16Array(DeflateEncoder.#literalCount)
	static readonly #levelWeights = new Float64Array(
		DeflateEncoder.#packageBits * DeflateEncoder.#levelWidth,
	)
	static readonly #levelSymbols = new Int16Array(
		DeflateEncoder.#packageBits * DeflateEncoder.#levelWidth,
	)
	static readonly #levelLeft = new Int16Array(
		DeflateEncoder.#packageBits * DeflateEncoder.#levelWidth,
	)
	static readonly #levelRight = new Int16Array(
		DeflateEncoder.#packageBits * DeflateEncoder.#levelWidth,
	)
	static readonly #levelLens = new Int16Array(DeflateEncoder.#packageBits)
	static readonly #pkgWeights = new Float64Array(DeflateEncoder.#symbolCap)
	static readonly #pkgLeft = new Int16Array(DeflateEncoder.#symbolCap)
	static readonly #pkgRight = new Int16Array(DeflateEncoder.#symbolCap)
	static readonly #queueA = new Int16Array(DeflateEncoder.#levelWidth)
	static readonly #queueB = new Int16Array(DeflateEncoder.#levelWidth)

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
		const totalLen = bytes.length
		if (totalLen === 0) return this.#encodeStored(bytes, true)

		const blockSize = DEFLATE_BLOCK
		const windowSize = DEFLATE_WINDOW
		const winMask = windowSize - 1
		const hashBits =
			totalLen < 4 ? 0 : totalLen <= 128 ? 8 : totalLen <= 512 ? 10 : totalLen <= 2048 ? 12 : 15
		const hashShift = 32 - hashBits
		const hashMult = DEFLATE_HASH_MULTIPLIER
		const chainLimit = DEFLATE_CHAIN_LIMIT * 2
		const niceLen = DEFLATE_NICE_LENGTH
		const matchLimit = DEFLATE_MATCH_LIMIT
		const tooFar = DEFLATE_TOO_FAR

		const lengthSym = DeflateEncoder.#lengthSym
		const lengthBase = DeflateEncoder.#lengthBase
		const lengthExtra = DeflateEncoder.#lengthExtra
		const distSymLow = DeflateEncoder.#distSymLow
		const distSymHigh = DeflateEncoder.#distSymHigh
		const distBase = DeflateEncoder.#distBase
		const distExtra = DeflateEncoder.#distExtra
		const fixedLitCodes = DeflateEncoder.#fixedLitCodes
		const fixedDistCodes = DeflateEncoder.#fixedDistCodes
		const fixedLitLengths = DeflateEncoder.#fixedLitLengths
		const fixedDistLengths = DeflateEncoder.#fixedDistLengths
		const codeOrder = DeflateEncoder.#codeOrder

		const head = hashBits === 0 ? new Int32Array(0) : new Int32Array(1 << hashBits).fill(-1)
		const prev =
			hashBits === 0 ? new Int32Array(0) : new Int32Array(Math.min(windowSize, totalLen)).fill(-1)
		const tokens = new Uint32Array(Math.min(blockSize, totalLen))
		const litCounts = new Uint32Array(286)
		const distCounts = new Uint32Array(30)
		const clCounts = new Uint32Array(19)
		const litLengths = new Uint8Array(286)
		const distLengths = new Uint8Array(30)
		const clLengths = new Uint8Array(19)
		const litCodes = new Uint32Array(286)
		const distCodes = new Uint32Array(30)
		const clCodes = new Uint32Array(19)
		const codeCounts = new Uint16Array(16)
		const codeNext = new Uint32Array(16)
		const combinedLengths = new Uint8Array(286 + 30)
		const rle = new Uint16Array(286 + 30)

		const initialCap = Math.max(256, totalLen + Math.ceil(totalLen / blockSize) * 16 + 64)
		let output: Uint8Array<ArrayBuffer> = new Uint8Array(initialCap)
		let outPos = 0
		let bitBuf = 0
		let bitCount = 0

		for (let chunkStart = 0; chunkStart < totalLen; chunkStart += blockSize) {
			const chunkEnd = Math.min(chunkStart + blockSize, totalLen)
			const chunkLen = chunkEnd - chunkStart
			const isFinal = chunkEnd === totalLen
			litCounts.fill(0)
			distCounts.fill(0)

			let tokenCount = 0
			let distCount = 0
			let extraBits = 0
			let nextPos = chunkStart

			for (let pos = chunkStart; pos < chunkEnd; pos += 1) {
				if (pos < nextPos) continue
				if (hashBits > 0 && pos + 2 < chunkEnd) {
					const b0 = bytes[pos] ?? 0
					const b1 = bytes[pos + 1] ?? 0
					const b2 = bytes[pos + 2] ?? 0
					const hash = Math.imul((b0 << 16) | (b1 << 8) | b2, hashMult) >>> hashShift
					const firstCandidate = head[hash] ?? -1
					prev[pos & winMask] = firstCandidate
					head[hash] = pos

					const maxLen = Math.min(matchLimit, chunkEnd - pos)
					let bestLen = 0
					let bestDist = 0
					let candidate = firstCandidate
					for (let step = 0; step < chainLimit && candidate >= 0; step += 1) {
						const distance = pos - candidate
						if (distance <= 0 || distance > windowSize) break
						if (
							(bestLen < 3 || bytes[candidate + bestLen] === bytes[pos + bestLen]) &&
							bytes[candidate] === b0 &&
							bytes[candidate + 1] === b1 &&
							bytes[candidate + 2] === b2
						) {
							let matchLen = 3
							for (
								let check = 3;
								check < maxLen && bytes[candidate + check] === bytes[pos + check];
								check += 1
							) {
								matchLen = check + 1
							}
							if (matchLen > bestLen) {
								bestLen = matchLen
								bestDist = distance
								if (bestLen >= niceLen || bestLen >= maxLen) break
							}
						}
						const prevCandidate = prev[candidate & winMask] ?? -1
						if (prevCandidate >= candidate) break
						candidate = prevCandidate
					}

					if (bestLen >= 4 || (bestLen === 3 && bestDist <= tooFar)) {
						const lenIndex = lengthSym[bestLen] ?? 0
						const lenExtraBits = lengthExtra[lenIndex] ?? 0
						const lenExtraVal = bestLen - (lengthBase[lenIndex] ?? 3)
						const distIndex =
							bestDist <= 512
								? (distSymLow[bestDist - 1] ?? 0)
								: (distSymHigh[(bestDist - 1) >>> 7] ?? 0)
						const distExtraBits = distExtra[distIndex] ?? 0
						const distExtraVal = bestDist - (distBase[distIndex] ?? 1)
						tokens[tokenCount] =
							(0x1000_0000 |
								(lenIndex << 23) |
								(lenExtraVal << 18) |
								(distIndex << 13) |
								distExtraVal) >>>
							0
						litCounts[257 + lenIndex] = (litCounts[257 + lenIndex] ?? 0) + 1
						distCounts[distIndex] = (distCounts[distIndex] ?? 0) + 1
						tokenCount += 1
						distCount += 1
						extraBits += lenExtraBits + distExtraBits
						const insertLimit = Math.min(pos + Math.min(bestLen, 16), chunkEnd - 2)
						for (let insert = pos + 1; insert < insertLimit; insert += 1) {
							const ih =
								Math.imul(
									((bytes[insert] ?? 0) << 16) |
										((bytes[insert + 1] ?? 0) << 8) |
										(bytes[insert + 2] ?? 0),
									hashMult,
								) >>> hashShift
							prev[insert & winMask] = head[ih] ?? -1
							head[ih] = insert
						}
						nextPos = pos + bestLen
						continue
					}
				}
				const literal = bytes[pos] ?? 0
				tokens[tokenCount] = literal
				litCounts[literal] = (litCounts[literal] ?? 0) + 1
				tokenCount += 1
				nextPos = pos + 1
			}

			litCounts[256] = 1
			const storedPadding = (8 - ((bitCount + 3) & 7)) & 7
			const storedBits = 3 + storedPadding + 32 + chunkLen * 8
			const fixedBits =
				3 +
				extraBits +
				this.#computeBits(litCounts, fixedLitLengths) +
				this.#computeBits(distCounts, fixedDistLengths)
			this.#buildLengthsInto(litCounts, 15, litLengths)
			if (distCount > 0) {
				this.#buildLengthsInto(distCounts, 15, distLengths)
			} else {
				distLengths.fill(0)
				distLengths[0] = 1
			}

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
			combinedLengths.set(litLengths.subarray(0, hlit), 0)
			combinedLengths.set(distLengths.subarray(0, hdist), hlit)
			const rleLen = this.#encodeLengthsInto(combinedLengths, hlit + hdist, rle)
			clCounts.fill(0)
			let rleExtraBits = 0
			for (let index = 0; index < rleLen; index += 1) {
				const sym = (rle[index] ?? 0) & 0xff
				clCounts[sym] = (clCounts[sym] ?? 0) + 1
				if (sym === 16) rleExtraBits += 2
				else if (sym === 17) rleExtraBits += 3
				else if (sym === 18) rleExtraBits += 7
			}
			this.#buildLengthsInto(clCounts, 7, clLengths)
			let hclen = 4
			for (let rank = 18; rank >= 4; rank -= 1) {
				if ((clLengths[codeOrder[rank] ?? 0] ?? 0) > 0) {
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

			const worstBlockBytes =
				storedBits <= fixedBits && storedBits <= dynamicBits
					? chunkLen + 8
					: Math.ceil((Math.min(fixedBits, dynamicBits) + 16) / 8) + 8
			if (outPos + worstBlockBytes > output.length) {
				const grown = new Uint8Array(Math.max(output.length * 2, outPos + worstBlockBytes))
				grown.set(output.subarray(0, outPos))
				output = grown
			}

			if (storedBits <= fixedBits && storedBits <= dynamicBits) {
				bitBuf |= (isFinal ? 1 : 0) << bitCount
				bitCount += 3
				if (bitCount >= 8) {
					output[outPos] = bitBuf & 0xff
					outPos += 1
					bitBuf >>>= 8
					bitCount -= 8
				}
				if (bitCount > 0) {
					output[outPos] = bitBuf & 0xff
					outPos += 1
					bitBuf = 0
					bitCount = 0
				}
				output[outPos] = chunkLen & 0xff
				output[outPos + 1] = (chunkLen >>> 8) & 0xff
				output[outPos + 2] = ~chunkLen & 0xff
				output[outPos + 3] = (~chunkLen >>> 8) & 0xff
				output.set(bytes.subarray(chunkStart, chunkEnd), outPos + 4)
				outPos += 4 + chunkLen
			} else {
				const useDynamic = dynamicBits < fixedBits
				const activeLitCodes = useDynamic
					? DeflateEncoder.#buildCodeInto(litLengths, litCodes, codeCounts, codeNext)
					: fixedLitCodes
				const activeDistCodes = useDynamic
					? DeflateEncoder.#buildCodeInto(distLengths, distCodes, codeCounts, codeNext)
					: fixedDistCodes
				if (useDynamic) {
					DeflateEncoder.#buildCodeInto(clLengths, clCodes, codeCounts, codeNext)
					bitBuf |= ((isFinal ? 1 : 0) | 4) << bitCount
					bitCount += 3
					bitBuf |= (hlit - 257) << bitCount
					bitCount += 5
					output[outPos] = bitBuf & 0xff
					outPos += 1
					bitBuf >>>= 8
					bitCount -= 8
					bitBuf |= (hdist - 1) << bitCount
					bitCount += 5
					bitBuf |= (hclen - 4) << bitCount
					bitCount += 4
					output[outPos] = bitBuf & 0xff
					outPos += 1
					bitBuf >>>= 8
					bitCount -= 8
					for (let rank = 0; rank < hclen; rank += 1) {
						bitBuf |= (clLengths[codeOrder[rank] ?? 0] ?? 0) << bitCount
						bitCount += 3
						if (bitCount >= 8) {
							output[outPos] = bitBuf & 0xff
							outPos += 1
							bitBuf >>>= 8
							bitCount -= 8
						}
					}
					for (let index = 0; index < rleLen; index += 1) {
						const packed = rle[index] ?? 0
						const sym = packed & 0xff
						const codeEntry = clCodes[sym] ?? 0
						bitBuf |= (codeEntry & 0xffff) << bitCount
						bitCount += codeEntry >>> 16
						if (bitCount >= 8) {
							output[outPos] = bitBuf & 0xff
							outPos += 1
							bitBuf >>>= 8
							bitCount -= 8
						}
						if (sym >= 16) {
							const width = sym === 16 ? 2 : sym === 17 ? 3 : 7
							bitBuf |= (packed >>> 8) << bitCount
							bitCount += width
							if (bitCount >= 8) {
								output[outPos] = bitBuf & 0xff
								outPos += 1
								bitBuf >>>= 8
								bitCount -= 8
							}
						}
					}
				} else {
					bitBuf |= ((isFinal ? 1 : 0) | 2) << bitCount
					bitCount += 3
					if (bitCount >= 8) {
						output[outPos] = bitBuf & 0xff
						outPos += 1
						bitBuf >>>= 8
						bitCount -= 8
					}
				}

				for (let tokenIndex = 0; tokenIndex < tokenCount; tokenIndex += 1) {
					const token = tokens[tokenIndex] ?? 0
					if ((token & 0x1000_0000) === 0) {
						const entry = activeLitCodes[token] ?? 0
						bitBuf |= (entry & 0xffff) << bitCount
						bitCount += entry >>> 16
						if (bitCount >= 16) {
							output[outPos] = bitBuf & 0xff
							output[outPos + 1] = (bitBuf >>> 8) & 0xff
							outPos += 2
							bitBuf >>>= 16
							bitCount -= 16
						}
					} else {
						const lenIndex = (token >>> 23) & 31
						const lenExtraVal = (token >>> 18) & 31
						const distIndex = (token >>> 13) & 31
						const distExtraVal = token & 0x1fff

						const litEntry = activeLitCodes[257 + lenIndex] ?? 0
						bitBuf |= (litEntry & 0xffff) << bitCount
						bitCount += litEntry >>> 16
						if (bitCount >= 16) {
							output[outPos] = bitBuf & 0xff
							output[outPos + 1] = (bitBuf >>> 8) & 0xff
							outPos += 2
							bitBuf >>>= 16
							bitCount -= 16
						}
						const lenExtraBits = lengthExtra[lenIndex] ?? 0
						if (lenExtraBits > 0) {
							bitBuf |= lenExtraVal << bitCount
							bitCount += lenExtraBits
							if (bitCount >= 16) {
								output[outPos] = bitBuf & 0xff
								output[outPos + 1] = (bitBuf >>> 8) & 0xff
								outPos += 2
								bitBuf >>>= 16
								bitCount -= 16
							}
						}
						const distEntry = activeDistCodes[distIndex] ?? 0
						bitBuf |= (distEntry & 0xffff) << bitCount
						bitCount += distEntry >>> 16
						if (bitCount >= 16) {
							output[outPos] = bitBuf & 0xff
							output[outPos + 1] = (bitBuf >>> 8) & 0xff
							outPos += 2
							bitBuf >>>= 16
							bitCount -= 16
						}
						const distExtraBits = distExtra[distIndex] ?? 0
						if (distExtraBits > 0) {
							bitBuf |= distExtraVal << bitCount
							bitCount += distExtraBits
							if (bitCount >= 16) {
								output[outPos] = bitBuf & 0xff
								output[outPos + 1] = (bitBuf >>> 8) & 0xff
								outPos += 2
								bitBuf >>>= 16
								bitCount -= 16
							}
						}
					}
				}
				const eobEntry = activeLitCodes[256] ?? 0
				bitBuf |= (eobEntry & 0xffff) << bitCount
				bitCount += eobEntry >>> 16
				if (bitCount >= 16) {
					output[outPos] = bitBuf & 0xff
					output[outPos + 1] = (bitBuf >>> 8) & 0xff
					outPos += 2
					bitBuf >>>= 16
					bitCount -= 16
				}
				if (bitCount >= 8) {
					output[outPos] = bitBuf & 0xff
					outPos += 1
					bitBuf >>>= 8
					bitCount -= 8
				}
			}
			if (isFinal && bitCount > 0) {
				if (outPos >= output.length) {
					const grown = new Uint8Array(outPos + 1)
					grown.set(output.subarray(0, outPos))
					output = grown
				}
				output[outPos] = bitBuf & 0xff
				outPos += 1
				bitBuf = 0
				bitCount = 0
			}
		}

		return outPos === output.length ? output : output.slice(0, outPos)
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

	static #reverseCodeStatic(code: number, bits: number): number {
		const pairs = ((code & 0xaaaa) >>> 1) | ((code & 0x5555) << 1)
		const nibbles = ((pairs & 0xcccc) >>> 2) | ((pairs & 0x3333) << 2)
		const octets = ((nibbles & 0xf0f0) >>> 4) | ((nibbles & 0x0f0f) << 4)
		return (((octets & 0xff00) >>> 8) | ((octets & 0x00ff) << 8)) >>> (16 - bits)
	}

	static #buildCodeInto(
		lengths: ArrayLike<number>,
		table: Uint32Array,
		counts: Uint16Array,
		nextCode: Uint32Array,
	): Uint32Array {
		const len = lengths.length
		counts.fill(0)
		for (let symbol = 0; symbol < len; symbol += 1) {
			const bits = lengths[symbol] ?? 0
			if (bits > 0 && bits < 16) counts[bits] = (counts[bits] ?? 0) + 1
		}
		nextCode[0] = 0
		nextCode[1] = 0
		for (let bits = 2; bits < 16; bits += 1) {
			nextCode[bits] = ((nextCode[bits - 1] ?? 0) + (counts[bits - 1] ?? 0)) << 1
		}
		table.fill(0)
		for (let symbol = 0; symbol < len; symbol += 1) {
			const bits = lengths[symbol] ?? 0
			if (bits > 0) {
				const code = nextCode[bits] ?? 0
				nextCode[bits] = code + 1
				table[symbol] = ((bits << 16) | DeflateEncoder.#reverseCodeStatic(code, bits)) >>> 0
			}
		}
		return table
	}

	static #buildLengthSym(): Uint8Array {
		const map = new Uint8Array(259)
		for (let idx = 0; idx < DEFLATE_LENGTH_CODES.length; idx += 1) {
			const entry = DEFLATE_LENGTH_CODES[idx]
			if (entry === undefined) continue
			const [base, extra] = entry
			const span = 1 << extra
			for (let offset = 0; offset < span && base + offset <= 258; offset += 1) {
				map[base + offset] = idx
			}
		}
		map[258] = 28
		return map
	}

	static #buildDistSymLow(): Uint8Array {
		const map = new Uint8Array(512)
		for (let dist = 1; dist <= 512; dist += 1) {
			let code = DEFLATE_DISTANCE_CODES.length - 1
			for (let idx = 1; idx < DEFLATE_DISTANCE_CODES.length; idx += 1) {
				if ((DEFLATE_DISTANCE_CODES[idx]?.[0] ?? 0) > dist) {
					code = idx - 1
					break
				}
			}
			map[dist - 1] = code
		}
		return map
	}

	static #buildDistSymHigh(): Uint8Array {
		const map = new Uint8Array(256)
		for (let bucket = 0; bucket < 256; bucket += 1) {
			const dist = (bucket << 7) + 1
			let code = DEFLATE_DISTANCE_CODES.length - 1
			for (let idx = 1; idx < DEFLATE_DISTANCE_CODES.length; idx += 1) {
				if ((DEFLATE_DISTANCE_CODES[idx]?.[0] ?? 0) > dist) {
					code = idx - 1
					break
				}
			}
			map[bucket] = code
		}
		return map
	}

	#encodeStored(bytes: Uint8Array, final: boolean): Uint8Array<ArrayBuffer> {
		if (bytes.length === 0) return Uint8Array.of(final ? 1 : 0, 0, 0, 0xff, 0xff)
		const blockSize = DEFLATE_BLOCK
		const blocks = Math.ceil(bytes.length / blockSize)
		const output = new Uint8Array(bytes.length + blocks * 5)
		let offset = 0
		for (let block = 0; block < blocks; block += 1) {
			const start = block * blockSize
			const length = Math.min(blockSize, bytes.length - start)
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

	#buildLengthsInto(counts: ArrayLike<number>, limit: number, out: Uint8Array): void {
		const len = counts.length
		out.fill(0)
		const leafOrder = DeflateEncoder.#leafOrder
		const levelWeights = DeflateEncoder.#levelWeights
		const levelSymbols = DeflateEncoder.#levelSymbols
		const levelLeft = DeflateEncoder.#levelLeft
		const levelRight = DeflateEncoder.#levelRight
		const levelLens = DeflateEncoder.#levelLens
		const pkgWeights = DeflateEncoder.#pkgWeights
		const pkgLeft = DeflateEncoder.#pkgLeft
		const pkgRight = DeflateEncoder.#pkgRight
		const queueA = DeflateEncoder.#queueA
		const queueB = DeflateEncoder.#queueB
		let leafCount = 0
		for (let symbol = 0; symbol < len; symbol += 1) {
			if ((counts[symbol] ?? 0) > 0) {
				leafOrder[leafCount] = symbol
				leafCount += 1
			}
		}
		if (leafCount === 0) return
		if (leafCount === 1) {
			out[leafOrder[0] ?? 0] = 1
			return
		}
		leafOrder
			.subarray(0, leafCount)
			.sort((left, right) => (counts[left] ?? 0) - (counts[right] ?? 0) || left - right)
		for (let i = 0; i < leafCount; i += 1) {
			const symbol = leafOrder[i] ?? 0
			levelWeights[i] = counts[symbol] ?? 0
			levelSymbols[i] = symbol
			levelLeft[i] = -1
			levelRight[i] = -1
		}
		levelLens[0] = leafCount
		const width = DeflateEncoder.#levelWidth
		for (let level = 1; level < limit; level += 1) {
			const prevBase = (level - 1) * width
			const prevLen = levelLens[level - 1] ?? 0
			const pairCount = prevLen >> 1
			for (let pair = 0; pair < pairCount; pair += 1) {
				const lIdx = pair * 2
				const rIdx = lIdx + 1
				pkgWeights[pair] =
					(levelWeights[prevBase + lIdx] ?? 0) + (levelWeights[prevBase + rIdx] ?? 0)
				pkgLeft[pair] = lIdx
				pkgRight[pair] = rIdx
			}
			const dstBase = level * width
			const mergedLen = leafCount + pairCount
			let li = 0
			let pi = 0
			for (let dst = 0; dst < mergedLen; dst += 1) {
				if (
					li < leafCount &&
					(pi >= pairCount || (levelWeights[li] ?? 0) <= (pkgWeights[pi] ?? 0))
				) {
					levelWeights[dstBase + dst] = levelWeights[li] ?? 0
					levelSymbols[dstBase + dst] = levelSymbols[li] ?? 0
					levelLeft[dstBase + dst] = -1
					levelRight[dstBase + dst] = -1
					li += 1
				} else {
					levelWeights[dstBase + dst] = pkgWeights[pi] ?? 0
					levelSymbols[dstBase + dst] = -1
					levelLeft[dstBase + dst] = pkgLeft[pi] ?? 0
					levelRight[dstBase + dst] = pkgRight[pi] ?? 0
					pi += 1
				}
			}
			levelLens[level] = mergedLen
		}
		const topDepth = limit - 1
		const initLen = 2 * leafCount - 2
		const initQueue = (topDepth & 1) === 0 ? queueA : queueB
		for (let i = 0; i < initLen; i += 1) {
			initQueue[i] = i
		}
		let queueLen = initLen
		for (let depth = topDepth; depth >= 0; depth -= 1) {
			const rowBase = depth * width
			const cur = (depth & 1) === 0 ? queueA : queueB
			const next = (depth & 1) === 0 ? queueB : queueA
			let nextLen = 0
			for (let i = 0; i < queueLen; i += 1) {
				const idx = cur[i] ?? 0
				const sym = levelSymbols[rowBase + idx] ?? -1
				if (sym >= 0) {
					out[sym] = (out[sym] ?? 0) + 1
				} else if (depth > 0) {
					next[nextLen] = levelLeft[rowBase + idx] ?? 0
					next[nextLen + 1] = levelRight[rowBase + idx] ?? 0
					nextLen += 2
				}
			}
			if (nextLen === 0) break
			queueLen = nextLen
		}
	}

	#encodeLengthsInto(lengths: Uint8Array, length: number, encoded: Uint16Array): number {
		let count = 0
		let next = 0
		let previous = -1
		for (let index = 0; index < length; index += 1) {
			if (index >= next) {
				const value = lengths[index] ?? 0
				let run = 1
				for (let scan = index + 1; scan < length && (lengths[scan] ?? 0) === value; scan += 1) {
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
		return count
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
}
