# Tasks

One pull request. A failing test comes before the code it guards. No command, hook or tool loads another file, and no pin is raised.

## 1. Blank values (D1)

- [x] 1.1 Test first, `tests/cli/blank-flag-values.test.ts`: every value flag of the command table, `--flag=` and `--flag " "`, run through the program's own entry in one process: exit code 2, the name of the flag, no byte of the scratch brain changed; the closed list of marked flags. For each marked flag of the board first record what a blank does to an entry that has the field; the mark stays only where it does something.
- [x] 1.2 `src/cli/argparse.ts`: `blank` in `FlagSpec`, `BlankValueError`; `src/cli/brain.ts`: exit code 2 for it, and every other place that turns a `CliError` into an exit code.
- [x] 1.3 The marks: `src/cli/brain/verbs/writes.ts`, `sgrep.ts`, `board.ts`, `src/cli/search/verbs/query.ts`, `expand.ts`, `plan.ts`. The present tests of the two documented blanks stay unchanged.
- [x] 1.4 Test first, then the two readers of their own: `src/cli/discipline.ts`, `src/cli/brain/verbs/import-claude-memory.ts`.
- [x] 1.5 Present tests that expect another answer to a blank are changed one by one, and each is named in the pull request.
- [x] 1.6 Our own programs that start `o2b` with a value that may be empty leave the flag out then.
- [x] 1.7 The deliberate fault of the first two statements, each caught by 1.1.

## 2. The fixed core (D2)

- [x] 2.1 Test first, `tests/core/vault-scope-core.test.ts` and `tests/core/search/indexer.test.ts`: the scenarios, links of folders and of single pages, a chain of links, `.SSH`; the property over generated trees, links and lists.
- [x] 2.2 `src/core/brain/policy/vault-scope/defaults.ts`, `index.ts`, `index-admission.ts`; `src/core/search/walker.ts`.
- [x] 2.3 Test first, then `src/core/brain/notes/create-note.ts`: a target in the core through a link; and the apply of a note that was staged before.
- [x] 2.4 An index built before the change loses the pages, beside the present test of a changed exclusion.
- [x] 2.5 Test first through the page query and `o2b index`, then `src/core/vault.ts` and the callers that pass a skip list of their own.
- [x] 2.6 Test first, then the imports of a graph and of an OKF bundle, the plan of an ingest, the walk over the note folders in any case of a name, and the index of procedures.
- [x] 2.7 The two deliberate faults of the statement, each caught.

## 3. Folders that are no vault (D3)

- [x] 3.1 Test first, `tests/core/broad-root.test.ts`: the table for Linux, macOS and Windows with a given home; links; a path that does not exist; `/vault` and `/data` accepted.
- [x] 3.2 `src/core/paths/vault-pointer.ts` and its door.
- [x] 3.3 Test first, `tests/cli/broad-root.test.ts`: `init`, `vault profile create`, `brain source add`, `brain project link` for both of its folders, `brain init`, `setup`, `install`, `bootstrap`; nothing written; every other command with `--vault` goes on with one line of warning, on a machine whose store lies elsewhere included; the questions of the interactive setup; a vault that exists passes by each of its signs, a store outside it, a `Brain/` folder without a marker and a server entry with `--vault` included.
- [x] 3.4 `src/cli/helpers.ts`, `src/cli/brain/helpers.ts`, `src/cli/dispatch.ts`, `src/core/brain/portability/profiles.ts`, `pointer.ts`, the command that adds a source, and the commands that keep a vault for later: `brain init`, `setup`, `install`, `bootstrap`; the warning in the shared resolvers and in `mcp token mint`; `src/cli/install/init-interactive.ts`.
- [x] 3.5 Test first, then `src/core/brain/doctor/config-checks.ts`: `vault-root-broad`.
- [x] 3.6 Present tests that make their home folder the vault get a folder inside it.
- [x] 3.7 The deliberate fault of the statement, caught.

## 4. The owner's settings in the fold (D4)

- [x] 4.1 Test first, `tests/core/store/fold-settings-owner.test.ts`: every setting of the list but two; the property over orders of records, sets, seeds, unsets and entries.
- [x] 4.2 `src/core/store/constants.ts`, `src/core/store/fold-settings.ts`, `src/core/store/FORMAT.md`.
- [x] 4.3 The deliberate fault of the statement, caught.

## 5. Records and acceptance

- [x] 5.1 `docs/cli-reference.md` (blanks, the core, refused folders), `docs/board.md`, `docs/architecture.md`, the module pages of paths and policy; the present features in `docs/catalog/`, no new feature, `INDEX.md` within 22000 bytes.
- [x] 5.2 `CHANGELOG.md` under Unreleased, blanks first; the generated files.
- [x] 5.3 In a scratch home: each row of the table in the design's context, before and after. The load tests pass with their present pins.
