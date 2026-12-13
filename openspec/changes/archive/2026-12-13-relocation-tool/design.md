# Design

## Context

Record changes in measured counts without treating them as failures.

1. `docs/module-conventions.md`, rules R1 to R5, is the contract of a relocation, and the vocabulary used here (unit, flat root, module, door, shim, import edge) is defined there. The exact form of a shim is rule R2: a first line `// relocation-shim: remove when <condition>`, then `export * from "<target>";`, then, only when the relocated file has a default export, `export { default } from "<target>";`, and nothing else.
2. `scripts/boundaries/graph.ts` exports `buildGraph(root)`, which returns the import edges of every `.ts` file under `src/` (`edges`) and of every `.ts` file under `hooks`, `plugins`, `scripts` and `tests` that imports a source file (`importerEdges`), with the five forms of an import edge and unresolved dynamic imports counted per file; `exactFileExists(root)` answers for a path by exact letter case. `scripts/boundaries/resolve.ts` resolves a specifier exactly as written, without adding an extension. `scripts/boundaries/units.ts` exports `unitOf` and the flat roots. Every path of these functions is relative to the repository root with forward slashes.
3. Today no `module.json` and no shim exists under `src/` (`git ls-files 'src/**/module.json' | wc -l` and `git grep -lE '^// relocation-shim:' -- src | wc -l` both print 0), so doors and shims are exercised on fixture trees only.
4. `git grep -lE 'import\.meta\.(url|dir|dirname|path|file|filename|resolve)\b|\b__dirname\b|\b__filename\b' -- src | wc -l` prints 20 today, and one file, `src/cli/main.ts`, tests `import.meta.main`. `src/cli/deps-bootstrap.ts` is started through a path built from segments at run time and carries no such mark.
5. `grep -rE 'mock\.module\(' tests | wc -l` prints 46 today. The first argument is a string literal, or an identifier bound in the same file by `const` to a string literal, or something computed.
6. `tests/helpers/boundaries-tree.ts` exports `writeBoundariesTree(root, files)`; `tests/helpers/temp-dir.ts` exports `tempDirs()`. `.gitattributes` checks every text file out with line feeds on every platform.
7. Generated outputs include `package-files.txt`, `docs/catalog/INDEX.md`, the mirrors listed by `scripts/sync-plugin-mirrors.ts` and `openclaw/index.js`. CI rebuilds the bundle from `src/openclaw/index.ts` and compares the bytes. Decision 6 lists the commands.

## Goals / Non-Goals

Each R3 step runs independently on one plan and resumes after interruption. Commands refuse excluded moves and overlapping plans, support a read-only preview and behave identically on Linux and Windows.

**Non-Goals:**

1. Relocating any file of the real tree.
2. Editing `module.json` files or the baseline of rule B1. The report lists every `module.json` that names a plan path; keeping declarations valid stays with the change that relocates.
3. Proving that no open pull request imports an old path (rule R3, third step). The tool checks the tree it is given.
4. Running the regeneration commands of Context item 7, the formatter or `git`. The report names the commands that are due.
5. Finding unknown computed entry paths beyond Decision 3.

## Decisions

### Decision 1. Files and command line

`scripts/relocate.ts` is the entry (it runs only under `if (import.meta.main)`), with helpers under `scripts/relocation/`; internal decomposition is free, every file stays under 700 lines, and nothing under `scripts/boundaries/` changes. Tests are `tests/scripts/relocation-*.test.ts`, several files sharing `tests/helpers/relocation-tree.ts`.

`bun scripts/relocate.ts <move|rewrite|remove|check> --plan <file> [--other <file>]... [--root <dir>] [--dry-run] [--json]`

The root defaults to the current directory. Exit 0 means success including a completed step, 1 means refusal or failed post-write verification, 2 means bad arguments or input. Validate all plans before writing. A refusal leaves the entire tree unchanged. A failed post-write check reports the writes already made.

Standard output is text or, with `--json`, one object. The exported command returns that same report. Report paths relative to the repository root with forward slashes. All lists are present even when empty, sorted by code unit order of strings or of the indicated fields from left to right.

