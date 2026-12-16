// The consumer-side guides-parity drop-in: runs `@orkestrel/guide`'s checks against
// this repo's own `guides/README.md` manifest.

import { GuideCommand } from '@orkestrel/guide/server'
import { readInventory } from '@orkestrel/test/server'
import { createVitest } from 'vitest/node'

/** Every fence language this package's guides are allowed to use. */
const FENCE_LANGUAGES = Object.freeze(['ts'])
/** The fence language whose blocks count as worked examples. */
const EXAMPLE_LANGUAGE = 'ts'
/** The package identity that binds its manifest, module map, and README pitch. */
const PACKAGE_NAME = '@orkestrel/image'
/** The one guide this package sources, whose tagline the README pitch equals. */
const GUIDE_SPEC = 'guides/image.md'
/** Each import specifier this package's own guides may resolve against. */
const MODULES = Object.freeze({
	[PACKAGE_NAME]: 'src/core',
	'@src/core': 'src/core',
	'@src/browser': 'src/browser',
	'@src/server': 'src/server',
	[`${PACKAGE_NAME}/browser`]: 'src/browser',
	[`${PACKAGE_NAME}/server`]: 'src/server',
})
/**
 * Declarations deliberately kept out of the barrel, as `computeSymbolKey` strings.
 */
const INTERNAL: readonly string[] = Object.freeze([])

