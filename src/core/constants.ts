import type {
	ImageErrorCode,
	ImageFormat,
	ImageMIME,
	PNGFilter,
	RasterHeadPolarity,
} from './types.js'

/**
 * Stamps every {@link ImageError} instance for cross-realm and multi-copy recognition.
 *
 * @example
 * ```ts
 * IMAGE_ERROR_BRAND === Symbol.for('@orkestrel/image.ImageError') // true
 * ```
 */
export const IMAGE_ERROR_BRAND: unique symbol = Symbol.for('@orkestrel/image.ImageError')

/**
 * Lists every machine-readable failure code admitted by {@link ImageError}.
 *
 * @example
 * ```ts
 * IMAGE_ERROR_CODES.includes('FORMAT') // true
 * ```
 */
export const IMAGE_ERROR_CODES: readonly ImageErrorCode[] = Object.freeze([
	'ARGUMENT',
	'FORMAT',
	'UNSUPPORTED',
	'LIMIT',
	'ABORT',
	'READ',
	'WRITE',
])

/**
 * Lists every image container format detected by magic-byte inspection.
 *
 * @example
 * ```ts
 * IMAGE_FORMATS.includes('png') // true
 * ```
 */
export const IMAGE_FORMATS: readonly ImageFormat[] = Object.freeze(['png', 'jpeg', 'gif', 'webp'])

/**
 * Maps each detected {@link ImageFormat} to its canonical {@link ImageMIME} media type.
 *
 * @example
 * ```ts
 * IMAGE_MIMES.png // 'image/png'
 * ```
 */
export const IMAGE_MIMES: Readonly<Record<ImageFormat, ImageMIME>> = Object.freeze({
	png: 'image/png',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	webp: 'image/webp',
})

/**
 * Holds the precomputed 256-entry IEEE 802.3 CRC-32 lookup table used by PNG framing.
 *
 * @example
 * ```ts
 * CRC32_TABLE.length // 256
 * ```
 */
export const CRC32_TABLE: readonly number[] = Object.freeze(
	Array.from(
		{ length: 256 },
		(_, byte) =>
			Array.from({ length: 8 }).reduce<number>(
				(crc) => ((crc & 1) !== 0 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1),
				byte,
			) >>> 0,
	),
)

/**
 * Holds the precomputed 1024-entry slicing-by-4 IEEE 802.3 CRC-32 lookup table used by PNG framing.
 *
 * @example
 * ```ts
 * CRC32_TABLES.length // 1024
 * ```
 */
export const CRC32_TABLES: readonly number[] = Object.freeze(
	Array.from({ length: 1024 }, (_, index) => {
		const slice = index >>> 8
		const entry = index & 0xff
		if (slice === 0) return CRC32_TABLE[entry] ?? 0
		const c0 = CRC32_TABLE[entry] ?? 0
		const c1 = ((c0 >>> 8) ^ (CRC32_TABLE[c0 & 0xff] ?? 0)) >>> 0
		if (slice === 1) return c1
		const c2 = ((c1 >>> 8) ^ (CRC32_TABLE[c1 & 0xff] ?? 0)) >>> 0
		if (slice === 2) return c2
		return ((c2 >>> 8) ^ (CRC32_TABLE[c2 & 0xff] ?? 0)) >>> 0
	}),
)

/**
 * Holds the prime modulus `65521` used by the RFC 1950 Adler-32 checksum.
 *
 * @example
 * ```ts
 * ZLIB_ADLER_BASE // 65521
 * ```
 */
export const ZLIB_ADLER_BASE = 65_521

/**
 * Lists the order in which a dynamic deflate block stores its code-length alphabet lengths per RFC 1951.
 *
 * @example
 * ```ts
 * DEFLATE_CODE_ORDER[0] // 16
 * ```
 */
export const DEFLATE_CODE_ORDER = Object.freeze([
	16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
] as const)

/**
 * Lists each RFC 1951 deflate length symbol's base length and extra bit count for symbols 257 through 285.
 *
 * @example
 * ```ts
 * DEFLATE_LENGTH_CODES[28] // [258, 0]
 * ```
 */
export const DEFLATE_LENGTH_CODES: ReadonlyArray<readonly [base: number, extra: number]> =
	Object.freeze(
		(
			[
				[3, 0],
				[4, 0],
				[5, 0],
				[6, 0],
				[7, 0],
				[8, 0],
				[9, 0],
				[10, 0],
				[11, 1],
				[13, 1],
				[15, 1],
				[17, 1],
				[19, 2],
				[23, 2],
				[27, 2],
				[31, 2],
				[35, 3],
				[43, 3],
				[51, 3],
				[59, 3],
				[67, 4],
				[83, 4],
				[99, 4],
				[115, 4],
				[131, 5],
				[163, 5],
				[195, 5],
				[227, 5],
				[258, 0],
			] as const
		).map((pair) => Object.freeze(pair)),
	)

