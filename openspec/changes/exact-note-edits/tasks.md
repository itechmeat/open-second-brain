# Tasks

Line A (1, 2), line B (3 to 6 in this order) and line C (7) can be built side by side. Task 6 needs task 1. In every task the tests come first and are seen failing.

## 1. One rule for headings (line A)

- [x] 1.1 `tests/core/text/heading-sections.test.ts`: levels, indented and longer fences, repeated headings, a heading that holds `/`, CRLF, the last line of a section; the headings of ordinary generated pages equal those of the index.
- [x] 1.2 The rule of a heading line, its level and its path move from `src/core/search/chunker.ts` into `src/core/text/fenced-lines.ts`; the chunker uses them. Its tests and the stored chunks stay as they are.

## 2. Reading a part (line A, after 1)

- [ ] 2.1 `tests/core/brain/notes/read-note.test.ts`: the pairs of the design, past the end, the cut between lines, one very long line, not found, ambiguous, CRLF, no index in the vault.
- [ ] 2.2 `tests/mcp/brain-read-note.test.ts`: every refusal of a path the note writes have; arguments that exclude each other; a caller on another machine with a private region, a private heading, a stored key of several lines, a withheld page; a page below `Brain/` where the memories live in the store; a token that may only read.
- [ ] 2.3 `src/core/brain/notes/create-note.ts` (guards split), `read-note.ts`, `open.ts`, `index.ts`.
- [ ] 2.4 the definition in `src/mcp/brain/notes-tools.ts` and the call in `notes-read-tools.ts`, the filter that keeps the lines, its registration at the end of the table, the register of visible surfaces, the census of private readers, the list of tools that limit themselves.
- [ ] 2.5 The files the tool loads are measured and pinned in `tests/mcp/notes-caller-routes.test.ts`.

## 3. The revision a caller names (line B)

- [ ] 3.1 `verification/note-revision/` with its source packet, invariants, decisions, mapping, model, controls and `checks.json`; every check ends in the expected word.
- [ ] 3.2 `tests/core/brain/notes/note-revision.test.ts`: match, mismatch with the current checksum, none named, a change while the write runs, a batch with one mismatch, a repeated batch request, the checksum of a caller on another machine before and after a private change. The race of two processes with one checksum joins `note-write-race.test.ts`.
- [ ] 3.3 `src/core/brain/notes/write-batch.ts`; the tools and their error codes.
- [ ] 3.4 `tests/verification/note-revision/`: replay of the kept traces, the property, the seeded faults as patches.
- [ ] 3.5 Tier 2 in `module.json`, the module catalogue and the contract page.

## 4. One field (line B)

- [ ] 4.1 `tests/core/frontmatter-edit.test.ts`: the property of the design, a type change alone, dates, lists, removal, removal of a commented field.
- [ ] 4.2 `tests/mcp/brain-update-append-note.test.ts`: `null` removes, reserved fields in any spelling, a creation refuses `null`.
- [ ] 4.3 `src/core/vault.ts`, `write-batch.ts`, `create-note.ts`, the argument parser of the tools. The recorded store `tests/contract/snapshots/store-golden.txt` stays equal.

## 5. Only the changed lines (line B)

- [ ] 5.1 `tests/core/brain/write-batch.test.ts`: the property of the design, both kinds of line ends, a byte-order mark, a plain page without a block. The two tests that expect one empty pair change; the one for a page with a leading blank line stays.
- [ ] 5.2 `write-batch.ts`, `src/core/vault.ts`.

## 6. Editing a part (line B, after 1 and 5)

- [ ] 6.1 `tests/core/brain/notes/section-edit.test.ts`: every mode, the pairs of the design, the property, the last and an empty section, counts of zero, one and three, overlap.
- [ ] 6.2 `tests/mcp/brain-update-append-note.test.ts`, `brain-write-batch.test.ts`, `note-write-reach.test.ts`: `edit` with `content`, a missing page, a checksum with an edit, equal answers for a caller on another machine.
- [ ] 6.3 `src/core/brain/notes/section-edit.ts`, `write-batch.ts`, the tools.

## 7. Locked pages (line C)

- [ ] 7.1 `tests/core/brain/notes/locked-page-writers.test.ts`: every writer of notes over one locked page; the forms of the mark; `locked: false`; a nested `locked`; pages below `Brain/`; a folder named `Brain` that is no brain.
- [ ] 7.2 `tests/mcp/note-lifecycle.test.ts`: delete, rename, move and archive of a page, rename and move of a folder, the preview included; a locked page that links to a renamed note; a withheld page.
- [ ] 7.3 `src/core/fs-atomic.ts`; the lifecycle, folder and revert operations; the archive of stale pages, the cleanup of a source, the retirement of a document, the removal of a pack, the view's topic folder and the export onto a file; the writers that go over many pages; the command line and the error codes of the tools; `locked` among the reserved fields.

## 8. Closing

- [ ] 8.1 `docs/mcp.md`, `docs/catalog/vault.json`, `docs/catalog/trust.json`, the contract page; the index stays inside its limit by shorter texts.
- [ ] 8.2 The surface snapshots, the boundary records, the package list and the bundle where they change.
- [ ] 8.3 `CHANGELOG.md` under Unreleased, with the two changes of behaviour: no empty block, and pages that carry `locked: true` already.
