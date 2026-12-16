import type { Raster } from '@src/core'
import { buildPNGChunk, DEFLATE_CODE_ORDER, DeflateEncoder, PNG_SIGNATURE } from '@src/core'

/**
 * Builds a deterministic RGB24 gradient raster for codec and transform tests.
 *
 * @param width - Image width in pixels
 * @param height - Image height in pixels
 * @returns Deterministic RGB24 raster
 */
export function buildImageFixtureRaster(width: number, height: number): Raster<ArrayBuffer> {
	const samples = new Uint8Array(width * height * 3)
	for (let y = 0; y < height; y += 1) {
		for (let x = 0; x < width; x += 1) {
			const offset = (y * width + x) * 3
			samples[offset] = (x * 37 + y * 13 + 7) & 255
			samples[offset + 1] = (x * 11 + y * 43 + 19) & 255
			samples[offset + 2] = (x * 23 + y * 29 + 53) & 255
		}
	}
	return { width, height, samples }
}

/**
 * Concatenates multiple `Uint8Array` slices into one owned `Uint8Array<ArrayBuffer>`.
 *
 * @param parts - Ordered byte slices
 * @returns Joined byte buffer
 */
export function joinImageFixtureBytes(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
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

/**
 * Builds one raw PNG chunk with an explicit 32-bit CRC value (valid or corrupted).
 *
 * @param tag - Four-character ASCII chunk identifier
 * @param body - Chunk body bytes
 * @param crc - Unsigned 32-bit CRC value to stamp
 * @returns Framed chunk bytes
 */
export function buildImageFixtureRawChunk(
	tag: string,
	body: Uint8Array,
	crc: number,
): Uint8Array<ArrayBuffer> {
	const chunk = new Uint8Array(12 + body.length)
	const view = new DataView(chunk.buffer)
	view.setUint32(0, body.length, false)
	for (let index = 0; index < 4; index += 1) {
		chunk[4 + index] = tag.charCodeAt(index)
	}
	chunk.set(body, 8)
	view.setUint32(8 + body.length, crc >>> 0, false)
	return chunk
}

/**
 * Builds a valid PNG file for any W3C colour type, bit depth, interlace mode, and optional palette.
 *
 * @param options - PNG header parameters and raw scanline bytes
 * @returns Complete valid PNG bytes
 */
export function buildImageFixturePNG(options: {
	readonly width: number
	readonly height: number
	readonly depth: number
	readonly color: number
	readonly interlaced?: boolean
	readonly scanlines: Uint8Array
	readonly palette?: Uint8Array
	readonly transparency?: Uint8Array
	readonly trailingInflated?: Uint8Array
}): Uint8Array<ArrayBuffer> {
	const ihdr = new Uint8Array(13)
	const view = new DataView(ihdr.buffer)
	view.setUint32(0, options.width, false)
	view.setUint32(4, options.height, false)
	ihdr[8] = options.depth
	ihdr[9] = options.color
	ihdr[12] = options.interlaced ? 1 : 0
	const streamInput =
		options.trailingInflated !== undefined
			? joinImageFixtureBytes([options.scanlines, options.trailingInflated])
			: options.scanlines
	const compressed = new DeflateEncoder(streamInput).compress()
	const chunks: Uint8Array[] = [
		Uint8Array.from(PNG_SIGNATURE),
		buildPNGChunk('IHDR', ihdr),
		...(options.palette !== undefined ? [buildPNGChunk('PLTE', options.palette)] : []),
		...(options.transparency !== undefined ? [buildPNGChunk('tRNS', options.transparency)] : []),
		buildPNGChunk('IDAT', compressed),
		buildPNGChunk('IEND', new Uint8Array(0)),
	]
	return joinImageFixtureBytes(chunks)
}

/**
 * Builds a non-standard `stb_image`-compatible PNG exercising Apple `CgBI`, multi-`PLTE`, non-consecutive `IDAT`, bad CRCs, and bare `IEND`.
 *
 * @param scanlines - Uncompressed filtered scanlines for a 2x1 palette image
 * @returns Non-strict `CgBI` PNG bytes
 */
export function buildImageFixtureCgBIPNG(scanlines: Uint8Array): Uint8Array<ArrayBuffer> {
	const ihdr = new Uint8Array(13)
	const view = new DataView(ihdr.buffer)
	view.setUint32(0, 2, false)
	view.setUint32(4, 1, false)
	ihdr[8] = 8
	ihdr[9] = 3
	const rawDeflate = new DeflateEncoder(scanlines).raw()
	const firstHalf = rawDeflate.subarray(0, Math.max(1, Math.floor(rawDeflate.length / 2)))
	const secondHalf = rawDeflate.subarray(firstHalf.length)
	const bareIend = Uint8Array.of(0, 0, 0, 0, 73, 69, 78, 68)
	return joinImageFixtureBytes([
		Uint8Array.from(PNG_SIGNATURE),
		buildImageFixtureRawChunk('CgBI', Uint8Array.of(0x30, 0x00, 0x20, 0x06), 0),
		buildImageFixtureRawChunk('IHDR', ihdr, 0),
		buildImageFixtureRawChunk('PLTE', Uint8Array.of(10, 20, 30, 40, 50, 60), 0),
		buildImageFixtureRawChunk('PLTE', Uint8Array.of(200, 100, 50), 0),
		buildImageFixtureRawChunk('IDAT', firstHalf, 0),
		buildImageFixtureRawChunk('tEXt', Uint8Array.of(65, 0, 66), 0),
		buildImageFixtureRawChunk('IDAT', secondHalf, 0),
		bareIend,
	])
}

/**
 * Builds a minimal valid GIF89a header with the requested logical screen dimensions.
 *
 * @param width - Logical screen width
 * @param height - Logical screen height
 * @returns GIF89a bytes
 */
export function buildImageFixtureGIF(width: number, height: number): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(14)
	bytes.set([0x47, 0x49, 0x46, 0x38, 0x39, 0x61], 0)
	const view = new DataView(bytes.buffer)
	view.setUint16(6, width, true)
	view.setUint16(8, height, true)
	bytes[13] = 0x3b
	return bytes
}

