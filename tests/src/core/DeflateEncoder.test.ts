import { createHash } from 'node:crypto'
import { deflateSync, inflateSync } from 'node:zlib'
import { createDeflateEncoder, DeflateEncoder, InflateDecoder } from '@src/core'
import { describe, expect, it } from 'vitest'
import { buildImageFixtureRaster, inspectImageFixtureDeflateHeader } from '../../setup.js'

describe('DeflateEncoder', () => {
	it('encodes stored blocks with BFINAL bit controlled by final parameter', () => {
		const encoder = createDeflateEncoder(Uint8Array.of(7, 9))
		const finalBlock = encoder.stored(true)
		const openBlock = encoder.stored(false)
		expect(finalBlock).toStrictEqual(Uint8Array.of(1, 2, 0, 253, 255, 7, 9))
		expect(openBlock).toStrictEqual(Uint8Array.of(0, 2, 0, 253, 255, 7, 9))
		expect(new InflateDecoder(finalBlock).raw()).toStrictEqual(Uint8Array.of(7, 9))
	})

	it('compresses empty, repetitive, and multi-chunk buffers cleanly', () => {
		const empty = new DeflateEncoder(new Uint8Array(0))
		expect(new InflateDecoder(empty.compress()).decompress()).toStrictEqual(new Uint8Array(0))
		expect(empty.stored()).toStrictEqual(Uint8Array.of(1, 0, 0, 255, 255))

		const repeated = new Uint8Array(8192).fill(42)
		const compressed = new DeflateEncoder(repeated).compress()
		expect(compressed.length).toBeLessThan(200)
		expect(new InflateDecoder(compressed).decompress()).toStrictEqual(repeated)
	})

	it('maintains sliding-window matches across 64 KiB block boundaries within zlib level 6 ratio', () => {
		// Repeat a 16 KiB structured pattern across 128 KiB so cross-block LZ77 matches span 64 KiB.
		const pattern = buildImageFixtureRaster(128, 42).samples
		const payload = new Uint8Array(pattern.length * 8)
		for (let copy = 0; copy < 8; copy += 1) {
			payload.set(pattern, copy * pattern.length)
		}
		const ours = new DeflateEncoder(payload).compress()
		const nativeZlib = deflateSync(payload, { level: 6 })
		expect(new InflateDecoder(ours).decompress()).toStrictEqual(payload)
		expect(ours.length).toBeLessThanOrEqual(Math.ceil(nativeZlib.length * 1.05))
	})

	it('pins deterministic output digests and enforces 15-bit literal and 7-bit code-length limits', () => {
		const rasterBytes = buildImageFixtureRaster(16, 12).samples
		const rasterCompressed = new DeflateEncoder(rasterBytes).compress()
		expect(createHash('sha256').update(rasterCompressed).digest('hex')).toBe(
			'6a8ec10f7cb65cc15fefdcb286e2947d69b31a486effbb0819e9ee216b4b5519',
		)
		expect(new Uint8Array(inflateSync(rasterCompressed))).toStrictEqual(rasterBytes)
		expect(new InflateDecoder(rasterCompressed).decompress()).toStrictEqual(rasterBytes)

		const skewed = new Uint8Array(63_000)
		let seed = 0x13579bdf
		for (let i = 0; i < skewed.length; i += 3) {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
			const x = (seed >>> 16) / 65536
			const u = Math.min(20, Math.floor(x ** 8 * 20) + 1)
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
			const v = ((seed >>> 16) & 127) + 128
			skewed[i] = 0
			skewed[i + 1] = u
			skewed[i + 2] = v
		}
		for (let k = 0; k < 28; k += 1) {
			skewed[skewed.length - 1 - k * 3] = 21 + k
		}
		const skewedCompressed = new DeflateEncoder(skewed).compress()
		expect(createHash('sha256').update(skewedCompressed).digest('hex')).toBe(
			'999b7490e24a01f7041be90e0ee94c1628629cd546f25f97f6cfdae5ab507f75',
		)
		const header = inspectImageFixtureDeflateHeader(skewedCompressed)
		expect(header.btype).toBe(2)
		expect(header.maxLit).toBe(15)
		expect(header.maxCl).toBeLessThanOrEqual(7)
		expect(header.maxCl).toBe(7)
		expect(header.kraftLit).toBe(32_768)
		expect(new Uint8Array(inflateSync(skewedCompressed))).toStrictEqual(skewed)
		expect(new InflateDecoder(skewedCompressed).decompress()).toStrictEqual(skewed)
	})

	it('compresses tiny payloads cleanly with payload-sized hash and token buffers', () => {
		for (const length of [0, 1, 2, 3, 4, 15, 63, 255]) {
			const payload = Uint8Array.from({ length }, (_, index) => (index * 37 + 11) & 255)
			const compressed = new DeflateEncoder(payload).compress()
			expect(new InflateDecoder(compressed).decompress()).toStrictEqual(payload)
			expect(new Uint8Array(inflateSync(compressed))).toStrictEqual(payload)
		}
	})
})
