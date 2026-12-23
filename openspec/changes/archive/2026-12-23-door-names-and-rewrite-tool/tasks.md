# Tasks

Read `docs/module-conventions.md` and this folder. One pull request; slices 1 and 2 can be prepared before the open changes merge.

## Rules

1. No behaviour changes. Failing test first. No existing case is removed or loosened.
2. Tests use temporary folders and synthetic trees.
3. A load point that gains a file stops the slice, and no pin is raised.
4. No generated file and no baseline is edited by hand.

## 1. The option (can start now)

Files: `scripts/relocate.ts`, `scripts/relocation/doors.ts`, `door-guards.ts`, `door-verify.ts`, `run.ts`, `types.ts` and new tests beside `tests/scripts/relocation-doors*.test.ts`. No open branch edits them.

- [x] 1.1 One failing case on a synthetic tree for each scenario of the option, the four guards included.
- [x] 1.2 The option. The present tests of `doors` pass unchanged.
- [x] 1.3 The maintenance of `allow`, `exceptions` and the catalogue row. Cases: the last importer of an exception leaves; the door's module is added; the order forbids it and the statement is kept.
- [x] 1.4 Two runs on the same tree give the same bytes.
- [x] 1.5 Measure the time of a run on the real tree and state it. A preview of the whole tree takes 21 to 48 seconds and up to 4.7 GB of memory; `verify-doors` on its result takes about 66 seconds and 1.5 GB.
- [x] 1.6 The guards `order` and `mock`, with each test, helper and script as a load point. Cases: two effects change places, a cycle entered at another member, a mock of the old path.
- [x] 1.7 A failed write names the files written; a repeated run finishes the lists.

## 2. The comparison (can start now)

- [x] 2.1 One failing case for each scenario of `verify-doors`, each with a wrong tree made by hand.
- [x] 2.2 The command, in files of its own that share with `doors` only the reading of what one file does as it loads.
- [x] 2.3 Name both commands in `CLAUDE.md` beside the present description of `doors`.
- [x] 2.4 Findings for the order of evaluation, a door that forwards a value as a type, an import attribute, a mock and a stale list, each with a wrong tree made by hand.
- [x] 2.5 Wrong trees whose harm hides: a default inside a parameter, a list a function hands out, a name that is bound again, a reader that loads later, two imports under way at once, a comment between braces. Each runs through both commands, beside a tree that passes.

## 3. Record checks (the vectors can start now, the rest waits)

- [x] 3.1 Vectors in a new test: body text, checksum, depth 64 and 65, blob references with a wrong size or a third key, labels of 200 and 201 characters, with a line break and blank. Run them against both copies.
- [x] 3.2 After the store changes are merged: the door exports the checks, `core/store/envelope.ts` takes them, its copies go.

## 4. Door names (waits for the open door and store changes)

- [x] 4.1 The paths door exports the four time functions. Pin the binding, the default clock and the result for an invalid date. Update the contract page.
- [x] 4.2 The 26 format names, declared in `src/core/store-engine/layout.ts`, in the engine's door. The surface test names each addition.
- [x] 4.3 The two test importers of `src/core/brain/index.ts` take the real files. The barrel itself is gone since.

## 5. Acceptance

- [x] 5.1 The raw comparison of loads reports no added file; the tests of both doors, the tests of the tool, type check, lint, format and `boundaries:check` pass.
- [x] 5.2 Archive this change in the same pull request.