| Key | Value |
| --- | --- |
| `command`, `dryRun` | command name and boolean, always true for `check` |
| `moves` | array of `{from,to,state}` before dispatch, state `null` on classification failure |
| `created`, `removed`, `edited` | two arrays of paths and one of `{path,replacements}` with counts, replacing a file with a shim counts once |
| `refusals` | array of `{from,code,detail}` objects with string fields, empty `from` for input errors, detail identifies the offending plan or paths |
| `importers` | for `check`, distinct `{from,importer}` path pairs of Decision 7, otherwise empty |
| `notes`, `followUp` | arrays of messages and distinct commands respectively |

On input error use `plan-invalid` for an unreadable or invalid plan and `usage` for invalid arguments, with empty result lists except `refusals`. On preflight refusal report no edits or follow-up commands.

### Decision 2. Plan and ordered classification

Each plan is a JSON object with only `until` (a nonblank single-line string) and `moves` (a nonempty array of objects with only `from` and `to`). Paths are nonempty repository-relative strings with forward slashes, without drive prefixes, backslashes, empty components, `.` or `..`. All endpoints within a plan are distinct. Any duplicate, including a self-move or any destination used as a source, is `plan-invalid` (exit 2).

Use exact directory entry spelling on every platform. A wrong-case source is absent. Never follow symlinks or overwrite a destination through a case alias. Treat a case-only destination collision as an obstruction. A shim candidate has a first line starting with `// relocation-shim:`. A plain source is a regular source file without that marker. Take the first matching row per move.

| Condition | State or refusal |
| --- | --- |
| Either path outside `src/`, lacking `.ts` or ending in `.d.ts` or `.test.ts` | `not-source` |
| Destination directly in `src/` or either L3 flat root | `target-invalid` |
| Source is a shim candidate | `moved` only for a plain destination and the exact Decision 4 shim for it, otherwise `shim` |
| Both absent | `missing` |
| Source absent, destination plain | `removed` |
| Plain source, regular destination with other bytes, including a shim | `occupied` |
| Plain source, destination absent or exactly the moved bytes of Decision 4 step 1 | `fresh` |
| Anything else, including directories, symlinks, destination aliases or absent source with a destination shim | `inconsistent` |

An obstructed path is neither absent nor a regular file. If computing moved bytes requires an unresolved relative specifier, refuse as `unresolved` with that specifier.

### Decision 3. Command dispatch and refusals

| State | `move` | `rewrite` | `remove` |
| --- | --- | --- | --- |
| `fresh` | validate and perform steps 1 to 4 | refuse `not-moved` | refuse `not-moved` |
| `moved` | complete steps 3 and 4, no change if complete | rewrite remaining importers | refuse `still-imported` or delete shim |
| `removed` | refuse `missing` even with a populated destination | no change | no change |

Check every move and report only its first refusal in classification, dispatch and then the order below. Overlap is a separate plan refusal. A fresh `move` uses these checks in order.

1. `door` for the root `index.ts` of a declared unit.
2. `entry` for `import.meta.main` in the syntax tree, a whole-path match in `package.json` or under `bin/` by Decision 4, or a protected path below.
3. `path-sensitive` for code using `import.meta.url`, `.dir`, `.dirname`, `.path`, `.file`, `.filename`, `.resolve`, `__dirname`, `__filename` or a nonliteral dynamic import. Ignore comments and string contents for code tests.
4. `unresolved` for a relative specifier reported as `unresolved` or `outside-repository` in `graph.errors`.

The exported `ENTRY_FILES` lists `src/cli/deps-bootstrap.ts`, launched by a computed path. Also protect `src/cli/stdout-guard.ts` as `entry`. The bootstrap imports it with `join(ROOT, "src", "cli", "stdout-guard.ts")`, invisible to the graph. Test both paths against the real tree.

### Decision 4. `move` (step one)

