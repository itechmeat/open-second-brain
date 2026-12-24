# Tasks for the portability module

Read `openspec/project.md`, `docs/module-conventions.md`, `docs/module-graduation.md`, `docs/module-catalogue.md`, then this change folder: `proposal.md`, `design.md`, `specs/portability-module/spec.md` and `review.md`. Work in order. Before each section, read the design decisions and spec requirements it names. Tick each box when its work is done, so an interrupted run resumes at the first open box. Check partial edits from an earlier attempt, keep what is right and finish the rest. If the design and the code disagree, stop at that task and report the exact difference.

## Environment and rules

1. Work only in this checkout. The move (part 1) is merged by `combined-relocation`, so the sections of Part 1 are historical admission checks and carry no move, plan or rewrite. Part 2 is the declaration pull request, on `refactor/portability-module` rebased on the merged base, and archives the change.
2. At the start of each part set `T="$(mktemp -d)"` and export it. Keep saved evidence and temporary copies under it, never in the checkout. Remove it at the end of the part. Part 2 rebuilds what it needs from part 1 (task 2.2).
3. Never read or write real user state. Tests get temporary directories from `tempDirs()` in `tests/helpers/temp-dir.ts`. Never stop a process you did not start. Do not commit, push or open a pull request.
4. English only. No exclamation marks. Write the product name as "Open Second Brain" in full. Keep every new source or test file below 700 lines.
5. Make known violations only in a fresh copy: `mkdir "$T/copy" && git ls-files -co --exclude-standard | tar -cf - -T - | tar -xf - -C "$T/copy" && ln -s "$PWD/node_modules" "$T/copy/node_modules"`. A copy has no `.git`, so run `bun run boundaries:check` there without `--base`, first on the unchanged copy. A control that needs the base runs in a detached worktree of the part's head: `git worktree add --detach "$T/head" HEAD`, with `node_modules` linked, removed by `git worktree remove --force "$T/head"` after the control. Remove the copy after each control. Never edit a tracked source, snapshot, fixture, baseline or exclusion to produce a failure, and never refresh a record after introducing a fault.
6. During a section, run only the tests it names. The whole gate runs once per part.
7. Measure only with the committed commands of `docs/module-graduation.md` (design "Measurement"). Never paste a program in their place.

## Part 1. The move (historical: admission checks only, no move, plan or rewrite)

### 0. Preconditions (design Context, "Template steps" and Decision 7)

- [x] ~~0.1 Run `bun install --frozen-lockfile`. Check the admission of design "Template steps": `combined-relocation`, the merged doors of policy, secret custody, decision model and claims, the rule lifecycle door and `rule-writer-inputs` are merged; `pilot-review` is merged (`docs/module-graduation.md` exists, and `bun run boundaries:measure -- --module core/brain/portability` and `bun run boundaries:catalogue` run); `cut-remaining-cycles` is merged through its pull request 4 (`bun test tests/core/architecture/module-cycles.test.ts` passes with `core/brain/portability` among the finished owners); both parts of `store-door` are merged (`src/core/store-engine/module.json` exists and the catalogue names the row `core/store-engine`); `bun run boundaries:check -- --base origin/main` passes; the catalogue row of `core/brain/portability` is `domain`, tier 1. Otherwise stop and report.~~ Struck: a step of the start of the work. The module is declared on `main`; no result of this step is recorded under this box.
- [x] ~~0.2 Run `bun run boundaries:measure -- --save "$T/base" --base origin/main`. Save the outputs of `bun run boundaries:measure -- --module core/brain/portability`, `bun run boundaries:report -- --json` and `bun run boundaries:cycles -- --json` under `$T/base/`. Compare the listing with design Context and Decision 3: `src/core/brain/portability/export.ts` is a measured file of the unit; the `exception` lines of the 17 files carry the M1 forms with the owners the catalogue plans; the only marker is the `shim` line of `src/core/brain/time.ts`, with no `later`, `host` or `inner` line; the only `carried` lines are the R4 entries of the time shim; no `incoming` line has the class `forbidden` or `reachable`. No declared module may hold an exception for a portability file. Report every difference from the projection.~~ Struck: a step of the start of the work. The module is declared on `main`; no result of this step is recorded under this box.
- [x] ~~0.3 Run `bun test tests/core/brain/portability tests/core/brain/export.test.ts tests/core/brain/pointer.test.ts tests/core/brain/recall-sources.test.ts tests/cli/brain-export.test.ts tests/cli/project-verb.test.ts tests/core/search/cross-vault.test.ts tests/mcp/wiring-tools.test.ts`. Record the pass counts.~~ Struck: a step of the start of the work. The module is declared on `main`; no result of this step is recorded under this box.
- [x] ~~0.4 The format capture already exists: the builder `tests/contract/portability-fixture.ts` and the eight files of `tests/fixtures/portability-formats/` were merged earlier. Reuse `tests/contract/portability-formats.test.ts` and its fixtures, verify their bytes against a fresh capture on this base in two copies with separate temporary roots (design Decision 7), and update the files only if the base changed. Stop and report any value that cannot be pinned.~~ Struck: a step of the start of the work. The module is declared on `main`; no result of this step is recorded under this box.

