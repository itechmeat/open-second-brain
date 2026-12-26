# Tasks

Each check is written first and seen to fail. Every task names its owner in the table "Work by owner" of `design.md`.

## 1. One identity

- [x] 1.1 Checks: `tests/core/brain/intake/source-identity.test.ts` and `tests/core/brain/ingest/source-identity-law.test.ts`: the spellings, the verdict of trust, a link, an address, `//`, a page of an older spelling, both pages present, a withheld page under an older spelling, a distillation under two spellings, each on a file machine and a store machine; the property test with its planted fault and counters.
- [x] 1.2 `source-trust.ts`: `sourceIdentity`.
- [x] 1.3 `ingest.ts`, `distill-source.ts`: the identity and the older names, each candidate asked at reach before the first write.

## 2. The write session

- [x] 2.1 Checks: `tests/core/brain/write-session/source-page.test.ts`, `tests/mcp/brain-write-session.test.ts`, `tests/cli/brain-session.test.ts`: the scenarios, a merge, a missing operation, a page out of reach, the files loaded for an artifact of another kind.
- [x] 2.2 `ingest.ts`: `primarySourcePage`.
- [x] 2.3 `write-session/engine.ts`: the operation, asked at the submit and at the commit.
- [x] 2.4 The tool and the two commands look for the kind and hand it in.

## 3. The original date

- [x] 3.1 Checks: `tests/mcp/ingest-event-time.test.ts` and `tests/core/search/brain-store-dates.test.ts`: every malformed form with a comparison of all files, an ingest with, without and with another date, a date on an address, the windows of April and May 2023, a page without a date, an index brought up in place against one rebuilt.
- [x] 3.2 The argument and the refusal of the future.
- [x] 3.3 `ingest.ts`: `authored_at` and `valid_from`.
- [x] 3.4 `brain-store/ingest.ts`: the dates of a page one record keeps whole.

## 4. Coverage

- [x] 4.1 Checks: `tests/core/brain/distill/distill-source-coverage.test.ts` and the tests of the tool and the command: four and five of ten, a block defined twice, a block in a code fence, 51 uncited, no marks, an excerpt, an address, a source out of reach, a block and a quote in a private part at both reaches.
- [x] 4.2 `distill-source.ts`: the figure and the text of the quote check.
- [x] 4.3 The tool and the command: answer and success line.

## 5. The read count

- [x] 5.1 Checks: `tests/core/brain/ingest/ingest-read-count.test.ts`: 400 and 250, one below, one above, zero, both line ends, with and without a last line feed, an empty file, every source that cannot be counted, the batch plan after a refusal; the property test with its planted fault and counters.
- [x] 5.2 `source-read.ts`: the number of lines. `ingest.ts`: the check before the first write, and `source_lines_read`.
- [x] 5.3 The argument and the two codes.

## 6. Changed sources

- [x] 6.1 Checks: `tests/core/brain/source-staleness.test.ts` and the tests of the ingest, the command and the tool below local reach: every scenario, a page of another machine, a file over the limit, one without the right to read, no file changed by the sweep.
- [x] 6.2 `ingest.ts`: `source_content_hash` from the read of the archive step.
- [x] 6.3 `detectors/freshness.ts`: the findings and the numbers.

## 7. Forgetting

- [x] 7.1 Checks: `tests/core/brain/source-cleanup-identity.test.ts`: every spelling a page was written under against every one it is forgotten by, the manifest rows, an original, a page of two sources, an address, a source out of reach; the property test with its planted fault and counters.
- [x] 7.2 `source-cleanup.ts`: both sides reduced to the path they name.

## 8. Documents and generated files

- [x] 8.1 The sentence about text that only has to be found, with an example test that holds the documented way.
- [x] 8.2 `docs/mcp.md`, `docs/cli-reference.md`, `docs/how-it-works.md`, `docs/catalog/sources.json` within the limit of the index, `CHANGELOG.md` under Unreleased.
- [x] 8.3 The answers to a remote reader: rows for the changed tools in the generated tests.
- [x] 8.4 Regenerate the catalogue, the MCP surface, the golden store and the boundary records; the pins of loaded files unchanged or lower.
