# @orkestrel/image

> Bounded-memory image codecs and RGB24 raster operations: PNG, JPEG, GIF, and WebP header inspection, pure-TypeScript deflate, PNG, and JPEG codecs, bicubic and area resampling, browser canvas and ImageBitmap routines, and Node zlib and file codecs.

Read the full surface specification and worked examples in [the image guide](guides/image.md).

## Usage

Inspect dimensions without decoding pixels, decode PNG or JPEG streams under bounded limits, and encode RGB24 rasters:

```ts
import { createPNGEncoder, createRasterDecoder, readImageDimensions } from '@orkestrel/image'

const raster = { width: 2, height: 1, samples: Uint8Array.of(255, 0, 0, 0, 128, 255) }
const png = createPNGEncoder(raster).encode()
const dimensions = readImageDimensions(png) // { width: 2, height: 1, format: 'png' }
const decoded = createRasterDecoder(png, { limits: { side: 4096 } }).decode() // matches raster
```

## Development

```sh
npm install
npm test
```