### 1. The move (historical)

- [x] 1.1 Nothing to do: `combined-relocation` moved `src/core/brain/export.ts` to `src/core/brain/portability/export.ts` without a shim. No plan, `relocate.ts` run, R5 reference update or record regeneration belongs to this change, and the old path is absent. Done: nothing was to be done.

## Part 2a. Portability seams (design "Scope corrections", Decisions 4, 5 and 6; pull request 4a)

- [x] 2a.1 Record the scope corrections in `design.md`, `tasks.md` and `proposal.md`, including the two pull requests, the vault map facts already lowered on the base, the stamp read lowered to `src/core/text/session-stamp.ts`, the load rule and its classes, the policy operations on the caller's value with every refusal kept inside the module (design Decision 6), the composer at the demand point, the exact notes names, and the rules door edge of `sources.ts` in the declaration part.
- [x] 2a.2 Apply Decision 4 explicit instants in the six portability files (`export.ts`, `bundle.ts`, `knowledge-pack.ts`, `okf.ts`, `page-contract.ts`, `preference-restore.ts`), importing `isoSecondAt` from `src/core/paths/index.ts`.
- [x] 2a.3 Lower `KNOWLEDGE_PACK_FIELD`, `STAMP_RE`, `KnowledgePackStamp` and `parseKnowledgePackStamp` unchanged into `src/core/text/session-stamp.ts`, export the three names from the text door, delete `src/core/rules/trust/pack-stamp-read.ts`, re-point `src/core/rules/preference.ts`, `src/core/brain/portability/pack-stamp.ts`, `okf.ts`, `knowledge-pack.ts` and `src/core/search/result-filters.ts`, and widen the text inventory in `tests/contract/kernel-doors.test.ts`.
- [x] 2a.4 Delete both vault map forwarders and point the policy settings names and both store-migration files at `src/core/paths/index.ts`.
- [x] 2a.5 Lower the session codec (`CODEC_VERSION`, `CODEC_ESC`, `CODEC_ESC_LITERAL`, `compress`, `expand`) unchanged into `src/core/text/plain-text.ts`, export it from the text door, delete `src/core/rules/lifecycle/session-codec.ts` and `src/core/brain/portability/codec.ts`, point the rules files, `cmdBrainCodec` and the tests at the text door, drop the five names from the rules door and its inventory test, and widen the text inventory; drop every kernel forward of `pointer.ts` and re-point its importers to the paths door; drop the `renderStub` forward in `graph.ts`. On the light rules door the five names leave the `facts` group of `src/core/rules/open.ts` and the group tables of the door test and the load test (task 2a.9). The rules door form of this task (a rules door import in `graph.ts`, `cmdBrainCodec` and `cmdVaultMap`) raised six routes and is not applied (evidence).
- [x] 2a.5b Moved to part 2b, task 3.4: `role-tokens.ts` is deleted there. It was not load-neutral on the base of part 2a (evidence).
- [x] 2a.6 Run the acceptance of part 2a and record the traced-load figures of the named routes and hooks before and after each slice. Any figure that rises undoes the slice edits.
- [x] 2a.7 Records: update the baseline and generated records for the deleted files, with no accept file: `boundaries/baseline/core/brain/portability.jsonl` (the only baseline file that changes), `package-files.txt`, both catalogue forms for the two undeclared rows, the importer counts of the time shim row in `docs/modules/forwarding-paths.md` (116 to 110 importers, 107 to 101 withheld on the notes base: the six files of task 2a.2 stopped importing it), the text and rules contract pages, and the OpenClaw bundle rebuilt with the pinned Bun.
- [x] 2a.8 State the rules door edit as a requirement of its own (`specs/rule-lifecycle-module/spec.md`) and the lowered names as a requirement of the text door (`specs/kernel-doors/spec.md`), both written as added requirements that hold before and after the light rules door; pin them in the rules door test and the kernel door test, and record in design "Seams part" what is derived again when the change is carried onto the light rules door.
- [x] 2a.9 Carry the part onto the light rules door. Resolve the four conflicts: `package-files.txt` from the HEAD side and then `bun run scripts/pack-manifest.ts --write`; both catalogue forms by `python3 -I scripts/catalogue/measure.py fill` and the rendered `Modules` table; `docs/modules/core/rules.md` and `tests/contract/rules-door.test.ts` in the light door's form with this part's intent. Remove the codec from the `facts` group by the door's own tables (`open.ts`, the two `GROUP_FILES`, the inventory). Read both sides of every file the light door also touched. Regenerate the records (`bun run boundaries:update -- --base HEAD`, the pack manifest, `bun run catalog:build`, `bun run sync-plugin-mirrors`; the OpenClaw bundle only if its rebuild differs). Re-measure the routes and hooks of `evidence.md` against that head, set the pins of the three route and hook tests to the measured figures, never above the head, and update this folder.
- [x] 2a.10 Stack the part on the second notes pull request. Take the names of both changes out of `src/core/rules/open.ts` and the group tables, and keep the additions of both in the text door and its inventory. Regenerate `package-files.txt`, the baseline, the catalogue and the plugin mirrors, rebuild the OpenClaw bundle in a clean copy, and take the importer counts of the time shim row from the register test. Trace the routes and hooks of `evidence.md` against that head, set the pins of the six route and hook tests to the measured figures, and state the resulting counts: 36 members of 13 files in `facts`, 307 members in all, and the owned route figures (`specs/rules-light-door/spec.md`).

