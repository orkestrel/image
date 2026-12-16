import {
	isImageDimensions,
	isImageErrorCode,
	isImageFormat,
	isImageLimits,
	isImageMIME,
	isImageRegion,
	isInflateDecoderOptions,
	isJPEGColorFallback,
	isJPEGComponent,
	isJPEGDecoderOptions,
	isJPEGFrame,
	isJPEGRaster,
	isPNGChunk,
	isPNGDecoderOptions,
	isPNGFile,
	isPNGFilter,
	isPNGHeader,
	isPNGRasterOptions,
	isRaster,
	isRasterComposeOptions,
	isRasterDecoderOptions,
	isRasterLayer,
	isRGBColor,
} from '@src/core'
import { describe, expect, it } from 'vitest'

describe('core validators', () => {
	it('accepts valid domain records and option bags', () => {
		const raster = { width: 2, height: 1, samples: Uint8Array.of(1, 2, 3, 4, 5, 6) }
		const header = { width: 8, height: 8, depth: 8, color: 2, interlaced: false }
		const component = {
			id: 1,
			horizontal: 1,
			vertical: 1,
			quantizer: 0,
			width: 8,
			height: 8,
			stride: 8,
			rows: 8,
		}
		expect(isImageErrorCode('FORMAT')).toBe(true)
		expect(isImageFormat('webp')).toBe(true)
		expect(isImageMIME('image/webp')).toBe(true)
		expect(isImageDimensions({ width: 16, height: 12, format: 'png' })).toBe(true)
		expect(isImageLimits({ side: 4096, pixels: 1_000_000, bytes: 4_000_000 })).toBe(true)
		expect(isImageRegion({ x: 0, y: 1, width: 4, height: 4 })).toBe(true)
		expect(isRGBColor([0, 128, 255])).toBe(true)
		expect(isRaster(raster)).toBe(true)
		expect(isRasterLayer({ raster, x: 0, y: 0 })).toBe(true)
		expect(
			isRasterComposeOptions({
				width: 4,
				height: 4,
				layers: [{ raster, x: 0, y: 0 }],
				background: [128, 128, 128],
				limits: { side: 16 },
			}),
		).toBe(true)
		expect(isPNGFilter(4)).toBe(true)
		expect(isPNGHeader(header)).toBe(true)
		expect(isPNGChunk({ tag: 'IHDR', offset: 16, length: 13, crc: 123 })).toBe(true)
		expect(
			isPNGFile({ header, palette: new Uint8Array(768), stream: new Uint8Array(0), wrapped: true }),
		).toBe(true)
		expect(
			isPNGFile({
				header,
				palette: new Uint8Array(768),
				stream: new Uint8Array(0),
				wrapped: true,
				transparency: Uint8Array.of(0, 1),
			}),
		).toBe(true)
		expect(
			isJPEGRaster({
				width: 2,
				height: 1,
				channels: 4,
				inverted: true,
				samples: Uint8Array.of(0, 1, 2, 3, 4, 5, 6, 7),
			}),
		).toBe(true)
		expect(
			isJPEGRaster({
				width: 1,
				height: 1,
				channels: 1,
				inverted: false,
				samples: Uint8Array.of(9),
			}),
		).toBe(true)
		expect(
			isJPEGRaster({
				width: 1,
				height: 1,
				channels: 3,
				inverted: false,
				samples: Uint8Array.of(1, 2, 3),
			}),
		).toBe(true)
		expect(isJPEGColorFallback('cmyk')).toBe(true)
		expect(isJPEGComponent(component)).toBe(true)
		expect(
			isJPEGFrame({
				width: 8,
				height: 8,
				progressive: false,
				components: [component],
				horizontal: 1,
				vertical: 1,
				columns: 1,
				rows: 1,
			}),
		).toBe(true)
		expect(isInflateDecoderOptions({ limit: 4096, checksum: false })).toBe(true)
		expect(isPNGRasterOptions({ strict: false, background: [255, 255, 255] })).toBe(true)
		expect(
			isPNGDecoderOptions({
				checksum: false,
				strict: false,
				background: [10, 20, 30],
				limits: { side: 2048 },
			}),
		).toBe(true)
		expect(
			isJPEGDecoderOptions({ complete: false, fallback: 'cmyk', limits: { side: 2048 } }),
		).toBe(true)
		expect(
			isRasterDecoderOptions({
				png: { strict: false },
				jpeg: { complete: false },
				limits: { pixels: 1000 },
			}),
		).toBe(true)
	})

	it('refuses undeclared own string or symbol keys and malformed shapes', () => {
		const sym = Symbol('extra')
		expect(isImageLimits({ side: 100, maxSide: 100 })).toBe(false)
		expect(isImageLimits({ side: 100, [sym]: true })).toBe(false)
		expect(isPNGDecoderOptions({ strict: true, extra: 1 })).toBe(false)
		expect(isJPEGDecoderOptions({ complete: true, requireEOI: true })).toBe(false)
		expect(isRasterDecoderOptions({ png: { strict: true }, extra: 1 })).toBe(false)
		expect(isRasterDecoderOptions({ complete: false })).toBe(false)
		expect(isInflateDecoderOptions({ limit: 0 })).toBe(false)
		expect(isPNGFilter(5)).toBe(false)
		expect(isRGBColor([0, 256, 0])).toBe(false)
		expect(isRGBColor([0, 128])).toBe(false)
		expect(isImageErrorCode('UNKNOWN')).toBe(false)
		expect(isImageFormat('bmp')).toBe(false)
		expect(isImageMIME('image/bmp')).toBe(false)
		expect(isRaster({ width: 1, height: 1, samples: Uint8Array.of(0, 0) })).toBe(false)
		expect(
			isJPEGRaster({
				width: 1,
				height: 1,
				channels: 2,
				inverted: false,
				samples: Uint8Array.of(0, 0),
			}),
		).toBe(false)
		expect(
			isJPEGRaster({
				width: 1,
				height: 1,
				channels: 4,
				inverted: false,
				samples: new Uint8Array(new SharedArrayBuffer(4)),
			}),
		).toBe(false)
		expect(
			isJPEGRaster({
				width: 1,
				height: 1,
				channels: 4,
				inverted: 'true',
				samples: Uint8Array.of(0, 0, 0, 0),
			}),
		).toBe(false)
		expect(
			isJPEGRaster({
				width: 1,
				height: 1,
				channels: 4,
				inverted: false,
				samples: Uint8Array.of(0, 0, 0, 0),
				extra: 1,
			}),
		).toBe(false)
		expect(isPNGRasterOptions({ strict: true, limits: { side: 8 } })).toBe(false)
		expect(isPNGDecoderOptions({ background: [0, 256, 0] })).toBe(false)
		expect(
			isPNGFile({
				header: { width: 1, height: 1, depth: 8, color: 2, interlaced: false },
				palette: new Uint8Array(768),
				stream: new Uint8Array(0),
				wrapped: true,
				transparency: 'bad',
			}),
		).toBe(false)
	})

	it('returns false without throwing on revoked proxies and throwing accessors', () => {
		const revoked = Proxy.revocable({}, {})
		revoked.revoke()
		const throwing = Object.defineProperty({}, 'width', {
			enumerable: true,
			get() {
				throw new Error('boom')
			},
		})
		expect(isImageLimits(revoked.proxy)).toBe(false)
		expect(isRaster(revoked.proxy)).toBe(false)
		expect(isRaster(throwing)).toBe(false)
		expect(isPNGHeader(throwing)).toBe(false)
		expect(isJPEGFrame(throwing)).toBe(false)
		expect(isJPEGRaster(revoked.proxy)).toBe(false)
		expect(isJPEGRaster(throwing)).toBe(false)
		expect(isRasterDecoderOptions(revoked.proxy)).toBe(false)
	})
})
