/**
 * Names every machine-readable failure code raised by {@link ImageError}.
 *
 * @example
 * ```ts
 * const code: ImageErrorCode = 'FORMAT'
 * ```
 */
export type ImageErrorCode =
	| 'ARGUMENT'
	| 'FORMAT'
	| 'UNSUPPORTED'
	| 'LIMIT'
	| 'ABORT'
	| 'READ'
	| 'WRITE'

/**
 * Carries structured diagnostic fields attached to an {@link ImageError}.
 *
 * @example
 * ```ts
 * const context: ImageErrorContext = { offset: 0, length: 4 }
 * ```
 */
export type ImageErrorContext = Readonly<Record<string, unknown>>

/**
 * Configures one {@link ImageError} instance with its code, optional context, and optional cause.
 *
 * @example
 * ```ts
 * const options: ImageErrorOptions = { code: 'FORMAT', context: { offset: 0 } }
 * ```
 */
export interface ImageErrorOptions {
	/** Holds the machine-readable failure code. */
	readonly code: ImageErrorCode
	/** Holds optional structured failure context. */
	readonly context?: ImageErrorContext
	/** Holds an optional underlying failure cause. */
	readonly cause?: unknown
}

/**
 * Names every image container format detected by magic-byte inspection.
 *
 * @example
 * ```ts
 * const format: ImageFormat = 'png'
 * ```
 */
export type ImageFormat = 'png' | 'jpeg' | 'gif' | 'webp'

/**
 * Names every MIME media type corresponding to a supported {@link ImageFormat}.
 *
 * @example
 * ```ts
 * const mime: ImageMIME = 'image/png'
 * ```
 */
export type ImageMIME = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

/**
 * Describes an image's width, height, and container format read from its header without decoding pixels.
 *
 * @example
 * ```ts
 * const dimensions: ImageDimensions = { width: 640, height: 480, format: 'png' }
 * ```
 */
export interface ImageDimensions {
	/** Holds the image width in pixels. */
	readonly width: number
	/** Holds the image height in pixels. */
	readonly height: number
	/** Holds the detected container format. */
	readonly format: ImageFormat
}

/**
 * Caps image dimensions, pixel area, and byte allocations before decoding or compositing allocates buffers.
 *
 * @example
 * ```ts
 * const limits: ImageLimits = { side: 16_384, pixels: 67_108_864, bytes: 67_108_864 }
 * ```
 */
export interface ImageLimits {
	/** Bounds the maximum width or height in pixels. */
	readonly side?: number
	/** Bounds the maximum total pixel count (`width * height`). */
	readonly pixels?: number
	/** Bounds the maximum decoded or read byte budget. */
	readonly bytes?: number
}

/**
 * Describes a rectangular sub-region within a raster or canvas in pixel coordinates.
 *
 * @example
 * ```ts
 * const region: ImageRegion = { x: 8, y: 12, width: 64, height: 48 }
 * ```
 */
export interface ImageRegion {
	/** Holds the left coordinate in pixels. */
	readonly x: number
	/** Holds the top coordinate in pixels. */
	readonly y: number
	/** Holds the region width in pixels. */
	readonly width: number
	/** Holds the region height in pixels. */
	readonly height: number
}

/**
 * Represents one 8-bit red, green, and blue color triple with channel values from 0 through 255.
 *
 * @example
 * ```ts
 * const background: RGBColor = [255, 255, 255]
 * ```
 */
export type RGBColor = readonly [red: number, green: number, blue: number]

/**
 * Carries an 8-bit RGB24 raster image as width, height, and row-major interleaved byte samples.
 *
 * @remarks
 * `samples` holds `width * height * 3` bytes ordered red, green, blue for each pixel from top-left
 * to bottom-right. The default `ArrayBufferLike` parameter accepts views over `ArrayBuffer` and
 * `SharedArrayBuffer`, while decoders and transforms produce `Raster<ArrayBuffer>`.
 *
 * @example
 * ```ts
 * const raster: Raster = { width: 1, height: 1, samples: Uint8Array.of(255, 0, 0) }
 * ```
 */