/**
 * Builds a minimal valid WebP header chunk (`VP8 `, `VP8L`, or `VP8X`) with the requested dimensions.
 *
 * @param variant - WebP chunk layout variant
 * @param width - Canvas width in pixels
 * @param height - Canvas height in pixels
 * @returns WebP header bytes
 */
export function buildImageFixtureWebP(
	variant: 'vp8' | 'vp8l' | 'vp8x',
	width: number,
	height: number,
): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(30)
	const view = new DataView(bytes.buffer)
	bytes.set([0x52, 0x49, 0x46, 0x46], 0)
	view.setUint32(4, 22, true)
	bytes.set([0x57, 0x45, 0x42, 0x50], 8)
	if (variant === 'vp8') {
		bytes.set([0x56, 0x50, 0x38, 0x20], 12)
		view.setUint32(16, 10, true)
		bytes.set([0x9d, 0x01, 0x2a], 23)
		view.setUint16(26, width & 0x3fff, true)
		view.setUint16(28, height & 0x3fff, true)
		return bytes
	}
	if (variant === 'vp8l') {
		bytes.set([0x56, 0x50, 0x38, 0x4c], 12)
		view.setUint32(16, 5, true)
		bytes[20] = 0x2f
		const packed = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14)
		view.setUint32(21, packed >>> 0, true)
		return bytes.slice(0, 25)
	}
	bytes.set([0x56, 0x50, 0x38, 0x58], 12)
	view.setUint32(16, 10, true)
	const wMinus = width - 1
	const hMinus = height - 1
	bytes[24] = wMinus & 0xff
	bytes[25] = (wMinus >>> 8) & 0xff
	bytes[26] = (wMinus >>> 16) & 0xff
	bytes[27] = hMinus & 0xff
	bytes[28] = (hMinus >>> 8) & 0xff
	bytes[29] = (hMinus >>> 16) & 0xff
	return bytes
}

