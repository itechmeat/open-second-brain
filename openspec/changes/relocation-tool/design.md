# Design

## Context

Facts about the tree this change is written against. A count goes stale; it is given with the command that produces it, and one that has drifted is re-measured and recorded, never a reason to stop (see `tasks.md`).

1. `docs/module-conventions.md`, rules R1 to R5, is the contract of a relocation, and the vocabulary used here (unit, flat root, module, door, shim, import edge) is defined there. The exact form of a shim is rule R2: a first line `// relocation-shim: remove when <condition>`, then `export * from "<target>";`, then, only when the relocated file has a default export, `export { default } from "<target>";`, and nothing else.
2. `scripts/boundaries/graph.ts` exports `buildGraph(root)`, which returns the import edges of every `.ts` file under `src/` (`edges`) and of every `.ts` file under `hooks`, `plugins`, `scripts` and `tests` that imports a source file (`importerEdges`), with the five forms of an import edge and unresolved dynamic imports counted per file; `exactFileExists(root)` answers for a path by exact letter case. `scripts/boundaries/resolve.ts` resolves a specifier exactly as written, without adding an extension. `scripts/boundaries/units.ts` exports `unitOf` and the flat roots. Every path of these functions is relative to the repository root with forward slashes.
3. Today no `module.json` and no shim exists under `src/` (`git ls-files 'src/**/module.json' | wc -l` and `git grep -lE '^// relocation-shim:' -- src | wc -l` both print 0), so doors and shims are exercised on fixture trees only.
4. `git grep -lE 'import\.meta\.(url|dir|dirname|path|file|filename|resolve)\b|\b__dirname\b|\b__filename\b' -- src | wc -l` prints 20 today, and one file, `src/cli/main.ts`, tests `import.meta.main`. `src/cli/deps-bootstrap.ts` is started through a path built from segments at run time and carries no such mark.
5. `grep -rE 'mock\.module\(' tests | wc -l` prints 46 today. The first argument is a string literal, or an identifier bound in the same file by `const` to a string literal, or something computed.
6. `tests/helpers/boundaries-tree.ts` exports `writeBoundariesTree(root, files)`; `tests/helpers/temp-dir.ts` exports `tempDirs()`. `.gitattributes` checks every text file out with line feeds on every platform.
7. Three files that list paths are generated: `package-files.txt` (`bun run scripts/pack-manifest.ts --write`), `docs/catalog/INDEX.md` (`bun run catalog:build`) and the copies under `plugins/codex/` (`bun run sync-plugin-mirrors`).

## Goals / Non-Goals

**Goals:** the three steps of rule R3 as three commands on one plan; a refusal for everything the procedure excludes; idempotence and completion of an interrupted step; an overlap check between plans; a dry run that writes nothing; the same result on Linux and Windows.

**Non-Goals:**

1. Relocating any file of the real tree.
2. Editing `module.json` files or the baseline of rule B1. The report lists every `module.json` that names a plan path; keeping declarations valid stays with the change that relocates.
3. Proving that no open pull request imports an old path (rule R3, third step). The tool checks the tree it is given.
4. Running the regeneration commands of Context item 7, the formatter or `git`. The report names the commands that are due.
5. Finding an entry file that is started through a path computed at run time and is not on the list of Decision 3.

## Decisions

### Decision 1. Files and command line

`scripts/relocate.ts` is the entry (it runs only under `if (import.meta.main)`), with helpers under `scripts/relocation/`; internal decomposition is free, every file stays under 700 lines, and nothing under `scripts/boundaries/` changes. Tests are `tests/scripts/relocation-*.test.ts`, several files sharing `tests/helpers/relocation-tree.ts`.

`bun scripts/relocate.ts <move|rewrite|remove|check> --plan <file> [--other <file>]... [--root <dir>] [--dry-run] [--json]`

`--root` defaults to the current directory. Exit code 0: done, or nothing to do. Exit code 1: refused; nothing was written. Exit code 2: wrong arguments or a plan that does not parse. The report goes to standard output, as text or, with `--json`, as one JSON object with the keys `command`, `dryRun`, `moves` (each with its state before the run), `created`, `removed`, `edited` (path and number of replacements), `refusals` (each `{ from, code, detail }`), `notes` and `followUp`; every list is sorted by code unit order. The exported function behind each command returns the same object, so tests need no process start except one case that proves the exit codes.

### Decision 2. The plan