For fresh moves complete steps 1 and 2 in order across the plan before starting step 3. For both fresh and moved entries complete steps 3 and 4 even on a restart. Each completed edit is safe to repeat.

1. Write the destination before replacing the source. Adjust only relative import specifiers, resolving to the same files except that a target in the plan moves to its new path. Each starts with `./` or `../`, uses forward slashes and keeps its extension, including `.json` (`resolve.ts` resolves regular files outside the source graph). Preserve all other bytes including line endings until step 4.
2. Replace the old file with the exact R2 shim of Context item 1, using `until` verbatim, a relative specifier to `to`, double quotes and one LF after each line. Include line 3 for `export default` or an export specifier whose exported name is `default`.
3. Retarget every earlier shim pointing to `from` directly to `to` in both `export *` and the optional default re-export, preserving line 1 byte for byte (R4).
4. Replace non-import references to `from` with `to` in the set below. Never edit import specifiers in this pass. Ordinary importers keep their old edges until `rewrite`.

The reference set covers `package.json`, root Markdown except `CHANGELOG.md`, and text under `bin`, `scripts`, `hooks`, `plugins`, `docs`, `skills`, `install`, `tests`, `src`, `.github` and `openspec/specs`. Text means regular files containing valid UTF-8 without NUL bytes. Exclude:

- all shim candidates including new shims, `module.json`, the baseline, every `node_modules`, `tests/fixtures/released-stores`, `docs/brainstorm`, `docs/plans`, `docs/legacy-skills` and `openspec/changes`;
- `package-files.txt`, `openclaw/index.js`, `docs/catalog/INDEX.md`, `plugins/codex/skills`, `plugins/codex/.codexignore`, `plugins/codex/LICENSE`, `plugins/codex/README.md`, `plugins/codex/SECURITY.md` and `plugins/codex/hooks/hooks.json`.

Match a repository-relative path unless preceded by a letter, digit or one of `_./-`, or followed by a letter, digit, one of `_/-` or a dot followed by a letter or digit. In test `.ts` files also replace a relative first argument to `mock.module` resolving to the old path, at the string literal or the literal initializer of its same-file `const`.

List unreadable mock arguments by file and location in `notes`, along with every `module.json` naming a plan path (including M1 paths relative to `src/`). Declarations and B1 updates remain part of the relocation change.

### Decision 5. `rewrite` (step two)

Rewrite every specifier targeting a moved shim across both graph edge lists and all five forms. Skip shims. Decide per syntax node because `EdgeCollector` in `graph.ts` merges statements by file and target.

Use the destination module's door only when all conditions hold:

- The module is declared and the importer is under `src/` outside that module (D4).
- The statement is a static import or re-export with nonempty named bindings only, without default, namespace or star bindings.
- For each requested source name before local aliasing the door explicitly re-exports that same name unchanged from the destination. Under `verbatimModuleSyntax` in `tsconfig.json` a value binding requires a value re-export. A whole-statement or inline type-only binding accepts either form.

Otherwise use the new inner path, including for tests (D5). Record `inner edge kept` only for fallback edges from `src/` outside the declared destination module. B1 preserves the identity of an existing shim edge. After actual writes rebuild the graph. A remaining edge to a shim of this plan exits 1 with `still-imported` and the remaining paths. Skip this post-write check on dry runs.

### Decision 6. `remove` (step three) and regeneration

Refuse the entire removal as `still-imported` if either graph list targets a moved shim, naming all its importers in `detail`. Otherwise delete the moved shims. Checking open pull requests remains a separate R3 precondition.

For successful commands, including previews, report the following in `followUp` without executing them:

- `move` and `remove` list `bun run scripts/pack-manifest.ts --write`. Both `move` and `rewrite` list `bun run fmt`.
- For `move` list `bun run catalog:build` on edits under `docs/catalog/` and `bun run sync-plugin-mirrors` on edits under `skills/` or to `hooks/hooks.json`, root `README.md`, `SECURITY.md`, `LICENSE` or `.codexignore`.
- All three list `bunx bun@1.4.4 run build:openclaw` whenever any endpoint is reachable from `src/openclaw/index.ts` through source import edges in the input graph, including through shims.