export interface Raster<TBuffer extends ArrayBufferLike = ArrayBufferLike> {
	/** Holds the width in pixels. */
	readonly width: number
	/** Holds the height in pixels. */
	readonly height: number
	/** Holds the interleaved RGB24 samples, row by row. */
	readonly samples: Uint8Array<TBuffer>
}

/**
 * Places one source {@link Raster} at a 2D pixel offset for compositing.
 *
 * @example
 * ```ts
 * const layer: RasterLayer = { raster: { width: 1, height: 1, samples: Uint8Array.of(0, 0, 0) }, x: 4, y: 8 }
 * ```
 */
export interface RasterLayer {
	/** Holds the source raster to copy onto the canvas. */
	readonly raster: Raster
	/** Holds the destination horizontal offset in pixels. */
	readonly x: number
	/** Holds the destination vertical offset in pixels. */
	readonly y: number
}

/**
 * Configures a 2D raster composition operation with output dimensions, placed layers, background color, and limits.
 *
 * @example
 * ```ts
 * const options: RasterComposeOptions = { width: 32, height: 32, layers: [], background: [128, 128, 128] }
 * ```
 */
export interface RasterComposeOptions {
	/** Holds the output width in pixels. */
	readonly width: number
	/** Holds the output height in pixels. */
	readonly height: number
	/** Holds the layers drawn in sequence onto the canvas. */
	readonly layers: readonly RasterLayer[]
	/** Holds the fill color used behind all layers. Default: `[0, 0, 0]`. */
	readonly background?: RGBColor
	/** Holds optional allocation caps enforced before allocating the output buffer. */
	readonly limits?: ImageLimits
}

/**
 * Carries the fixed-point weights of one separable resampling pass along one axis.
 *
 * @remarks
 * `bounds` holds two values per output position: the first input index read and the count of input
 * positions read. `weights` holds `size` signed fixed-point weights per output position scaled by
 * `2 ** RESAMPLE_PRECISION`.
 *
 * @example
 * ```ts
 * const kernel: ResampleKernel = { size: 1, bounds: Int32Array.of(0, 1), weights: Int32Array.of(2 ** 22) }
 * ```
 */
export interface ResampleKernel {
	/** Holds the stride of weights stored per output position. */
	readonly size: number
	/** Holds each output position's starting input index and sample count. */
	readonly bounds: Int32Array
	/** Holds each output position's fixed-point weights. */
	readonly weights: Int32Array
}

/**
 * Names the five W3C PNG scanline filter codes: None (0), Sub (1), Up (2), Average (3), and Paeth (4).
 *
 * @example
 * ```ts
 * const filter: PNGFilter = 4
 * ```
 */
export type PNGFilter = 0 | 1 | 2 | 3 | 4

/**
 * Describes a PNG file's `IHDR` image header fields.
 *
 * @remarks
 * `depth` is the bits per sample (`1`, `2`, `4`, `8`, or `16`). `color` mirrors the PNG colour type
 * (`0` gray, `2` RGB, `3` indexed palette, `4` gray with alpha, `6` RGBA). `interlaced` is `true`
 * for Adam7 interlace and `false` for non-interlaced scanlines.
 *
 * @example
 * ```ts
 * const header: PNGHeader = { width: 13, height: 11, depth: 8, color: 2, interlaced: false }
 * ```
 */
export interface PNGHeader {
	/** Holds the width in pixels. */
	readonly width: number
	/** Holds the height in pixels. */
	readonly height: number
	/** Holds the bits per sample. */
	readonly depth: number
	/** Holds the PNG colour type code. */
	readonly color: number
	/** Holds whether the scanlines use Adam7 interlacing. */
	readonly interlaced: boolean
}

/**
 * Describes one chunk parsed from a PNG byte stream by its four-character tag, payload location, and checksum.
 *
 * @example
 * ```ts
 * const chunk: PNGChunk = { tag: 'IHDR', offset: 16, length: 13, crc: 0 }
 * ```
 */
export interface PNGChunk {
	/** Holds the four-character ASCII chunk identifier. */
	readonly tag: string
	/** Holds the byte offset where the chunk payload starts. */
	readonly offset: number
	/** Holds the chunk payload byte length. */
	readonly length: number
	/** Holds the unsigned 32-bit CRC-32 checksum recorded after the payload. */
	readonly crc: number
}

