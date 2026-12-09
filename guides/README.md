# Guides

A dual-axis index into this repository's guides — by concept, and by directory.

## By concept

Each concept this repository documents, with its spec, source, and tests:

| Concept | Spec                   | Source                                                                                    | Tests                                                                                                                         |
| ------- | ---------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Image   | [`image.md`](image.md) | [`src/core`](../src/core), [`src/browser`](../src/browser), [`src/server`](../src/server) | [`tests/src/core`](../tests/src/core), [`tests/src/browser`](../tests/src/browser), [`tests/src/server`](../tests/src/server) |

## By directory

Each source directory and the guide that documents it:

| Directory     | Guide                  |
| ------------- | ---------------------- |
| `src/core`    | [`image.md`](image.md) |
| `src/browser` | [`image.md`](image.md) |
| `src/server`  | [`image.md`](image.md) |

## Dependency reference

[`guide.md`](guide.md) is a byte-identical mirror of the guide for `@orkestrel/guide` — the
development dependency powering this repo's guides-parity suite (`tests/guides.test.ts`). It
documents **that package's** surface, not anything sourced in this repo.

[`scaffold.md`](scaffold.md) is a byte-identical mirror of the guide for `@orkestrel/scaffold`
— a development dependency, the workspace contract this repository follows. It documents
**that package's** surface, not anything sourced in this repo.