### Decision 7. Overlap and `check`

Parse and validate every `--other` against the same plan schema first. Any failure exits 2 before overlap or writes. Classify each plan independently on the same tree for the same command. Exclude a successfully completed step (no pending edits) before comparing paths, even if endpoints coincide. A refused step does not count as completed.

For each remaining plan let the touched set contain every path the command would create, delete or edit. Refuse as `overlap` if the primary and another plan intersect in touched paths or in endpoints (all sources and destinations, including old against new). Include every shared path in `detail`. A refused plan contributes endpoints but no edits. Report each conflicting pair once with the first affected primary `from` in code unit order.

`check` is read-only `move` preflight with the Decision 1 report, including planned edits, refusals, follow-up and move overlap. It also projects rewrite importers from the input graph. For each fresh or moved source list each non-shim file targeting it in `edges` or `importerEdges` once, excluding files moving with it whose imports step 1 adjusts. Never dispatch `rewrite` or `remove` during preflight. A valid fresh plan exits 0 without `not-moved`.

### Decision 8. Idempotence, dry run and proof

1. Repeating a successful step exits 0 with no changes and a byte-identical tree.
2. With `--dry-run` only `dryRun` differs from a successful real report on the same input. Nothing is written.
3. Run `bun test tests/scripts/relocation-*.test.ts` against temporary trees. The cases in `tasks.md` pair accepted inputs with violations and assert refusals before writes.
4. On the real tree set the test timeout to `CLI_SPAWN_BUDGET_MS` from `tests/helpers/cli-timeout.ts`. Select the first eligible plain source in code unit order from a single graph pass for a fresh move to `src/core/relocation-dry-run/<name>`. Run `move` and `check` with `--dry-run`. Require exit 0, identical reference-set paths, sizes and modification times, no destination and exactly the projected importer pairs from that graph.

### Decision 9. Shared files, platforms, cost

1. `CLAUDE.md`: one paragraph appended to the section "Module conventions", saying that a relocation is carried out with `bun scripts/relocate.ts`, in three commands for the three steps of rule R3, and that the regeneration commands it prints are run afterwards. When the base branch changed that section meanwhile, the branch is rebased and the paragraph is appended again after the text that arrived; no other line of the section is edited.
2. No `package.json` script, no CI step, no pre-commit line, no entry in `docs/catalog/` (no command, tool, hook, skill or setting is added), no `docs/` page.
3. Windows: every path the tool compares or prints has forward slashes; a plan path is matched to the tree by exact string through the directory listing, never by asking the file system whether it exists; files are read and written as bytes, so a carriage return in a moved file survives.
4. Timing: `bun test tests/scripts/relocation-*.test.ts` runs within 10 seconds on Linux; the measured figure is recorded. If the Windows shards of the pull request report one of the new test files above 5000 milliseconds, that run is folded into `.github/windows-test-timings.json` with `.github/scripts/windows-timings.sh <run-id>`, after a rebase when the base branch changed that file, so that the entries of other changes are kept. The Linux timing file is not edited by hand.
5. No version bump, no release heading, and no line under `## [Unreleased]` of `CHANGELOG.md`: that section lists what a user of the product can observe.

## Risks / Trade-offs

1. Entry files and path-sensitive files are found by evidence in the text. The computed load of `src/cli/stdout-guard.ts` needs explicit protection. Other unknown computed paths can escape detection. The startup smoke test remains necessary.
2. A root-relative mention inside a string that is built from parts (`join("src", "core", ...)`) is not found. The report cannot list what it cannot see.
3. Excluding dated notes keeps history true and leaves old paths in them; the link check of the repository does not follow code paths, so nothing fails.
4. The overlap check is strict: two plans that edit the same document cannot run `move` in parallel. The price is an occasional sequencing of two relocations; the gain is no merge conflict that a program could have predicted.
5. Rewriting to the inner path when the door lacks a name keeps a tolerated edge alive. The report highlights outside source edges for later migration.
