import type {
	ImageDimensions,
	ImageFormat,
	ImageLimits,
	JPEGDecoderOptions,
	PNGDecoderOptions,
	Raster,
	RasterDecoderInterface,
	RasterDecoderOptions,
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
import { ImageError } from './errors.js'
import { detectImageFormat, readImageDimensions } from './helpers.js'
import { JPEGDecoder } from './JPEGDecoder.js'
import { PNGDecoder } from './PNGDecoder.js'
import { isJPEGColorFallback, isRGBColor } from './validators.js'

/**
 * Inspects and decodes multi-format image byte streams in pure TypeScript without shadowing browser `ImageDecoder`.
 *
 * @example
 * ```ts
 * const decoder = new RasterDecoder(imageBytes, { limits: { side: 4096 } })
 * const raster = decoder.decode()
 * ```
 */
export class RasterDecoder implements RasterDecoderInterface {
	readonly #bytes: Uint8Array
	readonly #png: PNGDecoderOptions | undefined
	readonly #jpeg: JPEGDecoderOptions | undefined
	readonly #limits: ImageLimits | undefined

	/**
	 * Creates one multi-format raster decoder bound to an image byte sequence.
	 *
	 * @param bytes - Encoded image bytes
	 * @param options - Optional grouped PNG options, grouped JPEG options, and top-level allocation limits
	 */
	constructor(bytes: Uint8Array, options?: RasterDecoderOptions) {
		if (!isUint8Array(bytes)) {
			throw new ImageError('RasterDecoder requires a Uint8Array input.', { code: 'ARGUMENT' })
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
				door: 'RasterDecoder',
				refuse: (fault) =>
					new ImageError(optionFaultToError(fault, 'RasterDecoder').message, {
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
	 * Decodes PNG or JPEG bytes into an 8-bit RGB24 {@link Raster}, refusing unsupported formats.
	 *
	 * @returns Decoded RGB24 raster
	 */
	decode(): Raster<ArrayBuffer> {
		const format = detectImageFormat(this.#bytes)
		if (format === 'png') {
			const limits = this.#png?.limits ?? this.#limits
			return new PNGDecoder(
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
				`Core RasterDecoder does not decode ${format.toUpperCase()} pixels; use @orkestrel/image/browser decodeBrowserImage in browser environments.`,
				{ code: 'UNSUPPORTED', context: { format } },
			)
		}
		throw new ImageError('Unrecognized image signature; expected PNG or JPEG.', {
			code: 'FORMAT',
			context: { length: this.#bytes.length },
		})
	}
}
