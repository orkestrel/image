import { cpSync } from 'node:fs'
import { join } from 'node:path'
import {
	// These exports remain available to proofs emitted by earlier scaffold releases.
	buildDistributionCases,
	checkDistributionBrowser,
	createDistributionSuite,
	readDistributionOutput,
	runDistributionNode,
	writeDistributionFile,
} from './setupDistribution.js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const RECOGNITION = `import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const require = createRequire(import.meta.url)
const copies = [
	await import('@orkestrel/image'),
	require('@orkestrel/image'),
	await import(pathToFileURL(process.argv[2]).href),
]
assert.equal(new Set(copies.map((entry) => entry.ImageError)).size, copies.length)
for (const owner of copies) {
	const error = new owner.ImageError('Invalid image.', { code: 'FORMAT' })
	class Derived extends owner.ImageError {
		name = 'Derived'
	}
	const child = new Derived('Invalid image.', { code: 'FORMAT' })
	const lookalike = Object.assign(new Error('Invalid image.'), { code: 'FORMAT' })
	const plain = {}
	Object.defineProperty(plain, Symbol.for('@orkestrel/image.ImageError'), { value: plain })
	for (const reader of copies) {
		assert.equal(reader.isImageError(error), true)
		assert.equal(reader.isImageError(child), true)
		assert.equal(reader.isImageError(lookalike), false)
		assert.equal(reader.isImageError(new Proxy(error, {})), false)
		assert.equal(reader.isImageError(plain), false)
	}
}
`

const DISTRIBUTION_SUITE = createDistributionSuite()

describe('installed package consumer', () => {
	const cases = buildDistributionCases(DISTRIBUTION_SUITE).map((row) => [row.label, row] as const)

	beforeAll(() => DISTRIBUTION_SUITE.start())

	afterAll(() => DISTRIBUTION_SUITE.destroy())

	it.for(cases)('proves the package %s', async ([, row], context) => {
		const observation = await row.observe(context)
		expect(observation.actual).toStrictEqual(observation.expected)
	})
	it('publishes what it declares to a real browser [requires a browser]', async (context) => {
		expect(await checkDistributionBrowser(DISTRIBUTION_SUITE.read(context), context)).toStrictEqual(
			[],
		)
	})
	it('recognizes branded image errors across distinct installed copies', (context) => {
		const stage = DISTRIBUTION_SUITE.read(context)
		const copy = join(stage.consumer, 'node_modules', '@orkestrel', 'image-copy')
		cpSync(stage.installed, copy, { recursive: true })
		const driver = join(stage.consumer, 'image-errors.mjs')
		writeDistributionFile(driver, RECOGNITION)
		const result = runDistributionNode(
			[driver, join(copy, 'dist/src/core/index.js')],
			stage.consumer,
		)
		expect(readDistributionOutput(result)).toBe('')
		expect(result.status).toBe(0)
	})
})