/**
 * Carries the parsed header, RGB palette table, optional `tRNS` transparency bytes, and joined `IDAT` compressed byte stream of a PNG file.
 *
 * @remarks
 * `palette` holds 256 RGB triples (`768` bytes). `stream` concatenates all `IDAT` chunk payloads in
 * file order. `wrapped` is `true` when `stream` is an RFC 1950 zlib stream and `false` for Apple's
 * `CgBI` raw-deflate variant. `transparency` holds an owned copy of the `tRNS` chunk payload when
 * present and is omitted otherwise.
 *
 * @example
 * ```ts
 * const file: PNGFile = {
 * 	header: { width: 1, height: 1, depth: 8, color: 2, interlaced: false },
 * 	palette: new Uint8Array(768),
 * 	stream: new Uint8Array(0),
 * 	wrapped: true,
 * }
 * ```
 */
export interface PNGFile {
	/** Holds the parsed `IHDR` header. */
	readonly header: PNGHeader
	/** Holds the 256-entry RGB palette bytes. */
	readonly palette: Uint8Array
	/** Holds the concatenated `IDAT` compressed bytes. */
	readonly stream: Uint8Array
	/** Holds whether `stream` is zlib-wrapped rather than raw deflate. */
	readonly wrapped: boolean
	/** Holds optional `tRNS` transparency payload bytes when present in the PNG stream. */
	readonly transparency?: Uint8Array
}

/**
 * Computes an unsigned 32-bit IEEE 802.3 CRC-32 checksum over a byte sequence.
 *
 * @example
 * ```ts
 * const crc: CRC32Handler = (bytes) => bytes.length
 * ```
 */
export type CRC32Handler = (bytes: Uint8Array) => number

/**
 * Configures {@link readPNGRaster} with strict scanline-length checking and optional background compositing.
 *
 * @remarks
 * `strict` defaults to `true` and requires inflated scanlines to match the exact expected byte length.
 * `background` composites alpha and `tRNS` transparency over an RGB triple using straight-alpha
 * blending; Apple `CgBI` streams typically store premultiplied alpha, so `background` on `CgBI`
 * streams blends raw channel values without unpremultiplying or swapping BGR channels.
 *
 * @example
 * ```ts
 * const options: PNGRasterOptions = { strict: true, background: [255, 255, 255] }
 * ```
 */
export interface PNGRasterOptions {
	/** Enforces exact inflated scanline byte length when `true`. Default: `true`. */
	readonly strict?: boolean
	/** Holds the RGB background color used to composite transparent pixels. */
	readonly background?: RGBColor
}

/**
 * Carries upsampled 8-bit component samples decoded from a JPEG stream prior to CMYK ink blending.
 *
 * @remarks
 * `channels` equals the frame's component count (`1`, `3`, or `4`). Single-channel streams hold
 * luminance; three-channel streams hold RGB (converting YCbCr when applicable); four-channel
 * streams convert Adobe `APP14` transform `2` (YCCK) to inverted CMYK bytes (`[255-R, 255-G,
 * 255-B, K]`) and preserve raw four-channel CMYK samples otherwise. `inverted` is `true` only
 * when a four-channel stream carries Adobe `APP14` transform `0` or `2` (`0` full ink, `255` zero
 * ink), and `false` otherwise.
 *
 * @example
 * ```ts
 * const raster: JPEGRaster = {
 * 	width: 1,
 * 	height: 1,
 * 	channels: 4,
 * 	inverted: true,
 * 	samples: Uint8Array.of(0, 0, 0, 255),
 * }
 * ```
 */
export interface JPEGRaster {
	/** Holds the width in pixels. */
	readonly width: number
	/** Holds the height in pixels. */
	readonly height: number
	/** Holds the interleaved sample channel count (`1`, `3`, or `4`). */
	readonly channels: 1 | 3 | 4
	/** Holds whether four-channel samples carry Adobe `APP14` inverted CMYK polarity. */
	readonly inverted: boolean
	/** Holds the interleaved 8-bit sample bytes (`width * height * channels`). */
	readonly samples: Uint8Array<ArrayBuffer>
}