/**
 * Builds a minimal valid baseline JPEG image (1, 3, or 4 components) with DC-only 8x8 blocks.
 *
 * @param options - Component layout, optional Adobe/JFIF markers, optional DRI, and optional EOI omission
 * @returns Valid JPEG byte stream
 */
export function buildImageFixtureJPEG(options?: {
	readonly width?: number
	readonly height?: number
	readonly components?: readonly [
		...Array<{ readonly id: number; readonly h: number; readonly v: number }>,
	]
	readonly jfif?: boolean
	readonly adobeTransform?: number
	readonly progressive?: boolean
	readonly omitEOI?: boolean
	readonly duplicateSOF?: boolean
	readonly precision?: number
	readonly sofMarker?: number
	readonly restartInterval?: number
	readonly headerOnly?: boolean
}): Uint8Array<ArrayBuffer> {
	const width = options?.width ?? 8
	const height = options?.height ?? 8
	const comps = options?.components ?? [{ id: 1, h: 1, v: 1 }]
	const precision = options?.precision ?? 8
	const sofMarker = options?.sofMarker ?? (options?.progressive ? 0xc2 : 0xc0)

	const dqt = new Uint8Array(69)
	dqt[0] = 0xff
	dqt[1] = 0xdb
	dqt[2] = 0x00
	dqt[3] = 67
	dqt[4] = 0x00
	dqt.fill(1, 5, 69)

	// Minimal DHT: DC table 0 has 1-bit code 0 -> symbol 0; AC table 0 has 1-bit code 0 -> EOB (0x00)
	const dhtDC = Uint8Array.of(
		0xff,
		0xc4,
		0x00,
		20,
		0x00,
		1,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0x00,
	)
	const dhtAC = Uint8Array.of(
		0xff,
		0xc4,
		0x00,
		20,
		0x10,
		1,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0x00,
	)

	const sofLen = 8 + 3 * comps.length
	const sof = new Uint8Array(2 + sofLen)
	sof[0] = 0xff
	sof[1] = sofMarker
	sof[2] = (sofLen >>> 8) & 0xff
	sof[3] = sofLen & 0xff
	sof[4] = precision
	sof[5] = (height >>> 8) & 0xff
	sof[6] = height & 0xff
	sof[7] = (width >>> 8) & 0xff
	sof[8] = width & 0xff
	sof[9] = comps.length
	for (let index = 0; index < comps.length; index += 1) {
		const comp = comps[index]
		if (comp !== undefined) {
			sof[10 + index * 3] = comp.id
			sof[10 + index * 3 + 1] = ((comp.h & 15) << 4) | (comp.v & 15)
			sof[10 + index * 3 + 2] = 0
		}
	}

	const app0 = options?.jfif
		? Uint8Array.of(0xff, 0xe0, 0x00, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0)
		: new Uint8Array(0)
	const app14 =
		options?.adobeTransform !== undefined
			? Uint8Array.of(
					0xff,
					0xee,
					0x00,
					14,
					0x41,
					0x64,
					0x6f,
					0x62,
					0x65,
					0,
					0,
					100,
					0,
					0,
					0,
					options.adobeTransform & 0xff,
				)
			: new Uint8Array(0)
	const dri =
		options?.restartInterval !== undefined
			? Uint8Array.of(
					0xff,
					0xdd,
					0x00,
					4,
					(options.restartInterval >>> 8) & 0xff,
					options.restartInterval & 0xff,
				)
			: new Uint8Array(0)

	const sosLen = 6 + 2 * comps.length
	const sos = new Uint8Array(2 + sosLen)
	sos[0] = 0xff
	sos[1] = 0xda
	sos[2] = (sosLen >>> 8) & 0xff
	sos[3] = sosLen & 0xff
	sos[4] = comps.length
	for (let index = 0; index < comps.length; index += 1) {
		const comp = comps[index]
		if (comp !== undefined) {
			sos[5 + index * 2] = comp.id
			sos[5 + index * 2 + 1] = 0x00
		}
	}
	sos[5 + comps.length * 2] = 0
	sos[6 + comps.length * 2] = options?.progressive ? 0 : 63
	sos[7 + comps.length * 2] = 0

	// Entropy bytes: all-zero bits decode DC diff=0 and AC EOB cleanly for every MCU block.
	const maxH = Math.max(1, ...comps.map((c) => c.h))
	const maxV = Math.max(1, ...comps.map((c) => c.v))
	const mcuCols = Math.ceil(width / (maxH * 8))
	const mcuRows = Math.ceil(height / (maxV * 8))
	const blocksPerMcu = comps.reduce((sum, c) => sum + c.h * c.v, 0)
	const totalMcus = mcuCols * mcuRows
	const bitsPerBlock = options?.progressive ? 1 : 2
	const entropyParts: Uint8Array[] = []
	if (options?.headerOnly) {
		entropyParts.push(Uint8Array.of(0))
	} else if (options?.restartInterval !== undefined && options.restartInterval > 0) {
		const interval = options.restartInterval
		const bytesPerSegment = Math.ceil((interval * blocksPerMcu * bitsPerBlock) / 8)
		let rst = 0
		for (let mcu = 0; mcu < totalMcus; mcu += interval) {
			entropyParts.push(new Uint8Array(Math.max(1, bytesPerSegment)))
			if (mcu + interval < totalMcus) {
				entropyParts.push(Uint8Array.of(0xff, 0xd0 + (rst & 7)))
				rst += 1
			}
		}
	} else {
		const totalBytes = Math.ceil((totalMcus * blocksPerMcu * bitsPerBlock) / 8)
		entropyParts.push(new Uint8Array(Math.max(1, totalBytes)))
	}

	const eoi = options?.omitEOI ? new Uint8Array(0) : Uint8Array.of(0xff, 0xd9)
	return joinImageFixtureBytes([
		Uint8Array.of(0xff, 0xd8),
		app0,
		app14,
		dqt,
		dhtDC,
		dhtAC,
		dri,
		sof,
		...(options?.duplicateSOF ? [sof] : []),
		sos,
		...entropyParts,
		eoi,
	])
}

