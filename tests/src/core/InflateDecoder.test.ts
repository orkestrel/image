import { decodeBase64 } from '@orkestrel/codec'
import {
	createInflateDecoder,
	DeflateEncoder,
	ImageError,
	InflateDecoder,
	isImageError,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import {
	buildImageFixtureMultiBlockDeflate,
	buildImageFixtureZipBomb,
	captureImageFixtureError,
} from '../../setup.js'
import pngManifest from '../../fixtures/png/manifest.json' with { type: 'json' }

describe('InflateDecoder', () => {
	it('decompresses zlib and raw deflate streams across empty, repetitive, and multi-block inputs', () => {
		const samples: readonly Uint8Array[] = [
			new Uint8Array(0),
			new TextEncoder().encode('hello deflate world'),
			Uint8Array.from({ length: 4096 }, (_, index) => index % 17),
			Uint8Array.from({ length: 70_000 }, (_, index) => (index * 73 + (index >> 4)) & 255),
		]
		for (const sample of samples) {
			const encoder = new DeflateEncoder(sample)
			const zlib = encoder.compress()
			const raw = encoder.raw()
			expect(new InflateDecoder(zlib).decompress()).toStrictEqual(sample)
			expect(createInflateDecoder(raw).raw()).toStrictEqual(sample)
		}
	})

	it('verifies Adler-32 by default and skips trailer checks when checksum is false', () => {
		const payload = new TextEncoder().encode('checksum test bytes')
		const compressed = new DeflateEncoder(payload).compress()
		const badTrailer = compressed.slice()
		badTrailer[badTrailer.length - 1] = (badTrailer[badTrailer.length - 1] ?? 0) ^ 1

		const badError = captureImageFixtureError(() => new InflateDecoder(badTrailer).decompress())
		expect(isImageError(badError) && badError.code === 'FORMAT').toBe(true)
		expect(new InflateDecoder(badTrailer, { checksum: false }).decompress()).toStrictEqual(payload)
	})

	it('enforces output byte limits against zip bombs and stops cleanly on prefix reads', () => {
		const bomb = buildImageFixtureZipBomb(131_072)
		const bombError = captureImageFixtureError(() =>
			new InflateDecoder(bomb, { limit: 1024 }).decompress(),
		)
		expect(isImageError(bombError) && bombError.code === 'LIMIT').toBe(true)

		const leading = new InflateDecoder(bomb).prefix(32)
		expect(leading.length).toBe(32)
		expect(leading.every((byte) => byte === 0)).toBe(true)

		const raw = new DeflateEncoder(Uint8Array.of(10, 20, 30, 40, 50)).raw()
		expect(new InflateDecoder(raw).rawPrefix(3)).toStrictEqual(Uint8Array.of(10, 20, 30))
	})

	it('matches every golden stored, fixed, dynamic, multi-block, empty, and raw deflate fixture', () => {
		for (const entry of pngManifest.streams) {
			const packed = decodeBase64(entry.packed)
			const plain = decodeBase64(entry.plain)
			expect(packed).toBeDefined()
			expect(plain).toBeDefined()
			const decoder = new InflateDecoder(packed ?? new Uint8Array(0))
			const decoded = entry.raw ? decoder.raw() : decoder.decompress()
			expect(decoded).toStrictEqual(plain)
		}
	})

	it('refuses unknown option keys and non-Uint8Array inputs with ARGUMENT', () => {
		expect(() => Reflect.construct(InflateDecoder, ['not bytes'])).toThrow(ImageError)
		const bad: Record<string, unknown> = { limit: 100, extra: true }
		const optError = captureImageFixtureError(() => new InflateDecoder(new Uint8Array(0), bad))
		expect(isImageError(optError) && optError.code === 'ARGUMENT').toBe(true)
	})

	it('inflates multi-block streams linearly without quadratic per-block buffer copies', () => {
		const small = buildImageFixtureMultiBlockDeflate(512, 128)
		const large = buildImageFixtureMultiBlockDeflate(4096, 128)
		expect(new InflateDecoder(small).raw().length).toBe(512 * 128)
		expect(new InflateDecoder(large).raw().length).toBe(4096 * 128)
		const t0 = performance.now()
		for (let i = 0; i < 4; i += 1) new InflateDecoder(small).raw()
		const smallMs = Math.max(0.05, performance.now() - t0)
		const t1 = performance.now()
		for (let i = 0; i < 4; i += 1) new InflateDecoder(large).raw()
		const largeMs = performance.now() - t1
		// 8x blocks would scale ~64x under O(B^2); linear geometric growth stays well below 20x.
		expect(largeMs / smallMs).toBeLessThan(20)
	})
})