/**
 * Names the color-space interpretation applied to four-component JPEG images that omit an Adobe `APP14` segment.
 *
 * @example
 * ```ts
 * const fallback: JPEGColorFallback = 'cmyk'
 * ```
 */
export type JPEGColorFallback = 'ycbcr' | 'cmyk'

/**
 * Carries one decoded JPEG Huffman table with fast-lookup and canonical range arrays.
 *
 * @example
 * ```ts
 * const empty: JPEGHuffman = {
 * 	fast: new Uint8Array(512),
 * 	codes: new Uint16Array(256),
 * 	lengths: new Uint8Array(257),
 * 	values: new Uint8Array(256),
 * 	limits: new Uint32Array(18),
 * 	offsets: new Int32Array(18),
 * 	combined: new Int16Array(512),
 * }
 * ```
 */
export interface JPEGHuffman {
	/** Holds the symbol index each run of `JPEG_FAST_BITS` bits opens, or 255. */
	readonly fast: Uint8Array
	/** Holds each symbol's canonical Huffman code. */
	readonly codes: Uint16Array
	/** Holds each symbol's bit length, terminated by 0. */
	readonly lengths: Uint8Array
	/** Holds each symbol's decoded byte value. */
	readonly values: Uint8Array
	/** Holds one past each bit length's largest left-aligned 16-bit code. */
	readonly limits: Uint32Array
	/** Holds each bit length's starting symbol index minus its first code. */
	readonly offsets: Int32Array
	/** Holds combined fast-lookup AC symbol and magnitude entries. */
	readonly combined: Int16Array
}

/**
 * Describes one color component of a JPEG frame and its padded sample plane dimensions.
 *
 * @example
 * ```ts
 * const component: JPEGComponent = {
 * 	id: 1,
 * 	horizontal: 2,
 * 	vertical: 2,
 * 	quantizer: 0,
 * 	width: 150,
 * 	height: 103,
 * 	stride: 160,
 * 	rows: 112,
 * }
 * ```
 */
export interface JPEGComponent {
	/** Holds the component identifier assigned by the frame header. */
	readonly id: number
	/** Holds the horizontal sampling factor from 1 to 4. */
	readonly horizontal: number
	/** Holds the vertical sampling factor from 1 to 4. */
	readonly vertical: number
	/** Holds the quantization table index from 0 to 3. */
	readonly quantizer: number
	/** Holds the logical sample width of the component plane. */
	readonly width: number
	/** Holds the logical sample height of the component plane. */
	readonly height: number
	/** Holds the MCU-padded width of the component plane. */
	readonly stride: number
	/** Holds the MCU-padded height of the component plane. */
	readonly rows: number
}

/**
 * Describes a JPEG file's start-of-frame header, component layout, and MCU grid.
 *
 * @example
 * ```ts
 * const frame: JPEGFrame = {
 * 	width: 8,
 * 	height: 8,
 * 	progressive: false,
 * 	components: [{ id: 1, horizontal: 1, vertical: 1, quantizer: 0, width: 8, height: 8, stride: 8, rows: 8 }],
 * 	horizontal: 1,
 * 	vertical: 1,
 * 	columns: 1,
 * 	rows: 1,
 * }
 * ```
 */
export interface JPEGFrame {
	/** Holds the frame width in pixels. */
	readonly width: number
	/** Holds the frame height in pixels. */
	readonly height: number
	/** Holds whether the frame uses progressive coding. */
	readonly progressive: boolean
	/** Holds the components in frame header order. */
	readonly components: readonly JPEGComponent[]
	/** Holds the maximum horizontal sampling factor across components. */
	readonly horizontal: number
	/** Holds the maximum vertical sampling factor across components. */
	readonly vertical: number
	/** Holds the number of MCU columns across the frame. */
	readonly columns: number
	/** Holds the number of MCU rows down the frame. */
	readonly rows: number
}

/**
 * Describes one entropy-coded scan of a JPEG image.
 *
 * @example
 * ```ts
 * const scan: JPEGScan = { components: [0], dc: [0], ac: [0], start: 0, end: 63, high: 0, low: 0 }
 * ```
 */