/**
 * Builds a highly compressible zlib stream of `size` zero bytes for zip-bomb limit testing.
 *
 * @param size - Uncompressed zero-byte count
 * @returns Compressed RFC 1950 zlib bytes
 */
export function buildImageFixtureZipBomb(size: number): Uint8Array<ArrayBuffer> {
	return new DeflateEncoder(new Uint8Array(size)).compress()
}

/**
 * Runs a synchronous callback and returns the thrown value, or `undefined` if it did not throw.
 *
 * @param action - Synchronous callback expected to throw
 * @returns Thrown value or `undefined`
 */
export function captureImageFixtureError(action: () => unknown): unknown {
	try {
		action()
		return undefined
	} catch (error) {
		return error
	}
}

/**
 * Yields an ordered list of raster strips asynchronously for streaming PNG tests.
 *
 * @param strips - Ordered RGB24 strips
 * @returns Async iterable yielding each strip in order
 */
export async function* yieldImageFixtureStrips(strips: readonly Raster[]): AsyncIterable<Raster> {
	for (const strip of strips) {
		yield strip
	}
}

/**
 * Builds a raw RFC 1951 deflate stream holding `blockCount` consecutive stored blocks of `blockSize` bytes.
 *
 * @param blockCount - Number of stored deflate blocks
 * @param blockSize - Uncompressed byte size of each block
 * @returns Raw multi-block deflate bytes
 */
export function buildImageFixtureMultiBlockDeflate(
	blockCount: number,
	blockSize: number,
): Uint8Array<ArrayBuffer> {
	const blockBytes = 5 + blockSize
	const output = new Uint8Array(blockCount * blockBytes)
	const nlen = blockSize ^ 0xffff
	for (let block = 0; block < blockCount; block += 1) {
		const offset = block * blockBytes
		output[offset] = block === blockCount - 1 ? 1 : 0
		output[offset + 1] = blockSize & 0xff
		output[offset + 2] = (blockSize >>> 8) & 0xff
		output[offset + 3] = nlen & 0xff
		output[offset + 4] = (nlen >>> 8) & 0xff
		output.fill((block + 1) & 0xff, offset + 5, offset + 5 + blockSize)
	}
	return output
}

