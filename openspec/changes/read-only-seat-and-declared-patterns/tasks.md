# Tasks

One pull request. A failing test comes before the code it guards. No present command, hook or tool loads another file, and no pin is raised.

## 1. Misspelled visibility keys (D1)

- [x] 1.1 Test first, `tests/core/misspelled-visibility-key.test.ts`: the table, letters beyond ASCII, a value in a list; the property over single edits, double edits and ordinary keys, `visiblty`, `visablity`, `vizability`, `visibles` and `visible` among them; a head inside the body.
- [x] 1.2 `src/core/paths/privacy-markers.ts` and its door; `editDistance` at the door of `src/core/text/`.
- [x] 1.3 Test first in the tests of the note writes, the write session and the page lint: the scenarios, a staged create, a batch that is refused as a whole, an update of a page that holds one.
- [x] 1.4 `src/core/brain/notes/create-note.ts`, `write-batch.ts`, the validation of the write session, `src/core/paths/policy-errors.ts`, `src/mcp/tool-error-codes.ts`, `src/core/upkeep/page-lint.ts`.
- [x] 1.5 The deliberate fault of the statement, caught.

## 2. A server that only reads (D2)

- [x] 2.1 Test first, `tests/mcp/read-only-server.test.ts` and `tests/cli/mcp-read-only.test.ts`: the scenarios over stdio; every declared call of the table against such a server with the bytes before and after, and every trigger of the refresh; the wording; the list of tools; a writer server under the variable; the answers of the board and the topics.
- [x] 2.2 `src/mcp/token-access.ts`, `src/mcp/server.ts`, `src/mcp/tool-error-codes.ts`.
- [x] 2.3 Test first, then `src/cli/dispatch.ts` (`resolveMcpLaunch`, the refresh, `tool-call`) and the registration of the flag; the surface of the commands.
- [x] 2.4 Test first in the tests of the shared process: two programs with different rights in one process; the network transport with a token that may write.
- [x] 2.5 The deliberate fault of the statement for each way in, caught.

## 3. A read-only install (D3, after 2.3)

- [x] 3.1 Test first, `tests/core/install/payload-host.test.ts`, `manifest.test.ts`: one entry; the field; a record of the present version; our own entry with the flag is known as ours.
- [x] 3.2 `src/core/install/types.ts`, `payload.ts`, `payload-host.ts`, `host-probe.ts`, `manifest.ts`, `json-merge.ts`, `grok-asset.ts`.
- [x] 3.3 Test first, `tests/core/install/read-only-seat.test.ts` and the tests of the adapters: for each program with a server entry a new seat, from two entries to one and back, check, update, uninstall, other entries byte for byte; the property over sequences.
- [x] 3.4 The adapters and `src/core/install/update.ts`.
- [x] 3.5 Test first, then `src/cli/install/install.ts`, `src/cli/setup.ts` and their registration: the two flags, both together refused, a program without a server entry, the plan.
- [x] 3.6 Test first in `tests/contract/owner-verbs.test.ts`, then `src/core/store/constants.ts`: `--allow-writes`.
- [x] 3.7 The deliberate fault of the statement, caught.

## 4. Declared patterns (D4 to D7)

- [x] 4.1 Test first, `tests/core/declared-patterns.test.ts`: the notation, each limit and reason, borders, several words, escapes, colour codes, placeholders, letters beyond the basic plane; the properties that only further words are hidden, that a row stored and then exported hides no less, and that what parsed still parses; the counted bound of the cost.
- [x] 4.2 `src/core/redactor.ts`: the reader of the list, the matcher, the step over a tree for an export and for a row, the position in place of a key with the shape of a credential.
- [x] 4.3 Test first, `tests/core/declared-patterns-damaged.test.ts`, then `src/core/config.ts`: the text of the key, which never throws.
- [x] 4.4 Test first, then `src/core/egress/guard.ts` and each of its callers: the required field, the numbered names of one command, the lines about entries left out and about names of fields; a decision answer that names a hidden option; the table of places.
- [x] 4.5 Test first, then the stores: parked results and their preview, stored payloads, continuity rows, the details of audit rows. A row with a declared word in each of its fields stays valid, names the same page and is written once when it comes again.
- [x] 4.6 Test first, then `src/cli/brain/verbs/redaction.ts` with its registration, and the entries of `OWNER_VERBS`.
- [x] 4.7 Test first, then the check of the doctor, at local and at remote reach.
- [x] 4.8 The deliberate faults of the statements, each caught.

## 5. Records and acceptance

- [x] 5.1 `docs/cli-reference.md`, `docs/mcp.md`, `docs/architecture.md`, `docs/updating.md`, the pages under `install/`; the present features in `docs/catalog/`, `INDEX.md` within 22000 bytes.
- [x] 5.2 `CHANGELOG.md` under Unreleased; the generated files.
- [x] 5.3 In a scratch home: each row of the table in the design's context, before and after; the checksums of the real configuration files before and after. The load tests pass with their present pins.