export interface JPEGScan {
	/** Holds the frame component indices included in the scan. */
	readonly components: readonly number[]
	/** Holds each scanned component's DC Huffman table index. */
	readonly dc: readonly number[]
	/** Holds each scanned component's AC Huffman table index. */
	readonly ac: readonly number[]
	/** Holds the first spectral selection zigzag index. */
	readonly start: number
	/** Holds the last spectral selection zigzag index. */
	readonly end: number
	/** Holds the successive approximation high bit position. */
	readonly high: number
	/** Holds the successive approximation low bit position. */
	readonly low: number
}

/**
 * Carries a JPEG entropy decoder's bit reservoir and byte stream cursor.
 *
 * @example
 * ```ts
 * const bits: JPEGBits = { offset: 0, buffer: 0, count: 0, marker: undefined, ended: false }
 * ```
 */
export interface JPEGBits {
	/** Holds the next byte offset to read from the stream. */
	readonly offset: number
	/** Holds up to 32 buffered bits, highest bit next. */
	readonly buffer: number
	/** Holds the number of valid bits in `buffer`. */
	readonly count: number
	/** Holds the marker byte encountered while filling, or `undefined`. */
	readonly marker: number | undefined
	/** Holds whether the entropy stream encountered a marker. */
	readonly ended: boolean
}

/**
 * Carries the quantization tables, Huffman tables, restart interval, and color markers active in a JPEG stream.
 *
 * @example
 * ```ts
 * const tables: JPEGTables = {
 * 	quantizers: [undefined, undefined, undefined, undefined],
 * 	dc: [undefined, undefined, undefined, undefined],
 * 	ac: [undefined, undefined, undefined, undefined],
 * 	interval: 0,
 * 	jfif: false,
 * 	transform: undefined,
 * }
 * ```
 */
export interface JPEGTables {
	/** Holds the four optional 64-entry quantization tables in natural order. */
	readonly quantizers: ReadonlyArray<Uint16Array | undefined>
	/** Holds the four optional DC Huffman tables. */
	readonly dc: ReadonlyArray<JPEGHuffman | undefined>
	/** Holds the four optional AC Huffman tables. */
	readonly ac: ReadonlyArray<JPEGHuffman | undefined>
	/** Holds the restart interval in MCUs, or 0 when disabled. */
	readonly interval: number
	/** Holds whether a `JFIF` application segment appeared in the stream. */
	readonly jfif: boolean
	/** Holds the Adobe `APP14` color transform code, or `undefined`. */
	readonly transform: number | undefined
}

/**
 * Configures an {@link InflateDecoder} with an optional output byte limit and Adler-32 trailer check.
 *
 * @remarks
 * `limit` bounds the decompressed output byte length and throws `LIMIT` when exceeded. `checksum`
 * checks the trailing RFC 1950 Adler-32 checksum on zlib streams when `true` (default) and skips
 * the trailer check when `false`.
 *
 * @example
 * ```ts
 * const options: InflateDecoderOptions = { limit: 1_048_576, checksum: true }
 * ```
 */
export interface InflateDecoderOptions {
	/** Bounds the maximum decompressed byte length. */
	readonly limit?: number
	/** Controls whether zlib streams verify the trailing Adler-32 checksum. Default: `true`. */
	readonly checksum?: boolean
}

/**
 * Describes an RFC 1950/1951 inflate decoder over one compressed byte sequence.
 *
 * @example
 * ```ts
 * const bytes = decoder.decompress()
 * ```
 */
export interface InflateDecoderInterface {
	/** Decompresses the full RFC 1950 zlib stream. */
	decompress(): Uint8Array<ArrayBuffer>
	/** Decompresses the full RFC 1951 raw deflate stream. */
	raw(): Uint8Array<ArrayBuffer>
	/** Decompresses up to `length` leading bytes from an RFC 1950 zlib stream. */
	prefix(length: number): Uint8Array<ArrayBuffer>
	/** Decompresses up to `length` leading bytes from an RFC 1951 raw deflate stream. */
	rawPrefix(length: number): Uint8Array<ArrayBuffer>
}

/**
 * Describes an RFC 1950/1951 deflate encoder over one uncompressed byte sequence.
 *
 * @example
 * ```ts
 * const compressed = encoder.compress()
 * ```
 */