/**
 * Lists each RFC 1951 deflate distance symbol's base distance and extra bit count for symbols 0 through 29.
 *
 * @example
 * ```ts
 * DEFLATE_DISTANCE_CODES[4] // [5, 1]
 * ```
 */
export const DEFLATE_DISTANCE_CODES: ReadonlyArray<readonly [base: number, extra: number]> =
	Object.freeze(
		(
			[
				[1, 0],
				[2, 0],
				[3, 0],
				[4, 0],
				[5, 1],
				[7, 1],
				[9, 2],
				[13, 2],
				[17, 3],
				[25, 3],
				[33, 4],
				[49, 4],
				[65, 5],
				[97, 5],
				[129, 6],
				[193, 6],
				[257, 7],
				[385, 7],
				[513, 8],
				[769, 8],
				[1025, 9],
				[1537, 9],
				[2049, 10],
				[3073, 10],
				[4097, 11],
				[6145, 11],
				[8193, 12],
				[12289, 12],
				[16385, 13],
				[24577, 13],
			] as const
		).map((pair) => Object.freeze(pair)),
	)

/**
 * Holds the 288 RFC 1951 fixed Huffman literal and length bit lengths.
 *
 * @example
 * ```ts
 * DEFLATE_FIXED_LITERAL_LENGTHS.length // 288
 * ```
 */
export const DEFLATE_FIXED_LITERAL_LENGTHS: readonly number[] = Object.freeze(
	Array.from({ length: 288 }, (_, symbol) =>
		symbol < 144 ? 8 : symbol < 256 ? 9 : symbol < 280 ? 7 : 8,
	),
)

/**
 * Holds the 32 RFC 1951 fixed Huffman distance bit lengths.
 *
 * @example
 * ```ts
 * DEFLATE_FIXED_DISTANCE_LENGTHS.length // 32
 * ```
 */
export const DEFLATE_FIXED_DISTANCE_LENGTHS: readonly number[] = Object.freeze(
	Array.from({ length: 32 }, () => 5),
)

/**
 * Bounds the LZ77 sliding window for pure-TypeScript deflate compression at 32 KiB.
 *
 * @example
 * ```ts
 * DEFLATE_WINDOW // 32768
 * ```
 */
export const DEFLATE_WINDOW = 32_768

/**
 * Bounds the byte size of one uncompressed or chunked deflate block at 65,535 bytes.
 *
 * @example
 * ```ts
 * DEFLATE_BLOCK // 65535
 * ```
 */
export const DEFLATE_BLOCK = 65_535

/**
 * Bounds the hash-chain probe depth per byte position during LZ77 deflate matching.
 *
 * @example
 * ```ts
 * DEFLATE_CHAIN_LIMIT // 8
 * ```
 */
export const DEFLATE_CHAIN_LIMIT = 8

/**
 * Holds the 32-bit Fibonacci hash multiplier mixing 3-byte LZ77 prefixes during deflate matching.
 *
 * @example
 * ```ts
 * DEFLATE_HASH_MULTIPLIER // 2654435761
 * ```
 */
export const DEFLATE_HASH_MULTIPLIER = 2_654_435_761

/**
 * Holds the right-shift count reducing 32-bit LZ77 hashes into the deflate block index width.
 *
 * @example
 * ```ts
 * DEFLATE_HASH_SHIFT // 16
 * ```
 */
export const DEFLATE_HASH_SHIFT = Math.clz32(DEFLATE_BLOCK)

/**
 * Bounds the maximum backward distance accepted for a 3-byte LZ77 match during deflate compression.
 *
 * @example
 * ```ts
 * DEFLATE_TOO_FAR // 4096
 * ```
 */
export const DEFLATE_TOO_FAR = 4096

/**
 * Holds the LZ77 match length at which hash-chain probing terminates early during deflate compression.
 *
 * @example
 * ```ts
 * DEFLATE_NICE_LENGTH // 32
 * ```
 */
export const DEFLATE_NICE_LENGTH = 32

/**
 * Bounds the longest LZ77 match length permitted by RFC 1951 deflate compression.
 *
 * @example
 * ```ts
 * DEFLATE_MATCH_LIMIT // 258
 * ```
 */
export const DEFLATE_MATCH_LIMIT = 258

/**
 * Lists the eight signature bytes that open every PNG file.
 *
 * @example
 * ```ts
 * PNG_SIGNATURE[1] // 80
 * ```
 */
export const PNG_SIGNATURE = Object.freeze([137, 80, 78, 71, 13, 10, 26, 10] as const)