/**
 * Builds a valid 1x1 PNG preceded by `extraChunks` ancillary `tEXt` chunks for chunk-walk scaling checks.
 *
 * @param extraChunks - Count of ancillary `tEXt` chunks to insert before `IEND`
 * @returns Valid PNG bytes
 */
export function buildImageFixtureManyChunkPNG(extraChunks: number): Uint8Array<ArrayBuffer> {
	const base = buildImageFixturePNG({
		width: 1,
		height: 1,
		depth: 8,
		color: 2,
		scanlines: Uint8Array.of(0, 10, 20, 30),
	})
	const iendOffset = base.length - 12
	const textChunk = buildPNGChunk('tEXt', Uint8Array.of(65, 0, 66))
	const total = base.length + extraChunks * textChunk.length
	const output = new Uint8Array(total)
	output.set(base.subarray(0, iendOffset), 0)
	for (let index = 0; index < extraChunks; index += 1) {
		output.set(textChunk, iendOffset + index * textChunk.length)
	}
	output.set(base.subarray(iendOffset), iendOffset + extraChunks * textChunk.length)
	return output
}

/**
 * Builds a valid 8x8 grayscale baseline JPEG with a 16-bit quantization table (`q[0] = 300`) and DC coefficient `200`.
 *
 * @remarks
 * Because `200 * 300 = 60000` exceeds signed 16-bit range (`32767`), storing pre-dequantized values in
 * `Int16Array` wraps negative and produces `0` instead of saturating to `255`.
 *
 * @returns Valid 8x8 grayscale JPEG bytes
 */
export function buildImageFixtureOverflowJPEG(): Uint8Array<ArrayBuffer> {
	// 16-bit DQT (Pq=1, Tq=0): length = 2 + 1 + 128 = 131
	const dqt = new Uint8Array(133)
	dqt[0] = 0xff
	dqt[1] = 0xdb
	dqt[2] = 0x00
	dqt[3] = 131
	dqt[4] = 0x10
	// q[0] = 300 (0x01, 0x2c), rest = 1
	dqt[5] = 0x01
	dqt[6] = 0x2c
	for (let index = 1; index < 64; index += 1) {
		dqt[5 + index * 2] = 0x00
		dqt[5 + index * 2 + 1] = 0x01
	}
	// DC table 0: 1-bit code 0 -> symbol 8 (category 8, 8 extra bits, value 200 = 0b11001000)
	const dhtDC = Uint8Array.of(
		0xff,
		0xc4,
		0x00,
		20,
		0x00,
		1,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0x08,
	)
	// AC table 0: 1-bit code 0 -> symbol 0 (EOB)
	const dhtAC = Uint8Array.of(
		0xff,
		0xc4,
		0x00,
		20,
		0x10,
		1,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0x00,
	)
	const sof = Uint8Array.of(0xff, 0xc0, 0x00, 11, 8, 0, 8, 0, 8, 1, 1, 0x11, 0)
	const sos = Uint8Array.of(0xff, 0xda, 0x00, 8, 1, 1, 0x00, 0, 63, 0)
	// Bits: 0 (DC sym 8), 11001000 (200), 0 (AC EOB), 111111 (pad) -> 0b01100100_00111111 = 0x64, 0x3f
	const entropy = Uint8Array.of(0x64, 0x3f)
	return joinImageFixtureBytes([
		Uint8Array.of(0xff, 0xd8),
		dqt,
		dhtDC,
		dhtAC,
		sof,
		sos,
		entropy,
		Uint8Array.of(0xff, 0xd9),
	])
}

/**
 * Builds a 24x8 grayscale progressive JPEG whose second scan is a 3-bit DC refinement directly before EOI.
 *
 * @remarks
 * Prefetching hits `0xFF 0xD9` immediately on the 1-byte refinement scan so all three 1-bit refinement
 * flags remain buffered while `ended` is already set.
 *
 * @returns Valid progressive JPEG bytes
 */