export interface DeflateEncoderInterface {
	/** Compresses the bytes as an RFC 1950 zlib stream with LZ77 and Huffman coding. */
	compress(): Uint8Array<ArrayBuffer>
	/** Compresses the bytes as an RFC 1951 raw deflate stream with LZ77 and Huffman coding. */
	raw(): Uint8Array<ArrayBuffer>
	/** Emits the bytes as RFC 1951 uncompressed stored deflate blocks. */
	stored(final?: boolean): Uint8Array<ArrayBuffer>
}

/**
 * Configures a {@link PNGDecoder} with checksum checks, strict framing enforcement, background compositing, and allocation limits.
 *
 * @remarks
 * `checksum` defaults to `true` and verifies chunk CRC-32 and zlib Adler-32 checksums; `false` skips
 * checksum verification. `strict` defaults to `true` and enforces W3C chunk order, consecutive `IDAT`
 * chunks, exact 12-byte `IEND` termination at EOF, and standard zlib framing; `false` admits Apple
 * `CgBI` raw-deflate streams, non-consecutive `IDAT` chunks, multi-`PLTE` overlays, bare `IEND`, and
 * prefix-inflate truncation matching `stb_image` 2.32. When `background` is supplied, transparent
 * alpha and `tRNS` pixels composite over `background` using straight-alpha blending; Apple `CgBI`
 * streams typically store premultiplied alpha, so `background` on `CgBI` streams blends raw channel
 * values without unpremultiplying or swapping BGR channels.
 *
 * @example
 * ```ts
 * const options: PNGDecoderOptions = { checksum: true, strict: true, limits: { side: 4096 } }
 * ```
 */
export interface PNGDecoderOptions {
	/** Verifies chunk CRC-32 and zlib Adler-32 checksums when `true`. Default: `true`. */
	readonly checksum?: boolean
	/** Enforces strict W3C PNG framing when `true`; admits `stb_image`-compatible variants when `false`. Default: `true`. */
	readonly strict?: boolean
	/** Holds the RGB background color used to composite transparent pixels. */
	readonly background?: RGBColor
	/** Holds optional allocation caps checked before decoding pixels. */
	readonly limits?: ImageLimits
}

/**
 * Describes a pure-TypeScript PNG decoder over one PNG byte sequence.
 *
 * @example
 * ```ts
 * const raster = decoder.decode()
 * ```
 */
export interface PNGDecoderInterface {
	/** Reads the PNG `IHDR` header without decompressing scanlines. */
	header(): PNGHeader
	/** Scans all PNG chunks and verifies chunk framing, CRC-32 checksums, and `IEND` termination. */
	chunks(): readonly PNGChunk[]
	/** Decodes the PNG byte stream into an 8-bit RGB24 {@link Raster}. */
	decode(): Raster<ArrayBuffer>
}

/**
 * Describes a pure-TypeScript PNG encoder over one 8-bit RGB24 {@link Raster}.
 *
 * @example
 * ```ts
 * const bytes = encoder.encode()
 * ```
 */
export interface PNGEncoderInterface {
	/** Encodes the raster into a compressed PNG byte stream using adaptive scanline filters. */
	encode(): Uint8Array<ArrayBuffer>
	/** Encodes the raster into an uncompressed stored-block PNG byte stream. */
	stored(): Uint8Array<ArrayBuffer>
}

/**
 * Configures a {@link JPEGDecoder} with EOI termination handling, four-channel color fallback, and allocation limits.
 *
 * @remarks
 * `complete` defaults to `true` and requires a closing `EOI` marker (`0xFFD9`); `false` permits EOF
 * termination for embedded streams such as PDF `/DCTDecode`. `fallback` selects the color-space
 * interpretation applied when a four-component JPEG omits an Adobe `APP14` segment (`'ycbcr'` or
 * `'cmyk'`).
 *
 * @example
 * ```ts
 * const options: JPEGDecoderOptions = { complete: false, fallback: 'cmyk' }
 * ```
 */
