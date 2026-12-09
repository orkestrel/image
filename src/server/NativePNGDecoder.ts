import type { ImageLimits, PNGChunk, PNGFile, PNGHeader, Raster } from '@src/core'
import type { NativePNGDecoderInterface, NativePNGDecoderOptions } from './types.js'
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
	ImageError,
	InflateDecoder,
	isImageError,
	matchesPNG,
	PNG_ADAM7,
	PNG_CHANNELS,
	PNG_SAMPLE_LIMIT,
	readPNGHeader,
	readPNGPixels,
	unfilterPNG,
} from '@src/core'
import {
	computeNativeCRC32,
	inflateNative,
	inflateNativeRaw,
	scanNativePNGChunks,
} from './helpers.js'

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
	#chunks: readonly PNGChunk[] | undefined
	#file: PNGFile | undefined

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
		if (this.#file !== undefined) return this.#file.header
		return readPNGHeader(this.#bytes, this.#limits)
	}

	/**
	 * Scans all PNG chunks and verifies chunk framing, native CRC-32 checksums, and `IEND` termination.
	 *
	 * @returns Verified {@link PNGChunk} list
	 */
	chunks(): readonly PNGChunk[] {
		if (this.#chunks !== undefined) return this.#chunks
		const scanned = scanNativePNGChunks(this.#bytes)
		this.#chunks = scanned
		return scanned
	}

	/**
	 * Decodes the PNG byte stream into an 8-bit RGB24 {@link Raster} using `node:zlib`.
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
		const bytes = this.#bytes
		const checksum = this.#checksum
		const strict = this.#strict
		const limits = this.#limits
		const chunks = this.#walkChunks(bytes, checksum, strict)
		const hasCgBI = chunks.some((chunk) => chunk.tag === 'CgBI')
		if (strict && hasCgBI) {
			throw new ImageError('Strict PNG decoding refuses proprietary CgBI chunks.', {
				code: 'FORMAT',
				context: { tag: 'CgBI' },
			})
		}
		const ordered = hasCgBI ? chunks.filter((chunk) => chunk.tag !== 'CgBI') : chunks
		const first = ordered[0]
		if (first === undefined || first.tag !== 'IHDR') {
			throw new ImageError(`The PNG file opens with "${first?.tag ?? ''}", not IHDR.`, {
				code: 'FORMAT',
				context: { tag: first?.tag },
			})
		}
		const header = readPNGHeader(bytes, limits)
		const indexed = header.color === 3
		const channels = PNG_CHANNELS[header.color] ?? 0
		const entriesBefore = new Float64Array(ordered.length)
		let firstData = -1
		let firstIDAT = -1
		let lastIDAT = -1
		let paletteCount = 0
		let latestPalette = 0
		for (let index = 0; index < ordered.length; index += 1) {
			entriesBefore[index] = latestPalette
			const chunk = ordered[index]
			if (chunk === undefined) continue
			if (chunk.tag === 'PLTE') {
				paletteCount += 1
				latestPalette = chunk.length / 3
			} else if (chunk.tag === 'IDAT') {
				if (firstIDAT === -1) firstIDAT = index
				if (firstData === -1 && chunk.length > 0) firstData = index
				lastIDAT = index
			}
		}
		const foundFirstData = firstData
		const foundFirstIDAT = firstIDAT
		const foundLastIDAT = lastIDAT
		const foundPaletteCount = paletteCount
		const faults = ordered.flatMap((chunk, index): readonly string[] => {
			const paletteEntries = entriesBefore[index] ?? 0
			if (chunk.tag === 'IHDR') {
				return index === 0 ? [] : [`a second IHDR chunk at byte ${chunk.offset}`]
			}
			if (chunk.tag === 'PLTE') {
				const invalidLen =
					chunk.length > 768 || chunk.length % 3 !== 0 || (strict && chunk.length === 0)
				if (invalidLen) {
					return [`a PLTE chunk of ${chunk.length} bytes, not a valid multiple of 3 up to 768`]
				}
				if (strict && foundPaletteCount > 1) return ['multiple PLTE chunks in strict mode']
				if (strict && foundFirstIDAT !== -1 && index > foundFirstIDAT) {
					return ['a PLTE chunk after IDAT']
				}
				if (strict && (header.color === 0 || header.color === 4)) {
					return [`a PLTE chunk for grayscale colour type ${header.color}`]
				}
				return []
			}
			if (chunk.tag === 'tRNS') {
				if (foundFirstData !== -1 && index > foundFirstData)
					return ['a tRNS chunk after image data']
				if (indexed) {
					return paletteEntries === 0
						? ['a tRNS chunk before PLTE']
						: chunk.length > paletteEntries
							? [`a tRNS chunk of ${chunk.length} values for ${paletteEntries} palette entries`]
							: []
				}
				return channels % 2 === 0
					? ['a tRNS chunk beside an alpha channel']
					: chunk.length !== channels * 2
						? [`a tRNS chunk of ${chunk.length} bytes for ${channels} channels`]
						: []
			}
			if (chunk.tag === 'IDAT') {
				return indexed && paletteEntries === 0
					? ['palette image data before any PLTE entry']
					: chunk.length > PNG_SAMPLE_LIMIT
						? [`an IDAT chunk of ${chunk.length} bytes past ${PNG_SAMPLE_LIMIT}`]
						: []
			}
			if (chunk.tag === 'IEND') {
				return foundFirstData === -1 ? ['no IDAT chunk holding image data'] : []
			}
			if (strict && foundFirstIDAT !== -1 && index > foundFirstIDAT && index < foundLastIDAT) {
				return [`non-consecutive IDAT chunks interrupted by "${chunk.tag}"`]
			}
			return (chunk.tag.charCodeAt(0) & 32) === 0 ? [`unknown critical chunk "${chunk.tag}"`] : []
		})
		if (faults.length > 0) {
			throw new ImageError(`The PNG file chunks are refused: ${faults.join('; ')}.`, {
				code: 'FORMAT',
				context: { faults },
			})
		}
		const palettes = paletteCount > 0 ? ordered.filter((chunk) => chunk.tag === 'PLTE') : []
		const palette =
			palettes.length === 0
				? new Uint8Array(768)
				: Uint8Array.from({ length: 768 }, (_, index) => {
						const source = palettes.findLast((chunk) => chunk.length / 3 > Math.floor(index / 3))
						return source === undefined ? 0 : (bytes[source.offset + index] ?? 0)
					})
		const parts = ordered.filter((chunk) => chunk.tag === 'IDAT')
		const streamLength = parts.reduce((sum, chunk) => sum + chunk.length, 0)
		if (limits?.bytes !== undefined && streamLength > limits.bytes) {
			throw new ImageError(
				`PNG IDAT stream (${streamLength} bytes) exceeds limits.bytes (${limits.bytes}).`,
				{ code: 'LIMIT', context: { streamLength, limit: limits.bytes } },
			)
		}
		const stream =
			parts.length === 1 && parts[0] !== undefined
				? bytes.subarray(parts[0].offset, parts[0].offset + parts[0].length)
				: this.#joinIDATParts(bytes, parts, streamLength)
		const parsed: PNGFile = { header, palette, stream, wrapped: !hasCgBI }
		this.#file = parsed
		return parsed
	}

	#walkChunks(bytes: Uint8Array, checksum: boolean, strict: boolean): readonly PNGChunk[] {
		if (strict && checksum) {
			if (this.#chunks !== undefined) return this.#chunks
			const scanned = scanNativePNGChunks(bytes)
			this.#chunks = scanned
			return scanned
		}
		if (!matchesPNG(bytes)) {
			throw new ImageError('The input does not open with the PNG file signature.', {
				code: 'FORMAT',
				context: { length: bytes.length },
			})
		}
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
		const chunks: PNGChunk[] = []
		let offset = 8
		for (let step = 0; step <= bytes.length; step += 1) {
			if (offset + 8 > bytes.length) {
				throw new ImageError(`The PNG file ends at byte ${offset}, before its IEND chunk.`, {
					code: 'FORMAT',
					context: { offset, length: bytes.length },
				})
			}
			const length = view.getUint32(offset, false)
			const tag = String.fromCharCode(
				bytes[offset + 4] ?? 0,
				bytes[offset + 5] ?? 0,
				bytes[offset + 6] ?? 0,
				bytes[offset + 7] ?? 0,
			)
			const bodyStart = offset + 8
			if (tag === 'IEND') {
				if (strict && length !== 0) {
					throw new ImageError(`PNG IEND chunk holds ${length} bytes, not 0.`, {
						code: 'FORMAT',
						context: { length },
					})
				}
				const hasCrc = offset + 12 + length <= bytes.length
				if ((strict || checksum) && !hasCrc) {
					throw new ImageError('PNG IEND chunk is missing its trailing 4-byte CRC-32.', {
						code: 'FORMAT',
						context: { offset, length: bytes.length },
					})
				}
				const crc = hasCrc ? view.getUint32(bodyStart + length, false) : 0
				if (checksum) {
					const actual = computeNativeCRC32(bytes.subarray(offset + 4, bodyStart + length))
					if (actual !== crc) {
						throw new ImageError(
							`PNG chunk "IEND" CRC-32 mismatch: expected 0x${crc.toString(16)}, computed 0x${actual.toString(16)}.`,
							{ code: 'FORMAT', context: { tag, offset, expected: crc, actual } },
						)
					}
				}
				if (strict && offset + 12 + length !== bytes.length) {
					throw new ImageError(
						`PNG stream contains ${bytes.length - (offset + 12 + length)} trailing bytes after IEND.`,
						{ code: 'FORMAT', context: { offset: offset + 12 + length, length: bytes.length } },
					)
				}
				chunks.push({ tag, offset: bodyStart, length, crc })
				break
			}
			if (length > 0x7fff_ffff || offset + 12 + length > bytes.length) {
				throw new ImageError(
					`PNG chunk "${tag}" at byte ${offset} holds ${length} bytes and runs past ${bytes.length} bytes.`,
					{ code: 'FORMAT', context: { tag, offset, length } },
				)
			}
			const crc = view.getUint32(bodyStart + length, false)
			if (checksum) {
				const actual = computeNativeCRC32(bytes.subarray(offset + 4, bodyStart + length))
				if (actual !== crc) {
					throw new ImageError(
						`PNG chunk "${tag}" CRC-32 mismatch: expected 0x${crc.toString(16)}, computed 0x${actual.toString(16)}.`,
						{ code: 'FORMAT', context: { tag, offset, expected: crc, actual } },
					)
				}
			}
			chunks.push({ tag, offset: bodyStart, length, crc })
			offset += 12 + length
		}
		if (chunks.at(-1)?.tag !== 'IEND') {
			throw new ImageError('The PNG file ends before its IEND chunk.', {
				code: 'FORMAT',
				context: { length: bytes.length },
			})
		}
		return chunks
	}

	#joinIDATParts(
		bytes: Uint8Array,
		parts: readonly PNGChunk[],
		streamLength: number,
	): Uint8Array<ArrayBuffer> {
		const stream = new Uint8Array(streamLength)
		let written = 0
		for (let index = 0; index < parts.length; index += 1) {
			const part = parts[index]
			if (part !== undefined) {
				stream.set(bytes.subarray(part.offset, part.offset + part.length), written)
				written += part.length
			}
		}
		return stream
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
		if (this.#checksum) {
			try {
				return inflateNative(file.stream, { limit: need })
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
		// Strict mode without checksum verification: validate 2-byte RFC 1950 header then route to native raw inflate.
		const method = file.stream[0] ?? 0
		const flags = file.stream[1] ?? 0
		if (
			file.stream.length <= 2 ||
			(method * 256 + flags) % 31 !== 0 ||
			(flags & 32) !== 0 ||
			(method & 15) !== 8 ||
			method >>> 4 > 7
		) {
			throw new ImageError(
				`Invalid RFC 1950 zlib header bytes (0x${method.toString(16)}, 0x${flags.toString(16)}).`,
				{ code: 'FORMAT', context: { method, flags, length: file.stream.length } },
			)
		}
		try {
			return inflateNativeRaw(file.stream.subarray(2), { limit: need })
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