## Part 2b. The declaration (design "Parts", Decisions 1, 3 and 5 to 8, "Level" and "Acceptance of part 2b")

### 2. Preconditions (design "Measurement")

- [x] 2.1 Save the comparison base, the listing and the traced figures of every owned route, of the hooks and of the shared routes on the declaration of notes, which holds the light doors of rules and claims.
- [x] 2.2 Verify the recorded files of `tests/fixtures/portability-formats/` on that base before any product edit. None changed.
- [x] 2.3 Dropped: no rewrite is due, because `combined-relocation` pointed every importer at `src/core/brain/portability/export.ts`.

### 3. Slice one: the ports (design Decision 6)

- [x] 3.1 Move the read side of the vault pointer and the profile registry into `src/core/paths/vault-pointer.ts`; `src/core/config.ts` and the writers take it from the paths door.
- [x] 3.2 Lower `LOCAL_ORIGIN` and `UNCONFIRMED_WINDOW_DAYS_DEFAULT` into `src/core/paths/policy-vocabulary.ts` and the prompt injection detector into `src/core/text/untrusted-source.ts`; the policy defaults and the context guard compose them.
- [x] 3.3 Give each function a port of the members it reads and check them first. `restorePreferences` checks before its `try`, so a missing reader never becomes the shipped window; the window it reads is checked as a positive whole number.
- [x] 3.4 Delete `role-tokens.ts`; the graph import and `vault map` take the reader from the rules handle.
- [x] 3.5 Add one composer per port to `src/cli/brain/helpers.ts`, and `sourceReadOperations` to `src/mcp/rule-claims-operations.ts`.
- [x] 3.6 One test per refusal: `tests/core/brain/portability/operations-required.test.ts` and `restore-policy-required.test.ts`.