export interface JPEGDecoderOptions {
	/** Requires an explicit `EOI` marker (`0xFFD9`) when `true`; allows EOF termination when `false`. Default: `true`. */
	readonly complete?: boolean
	/** Selects the fallback color space for four-component frames without an Adobe `APP14` marker. */
	readonly fallback?: JPEGColorFallback
	/** Holds optional allocation caps checked before allocating coefficient or pixel buffers. */
	readonly limits?: ImageLimits
}

/**
 * Describes a pure-TypeScript JPEG decoder over one JPEG byte sequence.
 *
 * @example
 * ```ts
 * const raster = decoder.decode()
 * ```
 */
export interface JPEGDecoderInterface {
	/** Reads the JPEG start-of-frame header without decoding entropy scans. */
	header(): JPEGFrame
	/** Decodes the JPEG byte stream into an 8-bit RGB24 {@link Raster}. */
	decode(): Raster<ArrayBuffer>
	/** Decodes upsampled component samples without blending four-channel CMYK into RGB. */
	raster(): JPEGRaster
}

/**
 * Configures a {@link RasterDecoder} with grouped format-specific options and top-level allocation limits.
 *
 * @remarks
 * Format-specific settings live under `png` and `jpeg`. Top-level `limits` apply to header inspection
 * and serve as defaults when a nested format option omits `limits`.
 *
 * @example
 * ```ts
 * const options: RasterDecoderOptions = {
 * 	png: { strict: false, checksum: false },
 * 	jpeg: { complete: false, fallback: 'cmyk' },
 * 	limits: { side: 8192 },
 * }
 * ```
 */
export interface RasterDecoderOptions {
	/** Holds PNG-specific decoding options applied when the input is a PNG stream. */
	readonly png?: PNGDecoderOptions
	/** Holds JPEG-specific decoding options applied when the input is a JPEG stream. */
	readonly jpeg?: JPEGDecoderOptions
	/** Holds optional allocation caps enforced during header checks and pixel decoding. */
	readonly limits?: ImageLimits
}

/**
 * Describes a multi-format image decoder inspecting and decoding PNG, JPEG, GIF, and WebP byte streams.
 *
 * @example
 * ```ts
 * const format = decoder.format()
 * ```
 */
export interface RasterDecoderInterface {
	/** Detects the image container format from leading magic bytes, or `undefined` when unrecognized. */
	format(): ImageFormat | undefined
	/** Reads the image width, height, and format from its header without decoding pixels. */
	dimensions(): ImageDimensions
	/** Decodes PNG or JPEG bytes into an 8-bit RGB24 {@link Raster}, refusing unsupported formats. */
	decode(): Raster<ArrayBuffer>
}

/**
 * Names whether {@link RasterHeadInterface.classify} picks the lowest (`'min'`) or highest (`'max'`) class score.
 *
 * @example
 * ```ts
 * const polarity: RasterHeadPolarity = 'min'
 * ```
 */
export type RasterHeadPolarity = 'min' | 'max'

/**
 * Configures a {@link RasterHead} linear classifier over single-channel raster curvature features.
 *
 * @remarks
 * Supply either `codebook` (expanded through signed 64-bit integer exponentiation) or `weights`
 * (pre-expanded frequency-domain weights of length `labels.length * modes`), never both.
 *
 * @example
 * ```ts
 * const options: RasterHeadOptions = {
 * 	labels: ['0', '1'],
 * 	width: 8,
 * 	height: 8,
 * 	weights: new Float64Array(2 * 18),
 * 	modes: 18,
 * }
 * ```
 */
export interface RasterHeadOptions {
	/** Lists unique class labels in row order matching the classifier weight matrix. */
	readonly labels: readonly string[]
	/** Holds the expected input raster width in pixels (`>= 2`). */
	readonly width: number
	/** Holds the expected input raster height in pixels (`>= 2`). */
	readonly height: number
	/** Holds an optional printable-ASCII codebook expanded per class through 64-bit exponentiation. */
	readonly codebook?: string
	/** Holds optional frequency-domain weights (`labels.length * modes`) used instead of `codebook`. */
	readonly weights?: Float64Array
	/** Holds the number of frequency modes per class when `weights` is supplied; defaults to `codebook.length`. */
	readonly modes?: number
	/** Holds the spatial frequency slice stride used during folding. Default: `RASTER_HEAD_SLICE` (`3`). */
	readonly slice?: number
	/** Holds the starting exponent applied to class row 0 when expanding `codebook`. Default: `RASTER_HEAD_EXPONENT` (`11`). */
	readonly exponent?: number
	/** Holds an optional per-class additive bias vector of length `labels.length`. */
	readonly bias?: Float64Array
	/** Selects whether `classify` returns the argmin (`'min'`) or argmax (`'max'`) label. Default: `'min'`. */
	readonly polarity?: RasterHeadPolarity
}