export function buildImageFixtureShortProgressiveJPEG(): Uint8Array<ArrayBuffer> {
	const dqt = new Uint8Array(69)
	dqt[0] = 0xff
	dqt[1] = 0xdb
	dqt[2] = 0x00
	dqt[3] = 67
	dqt[4] = 0x00
	dqt.fill(1, 5, 69)
	const dhtDC = Uint8Array.of(
		0xff,
		0xc4,
		0x00,
		20,
		0x00,
		1,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0x00,
	)
	const sof = Uint8Array.of(0xff, 0xc2, 0x00, 11, 8, 0, 8, 0, 24, 1, 1, 0x11, 0)
	// Scan 1: DC initial (Ss=0, Se=0, Ah=0, Al=4) with DC=0 for all 3 blocks (3 zero bits).
	const sos1 = Uint8Array.of(0xff, 0xda, 0x00, 8, 1, 1, 0x00, 0, 0, 0x04)
	const data1 = Uint8Array.of(0x00)
	// Scan 2: DC refinement (Ss=0, Se=0, Ah=4, Al=3) setting bit 3 (+8) on all 3 blocks: 0b1110_0000 = 0xe0.
	const sos2 = Uint8Array.of(0xff, 0xda, 0x00, 8, 1, 1, 0x00, 0, 0, 0x43)
	const data2 = Uint8Array.of(0xe0)
	return joinImageFixtureBytes([
		Uint8Array.of(0xff, 0xd8),
		dqt,
		dhtDC,
		sof,
		sos1,
		data1,
		sos2,
		data2,
		Uint8Array.of(0xff, 0xd9),
	])
}

/**
 * Builds malformed JPEG fixtures exercising missing DQT, missing DC/AC DHT, or invalid SOS spectral bounds.
 *
 * @param defect - Which table or spectral constraint to violate
 * @returns Malformed JPEG bytes expected to fail with `FORMAT`
 */
export function buildImageFixtureBadTableJPEG(
	defect: 'dqt' | 'dc' | 'ac' | 'spectral',
): Uint8Array<ArrayBuffer> {
	const dqt = new Uint8Array(69)
	dqt[0] = 0xff
	dqt[1] = 0xdb
	dqt[2] = 0x00
	dqt[3] = 67
	dqt[4] = 0x00
	dqt.fill(1, 5, 69)
	const dhtDC = Uint8Array.of(
		0xff,
		0xc4,
		0x00,
		20,
		0x00,
		1,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0x00,
	)
	const dhtAC = Uint8Array.of(
		0xff,
		0xc4,
		0x00,
		20,
		0x10,
		1,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0,
		0x00,
	)
	const sof = Uint8Array.of(
		0xff,
		defect === 'spectral' ? 0xc2 : 0xc0,
		0x00,
		11,
		8,
		0,
		8,
		0,
		8,
		1,
		1,
		0x11,
		0,
	)
	// For 'spectral', progressive scan mixes DC and AC (Ss=0, Se=5).
	const sos = Uint8Array.of(0xff, 0xda, 0x00, 8, 1, 1, 0x00, 0, defect === 'spectral' ? 5 : 63, 0)
	return joinImageFixtureBytes([
		Uint8Array.of(0xff, 0xd8),
		...(defect === 'dqt' ? [] : [dqt]),
		...(defect === 'dc' ? [] : [dhtDC]),
		...(defect === 'ac' ? [] : [dhtAC]),
		sof,
		sos,
		Uint8Array.of(0x00),
		Uint8Array.of(0xff, 0xd9),
	])
}

/**
 * Parses the dynamic Huffman header of an RFC 1950 zlib stream to report block type, code-length bounds, and Kraft sum.
 *
 * @param compressed - Complete RFC 1950 zlib byte stream
 * @returns Block type, maximum literal/length bits, maximum code-length bits, and 15-bit Kraft sum
 */