await new GuideCommand({
	root: new URL('../', import.meta.url),
	patterns: ['src/**/*.ts', 'tests/**/*.ts', 'guides/*.md', '*.md', 'package.json'],
	modules: MODULES,
	languages: FENCE_LANGUAGES,
	language: EXAMPLE_LANGUAGE,
	reader: readInventory,
	runner: createVitest,
}).execute(async ({ files, report, rows }) => {
	const { isRecord, parseJSON } = await import('@orkestrel/contract')
	const {
		computeSymbolKey,
		createSourceManager,
		extractFenceImports,
		findMissing,
		findMissingSymbols,
		findUnexampled,
		isExternalLink,
		resolveLink,
	} = await import('@orkestrel/guide')
	const { requireValue } = await import('@orkestrel/test')
	const { createScratch } = await import('@orkestrel/test/server')
	const {
		composeRasters,
		createDeflateEncoder,
		createInflateDecoder,
		createJPEGDecoder,
		createPNGDecoder,
		createPNGEncoder,
		createRasterDecoder,
		cropRaster,
		readImageDimensions,
		resizeRasterArea,
		resizeRasterBicubic,
		shrinkRaster,
	} = await import('@src/core')
	const {
		createNativePNGDecoder,
		createNativePNGEncoder,
		createNativeRasterDecoder,
		readImageFile,
		writeImageFile,
	} = await import('@src/server')
	const { buildImageFixtureJPEG } = await import('./setup.js')
	const { join } = await import('node:path')
	const { describe, expect, it } = await import('vitest')
	const sources = createSourceManager({ files, modules: MODULES })
	const own = requireValue(
		rows.find((row) => row.entry.spec === GUIDE_SPEC),
		`Missing manifest row: ${GUIDE_SPEC}`,
	)
	const manifest = parseJSON(requireValue(files['package.json'], 'Missing inventory: package.json'))
	if (!isRecord(manifest)) throw new Error('Invalid package manifest: package.json')

	it('lists at least one guide in the manifest', () => {
		expect(report.input).toEqual([])
		expect(rows.length).toBeGreaterThan(0)
		expect(own.entry.spec).toBe(GUIDE_SPEC)
	})

	it('opens the README with the guide tagline', () => {
		expect(manifest.name).toBe(PACKAGE_NAME)
		expect(report.pitch).toEqual([])
	})

	it('describes the package with the guide tagline', () => {
		expect(manifest.description).toBe(
			'Bounded-memory image codecs and RGB24 raster operations: PNG, JPEG, GIF, and WebP header inspection, pure-TypeScript deflate, PNG, and JPEG codecs, bicubic and area resampling, browser canvas and ImageBitmap routines, and Node zlib and file codecs.',
		)
	})

	describe.for(rows.map((row) => [row.entry.concept, row] as const))(
		'%s',
		([, { entry, guide, source }]) => {
			it('uses only listed fence languages', () => {
				expect(report.fences.filter((finding) => finding.spec === entry.spec)).toEqual([])
			})

			it('extracts a non-empty documented surface', () => {
				expect(guide.surface().length).toBeGreaterThan(0)
			})
			it('re-exports every direct declaration that is not named internal', () => {
				const stranded = findMissingSymbols(source.exports(), source.surface())
				expect(stranded.filter((key) => !INTERNAL.includes(key))).toEqual([])
			})
			it('names no symbol internal that the barrel already exports', () => {
				const stranded = findMissingSymbols(source.exports(), source.surface())
				expect(INTERNAL.filter((key) => !stranded.includes(key))).toEqual([])
			})
			it('re-exports only direct declarations', () => {
				expect(findMissingSymbols(source.surface(), source.exports())).toEqual([])
			})
			it('documents every barrel export', () => {
				expect(findMissingSymbols(source.surface(), guide.surface())).toEqual([])
			})
			it('documents only barrel exports', () => {
				expect(findMissingSymbols(guide.surface(), source.surface())).toEqual([])
			})

			it('exposes no hidden module-scope declarations', () => {
				expect(source.hidden().map(computeSymbolKey)).toEqual([])
			})

			const methodGroups = guide.methods().map((group) => {
				const members = source.methods(group.interface).map((method) => method.name)
				const documented = group.methods.map((method) => method.name)
				const entity = group.interface.replace(/Interface$/, '')
				const examples =
					entity === group.interface
						? source.examples(group.interface).map((example) => example.name)
						: source
								.examples(group.interface)
								.map((example) => example.name)
								.concat(source.examples(entity).map((example) => example.name))
				return [group.interface, { group, members, documented, entity, examples }] as const
			})

			describe.for(methodGroups)('%s', ([, { group, members, documented, entity }]) => {
				it('documents at least one method', () => {
					expect(group.methods.length).toBeGreaterThan(0)
				})
				it('documents every interface method', () => {
					expect(findMissing(members, documented)).toEqual([])
				})
				it('documents no phantom method', () => {
					expect(findMissing(documented, members)).toEqual([])
				})
				it('exposes no undocumented method on the entity class', () => {
					const extra =
						entity === group.interface
							? []
							: findMissing(
									source.methods(entity).map((method) => method.name),
									documented,
								)
					expect(extra).toEqual([])
				})
			})

			it('keeps behavioral interfaces and implementing classes in parity', () => {
				expect(report.methods.filter((finding) => finding.spec === entry.spec)).toEqual([])
				expect(report.declarations.filter((finding) => finding.spec === entry.spec)).toEqual([])
			})

			it('keeps every compared summary and example equal to its source', () => {
				expect(report.drift.filter((finding) => finding.spec === entry.spec)).toEqual([])
			})

			it('documents an example for every Surface function', () => {
				expect(report.examples.functions.filter((finding) => finding.spec === entry.spec)).toEqual(
					[],
				)
			})

			describe.for(methodGroups)('%s examples', ([, { documented, examples }]) => {
				it('documents an example for every method', () => {
					const fences = guide
						.fences()
						.filter((fence) => fence.language === EXAMPLE_LANGUAGE)
						.map((fence) => fence.code)
					expect(findUnexampled(documented, fences, examples)).toEqual([])
				})
			})

			it('imports only real exports in every ```ts fence', () => {
				const fences = guide.fences().filter((fence) => fence.language === EXAMPLE_LANGUAGE)
				const missing = fences
					.flatMap((fence) => extractFenceImports(fence.code))
					.flatMap(({ specifier, names }) => {
						const imported = sources.source(specifier)
						return imported === undefined
							? []
							: findMissing(
									names,
									imported.surface().map((symbol) => symbol.name),
								)
					})
				expect(missing).toEqual([])
			})

			it('resolves every relative link', () => {
				const broken = guide
					.links()
					.filter((href) => !isExternalLink(href))
					.map((href) => resolveLink(entry.spec, href))
					.filter((path) => !source.exists(path))
				expect(broken).toEqual([])
			})

			it('links only to test files that exist', () => {
				const missing = guide
					.tests()
					.map((href) => resolveLink(entry.spec, href))
					.filter((path) => !source.exists(path))
				expect(missing).toEqual([])
			})
		},
	)

	describe('image.md fences return the values they claim', () => {
		it('encodes, inspects, and decodes a raster in the Surface fence', () => {
			const raster = { width: 2, height: 1, samples: Uint8Array.of(255, 0, 0, 0, 128, 255) }
			const png = createPNGEncoder(raster).encode()
			expect(readImageDimensions(png)).toStrictEqual({ width: 2, height: 1, format: 'png' })
			expect(createRasterDecoder(png, { limits: { side: 4096 } }).decode().samples).toStrictEqual(
				Uint8Array.of(255, 0, 0, 0, 128, 255),
			)
		})

		it('round-trips zlib, raw, and stored deflate streams in the deflate fence', () => {
			const payload = new TextEncoder().encode('orkestrel image deflate')
			const encoder = createDeflateEncoder(payload)
			const zlib = encoder.compress()
			const raw = encoder.raw()
			const stored = encoder.stored()

			expect(createInflateDecoder(zlib, { limit: 1024 }).decompress().length).toBe(23)
			expect(createInflateDecoder(zlib).prefix(9).length).toBe(9)
			expect(createInflateDecoder(raw).raw().length).toBe(23)
			expect(createInflateDecoder(stored).rawPrefix(9).length).toBe(9)
		})

		it('decodes PNG, JPEG, and multi-format streams in the codec fence', () => {
			const raster = { width: 2, height: 1, samples: Uint8Array.of(10, 20, 30, 40, 50, 60) }
			const encoder = createPNGEncoder(raster)
			const png = encoder.encode()
			const storedPNG = encoder.stored()

			const pngDecoder = createPNGDecoder(png)
			expect(pngDecoder.header().width).toBe(2)
			expect(pngDecoder.chunks().map((chunk) => chunk.tag)).toStrictEqual(['IHDR', 'IDAT', 'IEND'])
			expect(pngDecoder.decode().samples).toStrictEqual(Uint8Array.of(10, 20, 30, 40, 50, 60))
			expect(createPNGDecoder(storedPNG).decode().samples.length).toBe(6)

			const jpegBytes = buildImageFixtureJPEG({ width: 8, height: 8, omitEOI: true })
			const jpegDecoder = createJPEGDecoder(jpegBytes, { complete: false })
			expect(jpegDecoder.header().width).toBe(8)
			expect(jpegDecoder.decode().samples.length).toBe(192)
			expect(jpegDecoder.raster().channels).toBe(1)

			const multi = createRasterDecoder(png)
			expect(multi.format()).toBe('png')
			expect(multi.dimensions().height).toBe(1)
			expect(multi.decode().width).toBe(2)
		})

		it('shrinks, resizes, crops, and composites rasters in the transform fence', () => {
			const source = {
				width: 3,
				height: 1,
				samples: Uint8Array.of(100, 0, 0, 200, 0, 0, 60, 0, 0),
			}
			expect(shrinkRaster(source, 2).samples).toStrictEqual(Uint8Array.of(150, 0, 0, 60, 0, 0))
			expect(resizeRasterBicubic(source, 2, 1).width).toBe(2)
			expect(resizeRasterArea(source, 2, 1).width).toBe(2)
			expect(cropRaster(source, { x: 1, y: 0, width: 2, height: 1 }).width).toBe(2)
			expect(
				composeRasters({
					width: 2,
					height: 1,
					background: [200, 200, 200],
					layers: [
						{ raster: { width: 1, height: 1, samples: Uint8Array.of(10, 20, 30) }, x: 1, y: 0 },
					],
				}).samples,
			).toStrictEqual(Uint8Array.of(200, 200, 200, 10, 20, 30))
		})

		it('encodes, decodes, writes, and reads PNGs natively in the Node fence', () => {
			const scratch = createScratch({ prefix: 'image-guide-' })
			try {
				const filePath = join(scratch.path, 'sample.png')
				const raster = { width: 2, height: 1, samples: Uint8Array.of(5, 10, 15, 20, 25, 30) }
				const nativeEncoder = createNativePNGEncoder(raster, { level: 6 })
				const encoded = nativeEncoder.encode()
				expect(nativeEncoder.stored().length > encoded.length).toBe(true)

				const nativePNG = createNativePNGDecoder(encoded)
				expect(nativePNG.header().width).toBe(2)
				expect(nativePNG.chunks().length).toBe(3)
				expect(nativePNG.decode().samples).toStrictEqual(Uint8Array.of(5, 10, 15, 20, 25, 30))

				const nativeMulti = createNativeRasterDecoder(encoded)
				expect(nativeMulti.format()).toBe('png')
				expect(nativeMulti.dimensions().width).toBe(2)
				expect(nativeMulti.decode().height).toBe(1)

				writeImageFile(filePath, encoded)
				expect(readImageFile(filePath, { limits: { bytes: 1024 } }).length === encoded.length).toBe(
					true,
				)
			} finally {
				scratch.destroy()
			}
		})
	})
})
