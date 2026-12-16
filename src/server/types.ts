import type {
	ImageDimensions,
	ImageFormat,
	ImageLimits,
	JPEGDecoderOptions,
	PNGChunk,
	PNGFilter,
	PNGHeader,
	Raster,
	RGBColor,
} from '@src/core'

/**
 * Configures native `node:zlib` synchronous decompression with an optional output byte cap.
 *
 * @example
 * ```ts
 * const options: NativeInflateOptions = { limit: 16_777_216 }
 * ```
 */
export interface NativeInflateOptions {
	/** Bounds the maximum decompressed output length passed to `node:zlib` `maxOutputLength`. */
	readonly limit?: number
}

/**
 * Configures native `node:zlib` synchronous compression with an optional compression effort level.
 *
 * @example
 * ```ts
 * const options: NativeDeflateOptions = { level: 6 }
 * ```
 */
export interface NativeDeflateOptions {
	/** Selects the zlib compression effort level from `1` through `9`. */
	readonly level?: number
}

/**
 * Configures a {@link NativePNGDecoder} with checksum verification, strict framing, background compositing, and allocation limits.
 *
 * @remarks
 * `checksum` defaults to `true` and verifies chunk CRC-32 and zlib Adler-32 checksums. `strict`
 * defaults to `true` and enforces W3C chunk ordering, consecutive `IDAT` chunks, exact `IEND` at
 * EOF, and standard zlib framing; `false` admits Apple `CgBI` raw-deflate streams and `stb_image`
 * variants. When `background` is supplied, transparent alpha and `tRNS` pixels composite over
 * `background` using straight-alpha blending; Apple `CgBI` streams typically store premultiplied
 * alpha, so `background` on `CgBI` streams blends raw channel values without unpremultiplying or
 * swapping BGR channels.
 *
 * @example
 * ```ts
 * const options: NativePNGDecoderOptions = { checksum: true, strict: true, limits: { side: 16_384 } }
 * ```
 */
export interface NativePNGDecoderOptions {
	/** Verifies chunk CRC-32 and zlib Adler-32 checksums when `true`. Default: `true`. */
	readonly checksum?: boolean
	/** Enforces strict W3C PNG framing when `true`; admits `stb_image`-compatible variants when `false`. Default: `true`. */
	readonly strict?: boolean
	/** Holds the RGB background color used to composite transparent pixels. */
	readonly background?: RGBColor
	/** Holds optional allocation caps checked before inflating or decoding pixels. */
	readonly limits?: ImageLimits
}

/**
 * Describes a Node-native PNG decoder backed by `node:zlib` CRC-32 and inflate routines.
 *
 * @example
 * ```ts
 * const raster = decoder.decode()
 * ```
 */
export interface NativePNGDecoderInterface {
	/** Reads the PNG `IHDR` header without decompressing scanlines. */
	header(): PNGHeader
	/** Scans all PNG chunks and verifies chunk framing, native CRC-32 checksums, and `IEND` termination. */
	chunks(): readonly PNGChunk[]
	/** Decodes the PNG byte stream into an 8-bit RGB24 {@link Raster} using native `node:zlib` inflate. */
	decode(): Raster<ArrayBuffer>
}

/**
 * Configures a {@link NativePNGEncoder} with optional zlib compression level and fixed scanline filter code.
 *
 * @remarks
 * `level` selects zlib compression effort from `1` through `9`. `filter` selects one W3C PNG
 * scanline filter code (`0` through `4`) applied uniformly to every row; when omitted, `encode()`
 * chooses the lowest-SAD adaptive filter per row.
 *
 * @example
 * ```ts
 * const options: NativePNGEncoderOptions = { level: 6, filter: 0 }
 * ```
 */
export interface NativePNGEncoderOptions {
	/** Selects the zlib compression effort level from `1` through `9`. */
	readonly level?: number
	/** Selects one W3C PNG filter code applied to every row, or omits for adaptive per-row filtering. */
	readonly filter?: PNGFilter
}

/**
 * Describes a Node-native PNG encoder backed by `node:zlib` CRC-32 and deflate routines.
 *
 * @example
 * ```ts
 * const bytes = encoder.encode()
 * ```
 */
export interface NativePNGEncoderInterface {
	/** Encodes the raster into a compressed PNG byte stream using native `node:zlib` deflate. */
	encode(): Uint8Array<ArrayBuffer>
	/** Encodes the raster into an uncompressed stored-block PNG byte stream (`level: 0`). */
	stored(): Uint8Array<ArrayBuffer>
}

/**
 * Configures a {@link NativeRasterDecoder} with grouped format-specific options and top-level allocation limits.
 *
 * @example
 * ```ts
 * const options: NativeRasterDecoderOptions = {
 * 	png: { checksum: true, strict: true },
 * 	jpeg: { complete: false, fallback: 'cmyk' },
 * 	limits: { side: 8192 },
 * }
 * ```
 */
export interface NativeRasterDecoderOptions {
	/** Holds PNG-specific decoding options applied when the input is a PNG stream. */
	readonly png?: NativePNGDecoderOptions
	/** Holds JPEG-specific decoding options applied when the input is a JPEG stream. */
	readonly jpeg?: JPEGDecoderOptions
	/** Holds optional allocation caps enforced during header checks and pixel decoding. */
	readonly limits?: ImageLimits
}

/**
 * Describes a Node-native multi-format image decoder routing PNG through `node:zlib` and JPEG through core.
 *
 * @example
 * ```ts
 * const raster = decoder.decode()
 * ```
 */
export interface NativeRasterDecoderInterface {
	/** Detects the image container format from leading magic bytes, or `undefined` when unrecognized. */
	format(): ImageFormat | undefined
	/** Reads the image width, height, and format from its header without decoding pixels. */
	dimensions(): ImageDimensions
	/** Decodes PNG through native `node:zlib` or JPEG through core into an 8-bit RGB24 {@link Raster}. */
	decode(): Raster<ArrayBuffer>
}

/**
 * Configures descriptor-pinned image file reads with optional byte limits checked before allocation.
 *
 * @example
 * ```ts
 * const options: ImageFileReadOptions = { limits: { bytes: 33_554_432 } }
 * ```
 */
export interface ImageFileReadOptions {
	/** Holds optional limits whose `bytes` cap bounds the maximum file size read. */
	readonly limits?: ImageLimits
}
