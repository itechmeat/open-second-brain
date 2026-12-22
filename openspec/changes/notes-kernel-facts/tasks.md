# Tasks for the lowered notes kernel facts

## 1. Kernel facts

- [x] 1.1 Define the rules block markers in `src/core/paths/host-memory-facts.ts`, the page axes in `src/core/paths/visibility.ts` and the frontmatter tier model in `src/core/paths/schema-vocab.ts`, and export them by name from `src/core/paths/index.ts`.
- [x] 1.2 Add the 13 values and 6 types to `tests/contract/kernel-doors.test.ts` and run it.
- [x] 1.3 Name the lowered facts in `docs/modules/core/paths.md`.
- [x] 1.4 Write this proposal, this task list and the `kernel-doors` delta, and run `openspec validate notes-kernel-facts --strict`.
- [x] 1.5 Lower the write refusal facts, the owner gate key and the two caller checks into `policy-errors.ts`, `policy-vocabulary.ts` and `platform-dirs.ts`, with the inventory test, the page and the second requirement of the delta.
- [x] 1.6 Lower the notes facts other modules read into `visibility.ts`, `host-memory-facts.ts`, `policy-vocabulary.ts`, `policy-errors.ts` and `text/plain-text.ts`, with the inventory test, the two pages and the third requirement of the delta.

## 2. Archive

- [ ] 2.1 Run `openspec archive notes-kernel-facts --yes` in the pull request that lands this change, and `openspec validate kernel-doors --type spec --strict`.