/**
 * Classifies single-channel raster pixel arrays using folded 6-channel curvature linear weights.
 *
 * @example
 * ```ts
 * const label = head.classify(pixels)
 * ```
 */
export interface RasterHeadInterface {
	/** Holds the ordered immutable class labels corresponding to each score row. */
	readonly labels: readonly string[]
	/** Holds the expected input raster width in pixels. */
	readonly width: number
	/** Holds the expected input raster height in pixels. */
	readonly height: number
	/** Holds the score selection polarity (`'min'` or `'max'`). */
	readonly polarity: RasterHeadPolarity
	/** Computes raw class scores for one flattened `width * height` pixel array. */
	score(pixels: ArrayLike<number>): Float64Array
	/** Returns the winning class label for one flattened `width * height` pixel array. */
	classify(pixels: ArrayLike<number>): string
}

/**
 * Exposes O(1) rectangular intensity sum and variance queries backed by `Float64Array` summed-area tables.
 *
 * @example
 * ```ts
 * const mean = integral.sum(0, 0, 8, 8) / 64
 * ```
 */
export interface IntegralRasterInterface {
	/** Holds the raster width in pixels. */
	readonly width: number
	/** Holds the raster height in pixels. */
	readonly height: number
	/** Returns the exact `Float64` intensity sum over the axis-aligned rectangle `(x, y, width, height)`. */
	sum(x: number, y: number, width: number, height: number): number
	/** Returns the population intensity variance over the axis-aligned rectangle `(x, y, width, height)`. */
	variance(x: number, y: number, width: number, height: number): number
}

/**
 * Configures local adaptive Sauvola binarization over an {@link IntegralRasterInterface}.
 *
 * @example
 * ```ts
 * const options: SauvolaOptions = { window: 15, weight: 0.5, range: 128 }
 * ```
 */
export interface SauvolaOptions {
	/** Holds the odd square window side length in pixels (`>= 3`). Default: `15`. */
	readonly window?: number
	/** Holds the standard-deviation sensitivity factor (`k`). Default: `0.5`. */
	readonly weight?: number
	/** Holds the dynamic range denominator (`R`). Default: `128`. */
	readonly range?: number
}

/**
 * Describes one axis-aligned foreground block detected by recursive XY-cut layout segmentation.
 *
 * @example
 * ```ts
 * const block: LayoutBlock = { x: 40, y: 80, width: 420, height: 600, density: 0.14 }
 * ```
 */
export interface LayoutBlock {
	/** Holds the left pixel coordinate of the block. */
	readonly x: number
	/** Holds the top pixel coordinate of the block. */
	readonly y: number
	/** Holds the block width in pixels. */
	readonly width: number
	/** Holds the block height in pixels. */
	readonly height: number
	/** Holds the fraction of foreground pixels inside the block (`0..1`). */
	readonly density: number
}

/**
 * Configures recursive XY-cut layout segmentation over an {@link IntegralRasterInterface}.
 *
 * @example
 * ```ts
 * const options: LayoutSegmentOptions = { threshold: 165, gap: 12, floor: 16 }
 * ```
 */
export interface LayoutSegmentOptions {
	/** Holds the foreground upper-bound luma threshold (`luma <= threshold`). Default: plateau Otsu threshold. */
	readonly threshold?: number
	/** Holds the minimum empty gutter width or height in pixels that triggers a split. Default: `8`. */
	readonly gap?: number
	/** Holds the minimum width and height in pixels for a retained block. Default: `16`. */
	readonly floor?: number
	/** Holds the maximum recursion depth allowed during XY splitting. Default: `16`. */
	readonly depth?: number
	/** Holds the minimum foreground density inside a retained block (`0..1`). Default: `0`. */
	readonly density?: number
}