/**
 * Caps each side of a PNG image at `2 ** 24` pixels.
 *
 * @example
 * ```ts
 * PNG_DIMENSION_LIMIT // 16777216
 * ```
 */
export const PNG_DIMENSION_LIMIT = 2 ** 24

/**
 * Caps the total stored sample count of a PNG image at `2 ** 30`.
 *
 * @example
 * ```ts
 * PNG_SAMPLE_LIMIT // 1073741824
 * ```
 */
export const PNG_SAMPLE_LIMIT = 2 ** 30

/**
 * Lists the channel count per stored PNG pixel indexed by PNG colour type, with 0 for undefined codes.
 *
 * @example
 * ```ts
 * PNG_CHANNELS[6] // 4
 * ```
 */
export const PNG_CHANNELS = Object.freeze([1, 0, 3, 1, 2, 0, 4] as const)

/**
 * Lists the scaling factor applied to sub-8-bit grayscale PNG samples indexed by bit depth.
 *
 * @example
 * ```ts
 * PNG_DEPTH_SCALES[2] // 85
 * ```
 */
export const PNG_DEPTH_SCALES = Object.freeze([0, 255, 85, 0, 17, 0, 0, 0, 1] as const)

/**
 * Lists the seven Adam7 interlace passes as `[left, top, columnStep, rowStep]` tuples.
 *
 * @example
 * ```ts
 * PNG_ADAM7[1] // [4, 0, 8, 8]
 * ```
 */
export const PNG_ADAM7 = Object.freeze([
	Object.freeze([0, 0, 8, 8] as const),
	Object.freeze([4, 0, 8, 8] as const),
	Object.freeze([0, 4, 4, 8] as const),
	Object.freeze([2, 0, 4, 4] as const),
	Object.freeze([0, 2, 2, 4] as const),
	Object.freeze([1, 0, 2, 2] as const),
	Object.freeze([0, 1, 1, 2] as const),
] as const)

/**
 * Lists the five W3C PNG scanline filter codes.
 *
 * @example
 * ```ts
 * PNG_FILTERS.includes(4) // true
 * ```
 */
export const PNG_FILTERS: readonly PNGFilter[] = Object.freeze([0, 1, 2, 3, 4])

/**
 * Lists the three leading bytes that open a JPEG stream (`FF D8 FF`).
 *
 * @example
 * ```ts
 * JPEG_SIGNATURE[0] // 255
 * ```
 */
export const JPEG_SIGNATURE = Object.freeze([0xff, 0xd8, 0xff] as const)

/**
 * Caps each side of a JPEG frame at the 16-bit SOF header ceiling (`65535`).
 *
 * @example
 * ```ts
 * JPEG_DIMENSION_LIMIT // 65535
 * ```
 */
export const JPEG_DIMENSION_LIMIT = 65_535

/**
 * Caps the total sample budget of a JPEG image at `2 ** 31 - 1`.
 *
 * @example
 * ```ts
 * JPEG_SAMPLE_LIMIT // 2147483647
 * ```
 */
export const JPEG_SAMPLE_LIMIT = 2_147_483_647

/**
 * Holds the bit width of a JPEG Huffman table's fast lookup array.
 *
 * @example
 * ```ts
 * JPEG_FAST_BITS // 9
 * ```
 */
export const JPEG_FAST_BITS = 9

/**
 * Maps each JPEG 8x8 zigzag index to its natural row-major position, padded with 15 trailing 63s.
 *
 * @example
 * ```ts
 * JPEG_ZIGZAG[2] // 8
 * ```
 */
export const JPEG_ZIGZAG = Object.freeze([
	0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20,
	13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52,
	45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63, 63,
	63, 63, 63, 63,
] as const)

/**
 * Holds the 12-bit fixed-point cosine constants used by the `stb_image` 2.32 integer 8x8 IDCT.
 *
 * @example
 * ```ts
 * JPEG_IDCT[1] // -7567
 * ```
 */
export const JPEG_IDCT = Object.freeze([
	2217, -7567, 3135, 4816, 1223, 8410, 12586, 6149, -3685, -10497, -8034, -1597,
] as const)

/**
 * Holds the fixed-point factors converting YCbCr chroma deltas into RGB channels.
 *
 * @example
 * ```ts
 * JPEG_YCBCR.red // 1470208
 * ```
 */
export const JPEG_YCBCR = Object.freeze({
	red: 1_470_208,
	green: 748_800,
	blue: 1_858_048,
	mixed: 360_960,
})

/**
 * Maps JPEG marker names to their second-byte marker codes following `0xff`.
 *
 * @example
 * ```ts
 * JPEG_MARKERS.scan // 218
 * ```
 */