### 4. Slice two: the door and the declaration (design Decisions 3 and 5)

- [x] 4.1 The door and the opener with its ten groups; `tests/helpers/portability-groups.ts`, `tests/contract/portability-door.test.ts` and `tests/contract/portability-loads.test.ts`.
- [x] 4.2 `module.json` with the `allow` and `exception` lines of the listing, which prints `level declared` and no marker.
- [x] 4.3 `tests/contract/portability-formats.test.ts` through the door and through the commands, and `tests/contract/portability-promises.test.ts` with promises 2 to 7.

### 5. Consumers (design Decision 6)

- [x] 5.1 Route the handlers of the 13 commands and 2 tools and the other importers through the groups. Two synchronous facades keep five recorded edges.
- [x] 5.2 Compensate the owned routes: the transcript reader of `brain export`, and the guard and the gates of `brain knowledge-pack`, load for the branch that uses them.
- [x] 5.3 `tests/cli/portability-door.test.ts` and `tests/mcp/portability-door.test.ts`: each result equals the door call, and each route is at its pin. `tests/contract/portability-door.test.ts`: each handler resolves no module file but the door.
- [x] 5.3b Keep the published call `createBrain(vault)` of `src/core/brain/sdk.ts` working (design Decision 6), with `tests/core/brain/sdk-published-call.test.ts`.
- [x] 5.4 Lower the pins of `tests/hooks/hook-load-pins.test.ts` to the measured figures.
- [x] 5.5 Teach the visibility, lane, content-class and egress censuses the new forms, each with its population unchanged.

### 6. Contract page (design Decision 7)

- [x] 6.1 Write `docs/modules/core/brain/portability.md` with its state and seven promises, and name the lowered facts on the pages of `core/paths`, `core/text` and `core/brain/policy`.

### 7. Records (design Decisions 1 and 8, "Level")

- [x] 7.1 Baseline, both catalogue forms, package list, feature catalogue, plugin mirrors and the OpenClaw bundle, each by its command (evidence, "Records of the declaration").

### 8. Known violations (design "Acceptance of part 2b")

- [x] 8.1 In a disposable copy, make the violations listed in the evidence, "Known violations". Each fails and names the intended fault, and the unchanged copy passes.
- [x] 8.2 In a detached worktree of the head, an exception in the form `the import is removed` gives M1 with the base, and the type-only import of the door in `src/core/rules/memory-pages.ts` fails the module cycle test, the listing and the comparison (evidence, "Known violations").

### 9. Gate

- [x] 9.1 The four surface checks, with no snapshot, exclusion or released store changed.
- [x] 9.2 Types, lint, format, paths, boundaries, catalogue, package, mirrors, version, link and scan checks.
- [x] 9.3 The Python plugin tests with this checkout's `scripts/` first on `PATH`.
- [x] 9.4 `openspec validate portability-module --strict`, and the whole suite.

## Workflow follow-up

- After the changes this one builds on are archived, run `openspec archive portability-module --yes` and `openspec validate portability-module --type spec --strict`.
- After CI, if a new test file takes more than 5000 milliseconds on a platform, run `.github/scripts/<linux|windows>-timings.sh <run-id>` (`linux-timings.sh` or `windows-timings.sh`; `test-timings.sh` is the generic script) for that platform and commit the run file it writes under `.github/test-timings/linux/` or `.github/test-timings/windows/`. Never edit the starting maps.
- No version bump, release heading or changelog line is due.