export function inspectImageFixtureDeflateHeader(compressed: Uint8Array): {
	readonly btype: number
	readonly maxLit: number
	readonly maxCl: number
	readonly kraftLit: number
} {
	const cursor = { bit: 17 }
	let btype = 0
	for (let i = 0; i < 2; i += 1) {
		btype |= (((compressed[cursor.bit >> 3] ?? 0) >> (cursor.bit & 7)) & 1) << i
		cursor.bit += 1
	}
	let hlitRaw = 0
	for (let i = 0; i < 5; i += 1) {
		hlitRaw |= (((compressed[cursor.bit >> 3] ?? 0) >> (cursor.bit & 7)) & 1) << i
		cursor.bit += 1
	}
	let hdistRaw = 0
	for (let i = 0; i < 5; i += 1) {
		hdistRaw |= (((compressed[cursor.bit >> 3] ?? 0) >> (cursor.bit & 7)) & 1) << i
		cursor.bit += 1
	}
	let hclenRaw = 0
	for (let i = 0; i < 4; i += 1) {
		hclenRaw |= (((compressed[cursor.bit >> 3] ?? 0) >> (cursor.bit & 7)) & 1) << i
		cursor.bit += 1
	}
	const hlit = hlitRaw + 257
	const hdist = hdistRaw + 1
	const hclen = hclenRaw + 4
	const clLen = new Array<number>(19).fill(0)
	for (let idx = 0; idx < hclen; idx += 1) {
		let val = 0
		for (let i = 0; i < 3; i += 1) {
			val |= (((compressed[cursor.bit >> 3] ?? 0) >> (cursor.bit & 7)) & 1) << i
			cursor.bit += 1
		}
		clLen[DEFLATE_CODE_ORDER[idx] ?? 0] = val
	}
	const maxCl = clLen.reduce((best, len) => Math.max(best, len), 0)
	const blCount = new Array<number>(maxCl + 1).fill(0)
	for (const len of clLen) {
		if (len > 0) blCount[len] = (blCount[len] ?? 0) + 1
	}
	const nextCode = new Array<number>(maxCl + 1).fill(0)
	for (let bits = 2; bits <= maxCl; bits += 1) {
		nextCode[bits] = ((nextCode[bits - 1] ?? 0) + (blCount[bits - 1] ?? 0)) << 1
	}
	const codeMap = new Map<string, number>()
	for (let sym = 0; sym < clLen.length; sym += 1) {
		const bits = clLen[sym] ?? 0
		if (bits > 0) {
			const code = nextCode[bits] ?? 0
			nextCode[bits] = code + 1
			codeMap.set(`${bits}:${code}`, sym)
		}
	}
	const allLens: number[] = []
	const totalSyms = hlit + hdist
	for (let iter = 0; iter < totalSyms && allLens.length < totalSyms; iter += 1) {
		let code = 0
		let sym = -1
		for (let bits = 1; bits <= maxCl && sym < 0; bits += 1) {
			code = (code << 1) | (((compressed[cursor.bit >> 3] ?? 0) >> (cursor.bit & 7)) & 1)
			cursor.bit += 1
			const found = codeMap.get(`${bits}:${code}`)
			if (found !== undefined) {
				sym = found
			}
		}
		if (sym < 16) {
			allLens.push(sym)
		} else if (sym === 16) {
			let rep = 0
			for (let i = 0; i < 2; i += 1) {
				rep |= (((compressed[cursor.bit >> 3] ?? 0) >> (cursor.bit & 7)) & 1) << i
				cursor.bit += 1
			}
			const prev = allLens[allLens.length - 1] ?? 0
			for (let i = 0; i < 3 + rep; i += 1) allLens.push(prev)
		} else {
			const extraBits = sym === 17 ? 3 : 7
			const baseRep = sym === 17 ? 3 : 11
			let rep = 0
			for (let i = 0; i < extraBits; i += 1) {
				rep |= (((compressed[cursor.bit >> 3] ?? 0) >> (cursor.bit & 7)) & 1) << i
				cursor.bit += 1
			}
			for (let i = 0; i < baseRep + rep; i += 1) allLens.push(0)
		}
	}
	const litLens = allLens.slice(0, hlit)
	const maxLit = litLens.reduce((best, len) => Math.max(best, len), 0)
	const kraftLit = litLens.reduce((sum, len) => (len > 0 ? sum + 2 ** (15 - len) : sum), 0)
	return { btype, maxLit, maxCl, kraftLit }
}