A JSON object with exactly two keys: `until`, a nonempty string that becomes the condition in the first line of every shim, and `moves`, a nonempty array of `{ "from": "<path>", "to": "<path>" }`. Paths are relative to the repository root with forward slashes; a backslash, a leading `./`, a `..` component, an unknown key, a `from` or `to` named twice, and a `to` that is the `from` of another move are refused with exit code 2 (`plan-invalid`).

Each move is in one of three states, decided from the tree:

| State | Old path | New path |
| --- | --- | --- |
| fresh | a source file that is not a shim | absent, or already holding exactly the content the move would write |
| moved | the exact shim of Decision 4 for this move | a source file |
| removed | absent | a source file |

Any other combination is refused as `inconsistent`.

### Decision 3. Refusals

The whole plan is validated before the first write; one refusal refuses the plan. Codes are fixed strings:

| Code | A move is refused when |
| --- | --- |
| `missing` | fresh, and `from` does not exist; a name that differs only by letter case does not exist |
| `not-source` | `from` or `to` is not a `.ts` file under `src/`, or ends in `.d.ts` or `.test.ts` |
| `target-invalid` | `to` lies directly in `src/` or directly in a flat root (rules L3 and L4) |
| `occupied` | fresh, and `to` exists with other content |
| `door` | `from` is the `index.ts` in a unit root that holds a `module.json` |
| `entry` | `from` tests `import.meta.main`, or its path is written in `package.json` or in a file under `bin/`, or it is on the list `ENTRY_FILES` |
| `path-sensitive` | `from` uses `import.meta.url`, `.dir`, `.dirname`, `.path`, `.file`, `.filename` or `.resolve`, or `__dirname` or `__filename`, as code and not inside a comment or a string, or holds a dynamic `import()` whose argument is not a string literal |
| `shim` | `from` is a shim and the move is not in state moved |
| `inconsistent` | the state table of Decision 2 has no row for it |
| `overlap` | Decision 7 |
| `not-moved` | the command is `rewrite` or `remove` and the move is fresh |
| `still-imported` | the command is `remove` and an import edge still targets the shim; `detail` lists the importers |

`ENTRY_FILES` is an exported constant with one entry today, `src/cli/deps-bootstrap.ts`, and a reason beside it. A test fails when a listed path does not exist in the real tree.

### Decision 4. `move` (step one)

For every fresh move, in an order that leaves a re-runnable tree at every interruption (the new file is written before the old one is replaced):

1. The new path receives the bytes of the old file with only its relative specifiers changed: each resolves to the same file as before, and a specifier whose target is itself moved by this plan resolves to that target's new path. A rewritten specifier is relative, starts with `./` or `../`, uses forward slashes and keeps the `.ts` extension. Nothing else in the file changes, line endings included.
2. The old path receives the shim, written with line feeds, whose target is the relative specifier from the old path to the new one, with the third line exactly when the file has a default export (`export default`, or an export specifier named `default`).
3. An existing shim whose target is `from` is retargeted to `to` (rule R4), keeping its first line.
4. References that are not imports are updated in the reference set: `package.json`, the Markdown files in the repository root other than `CHANGELOG.md`, and every text file under `bin`, `scripts`, `hooks`, `plugins`, `docs`, `skills`, `install`, `tests`, `src`, `.github` and `openspec/specs`. Excluded as history or generated: `docs/brainstorm`, `docs/plans`, `docs/legacy-skills`, `docs/catalog/INDEX.md`, `plugins/codex/skills`, the generated files directly in `plugins/codex` and in `plugins/codex/hooks`, `package-files.txt`, and every `node_modules`. Two forms are rewritten:
   - the old path relative to the repository root as text, where the character before it is not a letter, a digit or one of `_`, `.`, `/`, `-`, and the text after it does not continue the path (a letter, a digit, `_`, `/`, `-`, or a `.` followed by a letter or a digit);
   - in a `.ts` file under `tests/`, the first argument of a `mock.module(...)` call that resolves, relative to that file, to the old path: a string literal, or the string literal initialiser of a `const` of the same file. It becomes the relative specifier of the new path.
5. Import edges that target the old path are not touched: no import, re-export or dynamic import outside the moved files changes.

`notes` lists every `mock.module` call under `tests/` whose first argument the tool could not read as a string, and every `module.json` that names a plan path. `followUp` lists `bun run scripts/pack-manifest.ts --write` always, `bun run catalog:build` when a file under `docs/catalog` was edited, `bun run sync-plugin-mirrors` when a file under `skills` or `hooks/hooks.json` or the root `README.md`, `SECURITY.md` or `LICENSE` was edited, and `bun run fmt`.

### Decision 5. `rewrite` (step two)

Every import edge that targets the old path of a moved move, in `src/` and in the importer roots, in each of the five forms, is rewritten:

1. to the door of the module that holds the new path, when that module is declared, the importer lies outside it and under `src/`, the import is a static `import` or `export` with named bindings, and the door re-exports every one of those names from the relocated file under the same name;
2. otherwise to the new path. `notes` then lists the edge as `inner edge kept` when the new path lies in a declared module and the importer outside it. Rule B1 counts an import rewritten from a shim to its target as the same edge, so this is always permitted.

Shims are not importers and are not rewritten. After the writes the graph is built again; an edge that still targets the old path is a failure of the tool and exits with code 1.

### Decision 6. `remove` (step three)

A moved move whose old path no import edge targets has its shim deleted. With any such edge left the plan is refused as `still-imported` and nothing is deleted.

### Decision 7. Overlap, and `check`

`--other` names plans of relocations that run in parallel. For the command being run, the tool computes for each plan the set of paths that command would create, delete or edit on the given tree. The plan is refused as `overlap`, with the shared paths in `detail`, when its set meets the set of another plan, or when the two plans share a `from` or a `to`. A plan whose step is already applied touches nothing and overlaps nothing. `check` validates the plan for all three commands without writing and reports the refusals of each.

### Decision 8. Idempotence, dry run and proof

1. A command run a second time on its own result reports no change and exits with code 0, and the tree is byte for byte the same.
2. With `--dry-run` the report equals the report of the real run on the same tree, apart from `dryRun`, and nothing is written.
3. The tests (cases as tables in `tasks.md` by requirement) cover: each row of Decision 3 with a tree that triggers it and a neighbouring tree that does not; the exact bytes of a shim with and without a default export; specifier adjustment for a file that moves up, down and together with a file it imports; both reference forms with a match and a near miss (a longer path that starts with the old one, the old path preceded by another path component, an excluded directory); the five import forms in `rewrite`; the door and the inner path; `remove` with and without a remaining importer; overlap in each of its three forms; a step interrupted after the new file was written; and a plan that differs from the disk by letter case.
4. On the real tree, one test picks at run time the first source file, in code unit order, that Decision 3 does not refuse, plans its move to `src/core/relocation-dry-run/<name>`, and runs `move` and `check` with `--dry-run`. It asserts that a listing of every file of the reference set with its size and modification time is equal before and after, that the new path does not exist, and that the importers the report of `check` names for `rewrite` equal the files with an edge to that path in `buildGraph` of the tree.

### Decision 9. Shared files, platforms, cost

1. `CLAUDE.md`: one paragraph appended to the section "Module conventions", saying that a relocation is carried out with `bun scripts/relocate.ts`, in three commands for the three steps of rule R3, and that the regeneration commands it prints are run afterwards. When the base branch changed that section meanwhile, the branch is rebased and the paragraph is appended again after the text that arrived; no other line of the section is edited.
2. No `package.json` script, no CI step, no pre-commit line, no entry in `docs/catalog/` (no command, tool, hook, skill or setting is added), no `docs/` page.
3. Windows: every path the tool compares or prints has forward slashes; a plan path is matched to the tree by exact string through the directory listing, never by asking the file system whether it exists; files are read and written as bytes, so a carriage return in a moved file survives.
4. Timing: `bun test tests/scripts/relocation-*.test.ts` runs within 10 seconds on Linux; the measured figure is recorded. If the Windows shards of the pull request report one of the new test files above 5000 milliseconds, that run is folded into `.github/windows-test-timings.json` with `.github/scripts/windows-timings.sh <run-id>`, after a rebase when the base branch changed that file, so that the entries of other changes are kept. The Linux timing file is not edited by hand.
5. No version bump, no release heading, and no line under `## [Unreleased]` of `CHANGELOG.md`: that section lists what a user of the product can observe.

## Risks / Trade-offs

1. Entry files and path-sensitive files are found by evidence in the text. A file that is run through a computed path and is not in `ENTRY_FILES` is relocated like any other; the start-up smoke test of the suite and review are the remaining guards.
2. A root-relative mention inside a string that is built from parts (`join("src", "core", ...)`) is not found. The report cannot list what it cannot see.
3. Excluding dated notes keeps history true and leaves old paths in them; the link check of the repository does not follow code paths, so nothing fails.
4. The overlap check is strict: two plans that edit the same document cannot run `move` in parallel. The price is an occasional sequencing of two relocations; the gain is no merge conflict that a program could have predicted.
5. Rewriting to the inner path when the door lacks a name keeps a tolerated edge alive. It is listed in `notes`, so the count of such edges is visible in every step-two pull request.