export const JPEG_MARKERS = Object.freeze({
	start: 0xd8,
	end: 0xd9,
	scan: 0xda,
	quantization: 0xdb,
	lines: 0xdc,
	interval: 0xdd,
	huffman: 0xc4,
	baseline: 0xc0,
	extended: 0xc1,
	progressive: 0xc2,
	restart: 0xd0,
	comment: 0xfe,
})

/**
 * Lists the JPEG start-of-frame and conditioning markers reserved for unsupported arithmetic coding.
 *
 * @example
 * ```ts
 * JPEG_ARITHMETIC.includes(0xc9) // true
 * ```
 */
export const JPEG_ARITHMETIC = Object.freeze([0xc9, 0xca, 0xcb, 0xcc, 0xcd, 0xce, 0xcf] as const)

/**
 * Lists the JPEG start-of-frame markers reserved for unsupported lossless and hierarchical coding.
 *
 * @example
 * ```ts
 * JPEG_LOSSLESS.includes(0xc3) // true
 * ```
 */
export const JPEG_LOSSLESS = Object.freeze([0xc3, 0xc5, 0xc6, 0xc7] as const)

/**
 * Holds the ASCII signature bytes identifying `JFIF`, `Adobe`, and `RGB` markers in JPEG streams.
 *
 * @example
 * ```ts
 * JPEG_TAGS.rgb // [82, 71, 66]
 * ```
 */
export const JPEG_TAGS = Object.freeze({
	jfif: Object.freeze([0x4a, 0x46, 0x49, 0x46, 0] as const),
	adobe: Object.freeze([0x41, 0x64, 0x6f, 0x62, 0x65, 0] as const),
	rgb: Object.freeze([0x52, 0x47, 0x42] as const),
})

/**
 * Lists the six ASCII signature bytes opening a GIF87a header.
 *
 * @example
 * ```ts
 * GIF87A_SIGNATURE.length // 6
 * ```
 */
export const GIF87A_SIGNATURE = Object.freeze([0x47, 0x49, 0x46, 0x38, 0x37, 0x61] as const)

/**
 * Lists the six ASCII signature bytes opening a GIF89a header.
 *
 * @example
 * ```ts
 * GIF89A_SIGNATURE.length // 6
 * ```
 */
export const GIF89A_SIGNATURE = Object.freeze([0x47, 0x49, 0x46, 0x38, 0x39, 0x61] as const)

/**
 * Lists the four ASCII signature bytes opening a RIFF container (`RIFF`).
 *
 * @example
 * ```ts
 * WEBP_RIFF_SIGNATURE.length // 4
 * ```
 */
export const WEBP_RIFF_SIGNATURE = Object.freeze([0x52, 0x49, 0x46, 0x46] as const)

/**
 * Lists the four ASCII signature bytes identifying a WebP payload inside a RIFF header (`WEBP`).
 *
 * @example
 * ```ts
 * WEBP_FORMAT_SIGNATURE.length // 4
 * ```
 */
export const WEBP_FORMAT_SIGNATURE = Object.freeze([0x57, 0x45, 0x42, 0x50] as const)

/**
 * Holds the fractional bit precision used for fixed-point bicubic resampling weights.
 *
 * @example
 * ```ts
 * RESAMPLE_PRECISION // 22
 * ```
 */
export const RESAMPLE_PRECISION = 22

/**
 * Caps each target side accepted by pure-TypeScript raster resampling at `65536` pixels.
 *
 * @example
 * ```ts
 * RESAMPLE_LIMIT // 65536
 * ```
 */
export const RESAMPLE_LIMIT = 65_536

/**
 * Holds the default starting exponent applied to class row 0 when expanding a {@link RasterHead} codebook.
 *
 * @example
 * ```ts
 * RASTER_HEAD_EXPONENT // 11
 * ```
 */
export const RASTER_HEAD_EXPONENT = 11

/**
 * Holds the number of directional curvature feature channels folded per pixel by {@link RasterHead}.
 *
 * @example
 * ```ts
 * RASTER_HEAD_CHANNELS // 6
 * ```
 */
export const RASTER_HEAD_CHANNELS = 6

/**
 * Holds the default spatial frequency slice stride used when folding {@link RasterHead} weights.
 *
 * @example
 * ```ts
 * RASTER_HEAD_SLICE // 3
 * ```
 */
export const RASTER_HEAD_SLICE = 3

/**
 * Lists every valid {@link RasterHeadPolarity} score selection mode.
 *
 * @example
 * ```ts
 * RASTER_HEAD_POLARITIES.includes('min') // true
 * ```
 */
export const RASTER_HEAD_POLARITIES: readonly RasterHeadPolarity[] = Object.freeze(['min', 'max'])
