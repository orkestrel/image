import { createDeflateEncoder, DeflateEncoder, InflateDecoder } from '@src/core'
import { describe, expect, it } from 'vitest'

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
})
