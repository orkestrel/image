import type {
	ImageDimensions,
	ImageFormat,
	ImageLimits,
	JPEGDecoderOptions,
	Raster,
} from '@src/core'
import type {
	NativePNGDecoderOptions,
	NativeRasterDecoderInterface,
	NativeRasterDecoderOptions,
} from './types.js'
import {
	defaultOption,
	isBoolean,
	isSafeInteger,
	isUint8Array,
	optionalGroupOption,
	optionalOption,
	optionFaultToError,
	pickDefined,
	resolveOptionFields,
} from '@orkestrel/contract'
import {
	detectImageFormat,
	ImageError,
	isJPEGColorFallback,
	isRGBColor,
	JPEGDecoder,
	readImageDimensions,
} from '@src/core'
import { NativePNGDecoder } from './NativePNGDecoder.js'

/**
 * Inspects and decodes multi-format image byte streams on Node, routing PNG through native `node:zlib`.
 *
 * @example
 * ```ts
 * const decoder = new NativeRasterDecoder(imageBytes, { limits: { side: 16_384 } })
 * const raster = decoder.decode()
 * ```
 */
export class NativeRasterDecoder implements NativeRasterDecoderInterface {
	readonly #bytes: Uint8Array
	readonly #png: NativePNGDecoderOptions | undefined
	readonly #jpeg: JPEGDecoderOptions | undefined
	readonly #limits: ImageLimits | undefined

	/**
	 * Creates one Node-native multi-format raster decoder bound to an image byte sequence.
	 *
	 * @param bytes - Encoded image bytes
	 * @param options - Optional grouped PNG options, grouped JPEG options, and top-level allocation limits
	 */
	constructor(bytes: Uint8Array, options?: NativeRasterDecoderOptions) {
		if (!isUint8Array(bytes)) {
			throw new ImageError('NativeRasterDecoder requires a Uint8Array input.', { code: 'ARGUMENT' })
		}
		const resolved = resolveOptionFields(
			options ?? {},
			{
				png: optionalGroupOption({
					checksum: defaultOption(isBoolean, true),
					strict: defaultOption(isBoolean, true),
					background: optionalOption(isRGBColor),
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
				}),
				jpeg: optionalGroupOption({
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
				}),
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
				door: 'NativeRasterDecoder',
				refuse: (fault) =>
					new ImageError(optionFaultToError(fault, 'NativeRasterDecoder').message, {
						code: 'ARGUMENT',
						context: { path: fault.path, reason: fault.reason },
					}),
			},
		)
		this.#bytes = bytes
		this.#png = resolved.png
		this.#jpeg = resolved.jpeg
		this.#limits = resolved.limits
	}

	/**
	 * Detects the image container format from leading magic bytes, or `undefined` when unrecognized.
	 *
	 * @returns Detected {@link ImageFormat}, or `undefined`
	 */
	format(): ImageFormat | undefined {
		return detectImageFormat(this.#bytes)
	}

	/**
	 * Reads the image width, height, and container format from its header without decoding pixels.
	 *
	 * @returns Parsed {@link ImageDimensions}
	 */
	dimensions(): ImageDimensions {
		return readImageDimensions(this.#bytes, this.#limits)
	}

	/**
	 * Decodes PNG through native `node:zlib` or JPEG through core into an 8-bit RGB24 {@link Raster}.
	 *
	 * @returns Decoded RGB24 raster
	 */
	decode(): Raster<ArrayBuffer> {
		const format = detectImageFormat(this.#bytes)
		if (format === 'png') {
			const limits = this.#png?.limits ?? this.#limits
			return new NativePNGDecoder(
				this.#bytes,
				pickDefined({
					checksum: this.#png?.checksum,
					strict: this.#png?.strict,
					background: this.#png?.background,
					limits,
				}),
			).decode()
		}
		if (format === 'jpeg') {
			const limits = this.#jpeg?.limits ?? this.#limits
			return new JPEGDecoder(
				this.#bytes,
				pickDefined({
					complete: this.#jpeg?.complete,
					fallback: this.#jpeg?.fallback,
					limits,
				}),
			).decode()
		}
		if (format === 'gif' || format === 'webp') {
			throw new ImageError(
				`NativeRasterDecoder does not decode ${format.toUpperCase()} pixels on Node.`,
				{ code: 'UNSUPPORTED', context: { format } },
			)
		}
		throw new ImageError('Unrecognized image signature; expected PNG or JPEG.', {
			code: 'FORMAT',
			context: { length: this.#bytes.length },
		})
	}
}
