# Design

## Context

Facts about the tree this change is written against. A number given here was measured on the day this design was written and is marked "today"; each has the command that produces it. A number that has drifted is measured again and recorded, old and new; it is never a reason to stop (see `tasks.md`).

1. `docs/module-conventions.md` is the binding source of every term used here: import edge, unit, flat root, entry unit, baseline, the rule ids and the two shapes rule B1 gives a baseline entry. Where this design and that document disagree, the document wins and the disagreement is recorded in the summary.
2. `scripts/module-boundaries.ts` exports `runModuleBoundaries({ root, argv, stdout, stderr })` and has one form, `--report` with an optional `--json`. It builds the graph once with `buildGraph(root)` and reports with `EMPTY_POLICY`. Exit codes: 0, 1 for extraction errors, 2 for arguments it does not understand.
3. `collectBreaches(graph, policy)` in `scripts/boundaries/breaches.ts` returns one record per breach of L1, L4, L5, D2, Y2, C2 and C3, sorted by rule, file, shape (`count` before `edge`), source target before external target, and target, all in code unit order (`compareCodeUnits`). A record is `{ form: "edge", rule, file, target, external }` or `{ form: "count", rule, file, count }`. `partitionUnit(breach, graph)` in `scripts/boundaries/units.ts` returns the unit a record is filed under.
4. `BoundaryPolicy` is `{ hostPaths, shims }`. `hostPaths` lists paths under `src/core` that are host code: a file, or a directory with a trailing `/` that covers everything below it. C2 and C3 records are produced only for files under `src/core` that are not host.
5. `docs/module-catalogue.json` is an object with one key, `modules`, an array in the planned order. Each module has `name`, `layer` (`kernel`, `storage`, `domain`, `host` or `composition`), `tier`, `units` (names of the existing units that feed it whole), `groups` (patterns over files that lie directly in a flat root, written relative to `src/`, for example `core/brain/session-*.ts`; the only wildcard is `*`, which matches any run of characters inside one file name), `hypothesis`, `allow` and sometimes `intended`. A flat-root file belongs to the first module in array order one of whose patterns matches it. Seven modules have the layer `host` today.
6. Today, `bun run boundaries:report -- --json` gives under `breaches`, with the empty policy: L1 17, L4 389, L5 0, D2 4, Y2 37, C2 100, C3 23. With the host paths of Decision 3 a prototype gave C2 73 and C3 12, 532 records in all, filed under 31 units, the largest being `core/brain` with 362 and `core` with 48. The report takes about 3.2 seconds on Linux; it parses 1975 source files and 3228 importer files.
7. The repository formats `**/*.{ts,js,json}` with `bun run fmt:check`. Files that end in `.jsonl` or `.txt` are not matched. `.gitattributes` checks every text file out with line feeds on every platform.
8. The job `validate-static` of `.github/workflows/ci.yml` checks the repository out with the default depth of one commit and runs its static checks as steps of one `parallel:` group; "Broken-link ratchet" is one of them. For a pull request the checked-out commit is the merge of the pull request into its base, whose first parent is the tip of the base; for a push to `main` the first parent is the commit `main` pointed at before.
9. `.githooks/pre-commit` runs `fmt:check`, `sync-plugin-mirrors:check`, `catalog:check` and `lint`, in that order, each as a block that prints what failed and how to repair it.
10. `tests/helpers/boundaries-tree.ts` exports `writeBoundariesTree(root, files)` and `BOUNDARIES_TEMP_PREFIX`; `tests/helpers/temp-dir.ts` exports `tempDirs()`. The existing tests of the program read the real tree in exactly one case, in `tests/scripts/boundaries-report.test.ts`.
11. `package.json` `scripts` holds `"boundaries:report": "bun run scripts/module-boundaries.ts --report"` directly after `"link-ratchet:check"`.
12. Archiving `module-graph-report` establishes `openspec/specs/module-boundaries/spec.md`. Its original CI prohibition and fixed report schema conflict with the gate. The `module-boundaries` delta here limits the exit rules to the report and versions its schema. The separate delta in `declared-modules` permits reading placed declarations.

## Goals / Non-Goals

**Goals:**

1. A breach of an enforced rule that the baseline does not record fails the gate, by name.
2. The baseline never holds more than the tree needs: an entry without its breach fails the gate.
3. The baseline never grows: with a base, an entry the base lacks fails the gate, apart from the first recording of a rule and from an entry that follows a moved file.
4. The first recording of a rule happens once and cannot be repeated.
5. The data is merge-friendly: a removal is one deleted line, and every conflict has one mechanical resolution.
6. The same bytes and the same verdict on Linux and on Windows.

**Non-Goals:**

1. Reading the content of a `module.json`, the door, declaration, layer and shim rules: the change `declared-modules`.
2. Cycles and the cut list: the change `cycle-report`.
3. Gating cycles, new dependencies between units, or any rule the conventions do not bind all code by.
4. Any change under `src/` or to `docs/module-conventions.md` and `docs/module-catalogue.json`.
5. Proving on the base tree that a recorded breach existed there: the comparison with the base reads the baseline and the path list of the base, never its sources.

## One pull request, three changes

Three changes are implemented in this order on the branch `chore/module-boundaries-gate` and merged as one pull request: `boundaries-gate`, `declared-modules`, `cycle-report`. Each is implemented, committed and archived before the next begins. The branch is pushed and the pull request opened once, by the last task of `cycle-report`; the procedure after CI lives in the `tasks.md` of `cycle-report` and covers the test files of all three.

What is shared, said here once; the two later designs refer to this section.

| Shared thing | Created by | Extended by |
| --- | --- | --- |
| `scripts/module-boundaries.ts`: the forms and their arguments | exists; this change adds `--check`, `--update`, `--base` | `cycle-report` adds `--cycles` |
| The findings of `--check` (Decision 5) and the work of `--update` (Decision 6) | this change | each later change adds findings of its own to the same run and the same output; neither adds a CI step, a hook line or a second gate command |
| `boundaries/recorded.txt` (Decision 1) | this change, with `rule` lines | `declared-modules` adds `module` and `shim` lines, `cycle-report` the line `cuts` |
| `boundaries/baseline/` (Decision 2) | this change | `declared-modules` adds entries of rules D1 and R4; the format does not change |
| The base (Decision 4) and the successor relation (Decision 7) | this change | `declared-modules` adds shim and door successors and reads single files of the base; `cycle-report` reads one more file of the base |
| The policy (Decision 3) | this change, `hostPaths` from the catalogue | `declared-modules` fills `shims` and takes the host decision of a declared unit from its declaration |
| The report (Decision 8) | exists; this change adds `policy` and `baseline` | each later change adds one key and raises `schema` by one |
| The section "Module conventions" of `CLAUDE.md` (Decision 9) | this change rewrites it | each later change appends one paragraph |
| `package.json` `scripts` | this change adds two lines | `cycle-report` adds one |

Types. The types the earlier change fixed do not change: `ImportEdge`, `StaticRuleId`, the two shapes of `Breach`, `BoundaryPolicy`, `partitionUnit`, the three edge sets and `unitOf`. A baseline entry is a `Breach`. New code lives in new files under `scripts/boundaries/`, one concern per file, each below 700 lines; their names and their inner structure are left to the implementation, with one constraint: a later change adds its rule in files of its own and touches a file of an earlier change only to register that rule in the run.

## Decisions

### Decision 1. The record of recording moments

`boundaries/recorded.txt` is a text file with one line per recording moment that has happened. This change defines one kind of line, `rule <id>`, for example `rule Y2`. A line `rule <id>` says: the first recording of that rule has been made, and no entry of that rule is ever added again.

The file is written with the lines sorted in code unit order, each once, each ended by a line feed, and nothing else: no empty line and no comment. The rules this change enforces and records are C2, C3, D2, L1, L4, L5 and Y2; they are called the enforced rules below. A rule has a line also when the tree holds no breach of it.

### Decision 2. The baseline files

The entries filed under one unit are the lines of `boundaries/baseline/<unit>.jsonl`, where `<unit>` is the name of the unit with its forward slashes as directories: `boundaries/baseline/cli.jsonl`, `boundaries/baseline/core.jsonl` (the flat root `core`), `boundaries/baseline/core/brain.jsonl` (the flat root `core/brain`), `boundaries/baseline/core/brain/doctor.jsonl`. Derive the unit of any stored entry from paths alone, including entries read from the base. A pure helper returns `unitOf(file)` for a file under `src/`. For an importer outside `src/` it returns `unitOf(target)` only for a non-external edge to a target under `src/`. Otherwise it returns `null`. A null result, including `src/x.ts`, means `malformed`. Never pass an outside path to `unitOf`. Reserve `partitionUnit` for live records because `scripts/boundaries/units.ts` looks up importer targets in `graph.files` and throws after deletion.

Recognise baseline filenames by L3 syntax alone. The valid relative paths are `<entry>.jsonl`, `core.jsonl`, `core/<name>.jsonl`, `core/brain.jsonl` and `core/brain/<name>.jsonl`. An entry unit excludes `core` and the middle form under `core` excludes `brain`. Each placeholder is one nonempty path component other than `.` or `..`. Compare each spelling returned by `readdirSync` to the path derived from each entry, including directory case. Never consult `graph.units` for this check. A correctly filed entry for a vanished unit is stale.

Each line is one entry, written as a JSON object with exactly these keys in this order and no white space:

| Shape | Line |
| --- | --- |
| an edge to a source file | `{"rule":"Y2","file":"src/cli/a.ts","target":"src/mcp/b.ts"}` |
| an edge to an external target | `{"rule":"C3","file":"src/core/x/a.ts","external":"node:child_process"}` |
| a count | `{"rule":"L4","file":"src/core/a.ts","count":1}` |

L1, L4 and L5 take counts, D2 takes source or external edges, Y2 takes source edges, and C2 and C3 take counts or external edges. D1 and R4 add only source edges in `declared-modules`.

The identity of an entry is its rule, its file and, for an edge, its target with the distinction between a source and an external target; a count is no part of the identity. The lines of a file are in the order of `collectBreaches` (Context item 3), each identity once, each line ended by a line feed. A file exists only while it holds at least one line. `count` is a positive integer.

For every file under `boundaries/`, reject bare `\r`, normalise each `\r\n` to `\n` and compare the resulting bytes with the canonical serialization at the derived path. Always write LF, including the final line feed.

### Decision 3. Host code comes from the catalogue

The policy of every form of the program, `--report` included, is built from `docs/module-catalogue.json` of the tree it runs on:

1. For every module whose `layer` is `host`, include `src/<module.name>/` and every `src/<unit>/` from `module.units`, even before the planned directory exists. The catalogue lists `core/machine`, `core/project-history`, `core/pages` and `core/serving` without their own names in `units`.
2. Every file of the tree that lies directly in a flat root and whose first matching module (Context item 5) has the layer `host` is a host path.

Sort and deduplicate `hostPaths`. All forms require a JSON object with a `modules` array. Every row must be an object with a nonempty string `name`, a `layer` from Context item 5, a numeric `tier` of 0, 1 or 2 and arrays of nonempty strings for `units`, `groups` and `allow`. Empty arrays are valid. A missing file, invalid JSON or any failure of these checks gives `error` and exit 1. The report prints no report and the update writes nothing.

Consequences that are part of the contract. A catalogue change that makes code host removes C2 and C3 breaches, and their entries become stale. A catalogue change that makes host code portable creates breaches that have no entry and can get none: the uses are removed first, in the same or an earlier change. This is the default for undeclared code. A valid declaration takes precedence under `declared-modules` Decision 9.

### Decision 4. The base

`--base <ref>` names a git revision of the repository the program runs in. From it the program reads, without changing the working tree or the index:

1. the list of every path of that revision (the base inventory);
2. the text of `boundaries/recorded.txt` and of every file under `boundaries/baseline/`, where they exist.

A ref that git cannot resolve, or a root that is no git work tree, is a usage error: one line on stderr and exit code 2. It is never treated as "no base". Git is started with an argument list, never through a shell. How the program reads the revision is left to the implementation; the tests reach the same code with two directories written by the test, one as the base and one as the tree, and one case uses a temporary git repository to prove the reading of a ref.

Without `--base` the findings of class `grown` are not produced and `--update` records no successor entry (Decisions 5 to 7). CI and the hook always pass it (Decision 9).

### Decision 5. The gate

`bun run scripts/module-boundaries.ts --check [--base <ref>]` builds the graph and the policy once, reads the files under `boundaries/` and prints its findings. A finding is one line on stderr:

```
<class> <rule id, or - when the finding has none> <path>[ -> <target>]: <detail>
```

The lines are sorted in code unit order. The last line, on stdout, is `boundaries: ok` or `boundaries: <n> findings`. Exit code 0 with no finding, 1 with any, 2 for a usage error. The wording of `<detail>` is left to the implementation; the class, the rule id and the paths are fixed.

| Class | Raised when |
| --- | --- |
| `error` | the graph holds an extraction error (an unresolved relative specifier, one that leaves the repository, a file directly in `src/`), or the catalogue cannot be read (Decision 3) |
| `unrecorded` | an enforced rule has no line in `boundaries/recorded.txt`, the missing file included |
| `malformed` | a file under `boundaries/` is not in canonical form (Decision 2): a line that is no entry of the three shapes, an unknown or repeated key, an unsupported rule or rule and shape combination, a repeated identity, lines out of order, an entry in the file of another unit, an empty file, a missing final line feed, a path outside the supported set (`recorded.txt`, Decision 2 baseline files and files defined by later capabilities), a file whose name differs from the unit name in letter case, or a line of `recorded.txt` this version does not know |
| `new` | a breach of an enforced rule has no entry with its identity, or a count breach is larger than the count its entry records |
| `stale` | an entry has no breach with its identity, or records a count larger than the breach |
| `grown` | only with `--base`, and only where the base holds `boundaries/recorded.txt`: the tree lacks a `rule` line the base has; or an entry whose rule has a line in the base has no entry of the same identity in the base and is no successor entry (Decision 7); or an entry records a count larger than the entry it has in the base or succeeds |

Every finding of every class is reported in one run; none hides another, apart from this: when a file under `boundaries/baseline/` holds a line that cannot be read as an entry, that file contributes its `malformed` finding and its other lines are still compared.

A base that holds no `boundaries/recorded.txt` is the state "until the baseline is first made" of rule B1: nothing is `grown` against it. That is what lets this pull request add the first baseline, and it stops applying the moment the pull request is merged.

### Decision 6. The update

`bun run scripts/module-boundaries.ts --update [--base <ref>]` rewrites `boundaries/recorded.txt` and `boundaries/baseline/` in canonical form. What it writes:

1. For an enforced rule that has a line in the tree's `recorded.txt`: every entry of the tree's baseline that still has a breach of its identity, with the count lowered to the breach where the breach is smaller; and, with `--base`, every successor entry (Decision 7), once per identity and capped by its matched count even on a repeat run. Nothing else: a breach without an entry is not recorded.
2. For an enforced rule that has no line: every breach of that rule as an entry, and the line. This is the first recording, and after it item 1 applies for good.
3. A file whose last entry is gone is deleted, and so is a directory under `boundaries/baseline/` that is left empty.

The update reads entries tolerantly: lines out of order, repeated identities (the lowest count is kept) and entries in the file of another unit are repaired by the rewrite. It refuses to write, prints the findings and exits with code 1, when there is an `error` finding or when a file under `boundaries/` holds a line it cannot read as an entry or as a known line of `recorded.txt`; a conflict marker of git is such a line. Otherwise it writes, prints `boundaries: updated <n> files` on stdout and exits with code 0, also when `new` or `grown` findings remain for the gate to report. Two runs in a row leave the same bytes.

The resolution of a merge conflict in any file under `boundaries/` follows from this: delete the marker lines and keep the entry lines of both sides, then run the update with the base. The update removes stale lines from the union and the gate checks the result against the base.

### Decision 7. Entries that follow a moved file

Rule B1 lets an entry follow its file. The gate uses inventory differences and, once available, validated shim and declaration facts. It does not run rename detection.

For a move without a shim, `q` succeeds `p` only if the tree lacks `p` and the base inventory lacks `q`. The additional cases for validated shims and rewrites to doors are defined in `declared-modules` Decision 11. L4 stays at the old path while a shim occupies it and never transfers to a new flat-root path.

Reserve records sharing an identity first, even when a count changes. For each rule and shape, compare base entries whose breach disappeared with current breaches absent from the base. The file and each source target must stay equal or succeed their old paths, with at least one changed endpoint. External targets must stay external and identical. Use the same one-to-one matching in `--check` and `--update`, independently of the order of baseline lines.

1. Match exact shim successors first. A validated shim identifies its specific destination even when an unrelated deleted file could also supply an entry. For ambiguous edges prefer those exact pairs within a maximum matching, allowing reassignment along an augmenting path when necessary to cover all feasible moves.
2. For remaining counts, sort both sides by descending count, breaking ties by file in code unit order. Pair largest with largest among deleted and new paths. Break any tie between multiple shim predecessors of one destination by the same order. Record the smaller count of each pair. This preserves every feasible one-to-one assignment, and any excess remains `new` or, if recorded by hand above the cap, `grown`.
3. For edges, compute an exact maximum-cardinality bipartite matching over eligible pairs. Visit tree identities and their base candidates in the order of Context item 3, trying exact shim matches first, and reassign along augmenting paths until none remain. Use the same traversal to break ties. No entry can be spent twice.

Unmatched breaches receive no successor entry. A split cannot duplicate a tolerance and a merge cannot sum counts. An unrelated path already in the base cannot receive a deleted file's entry.

### Decision 8. The report

`--report` builds the policy of Decision 3 instead of the empty one, so `breaches.C2` and `breaches.C3` fall to the records of code that is not host (today 100 to 73 and 23 to 12, Context item 6). The report gains two keys after `errors`, and `schema` becomes 2:

```json
"policy": { "hostPaths": 44 },
"baseline": {
  "recordedRules": 7,
  "files": 31,
  "entries": { "C2": 73, "C3": 12, "D2": 4, "L1": 17, "L4": 389, "L5": 0, "Y2": 37 },
  "total": 532
}
```

The numbers above are today's, from the prototype of Context item 6. `hostPaths` is the length of the list of Decision 3. `recordedRules` counts the `rule` lines, `files` the baseline files, `entries` the entries per enforced rule in rule id order, zero included, and `total` their sum. They are the progress numbers of the baseline: `total` falls to zero as the tree comes in line. The report counts the lines it can read and judges nothing; with no `boundaries/` directory every baseline number is zero. The report stays no gate: a finding of Decision 5 other than `error` never changes its exit code.

### Decision 9. Shared files

Each edit below is the whole edit of that file by this change. A parallel pull request that edits the same file is reconciled by rebasing and keeping both edits; where an edit needs more, it is said.

1. `package.json` `scripts`, two lines directly after `"boundaries:report"`:

   ```json
   "boundaries:check": "bun run scripts/module-boundaries.ts --check",
   "boundaries:update": "bun run scripts/module-boundaries.ts --update",
   ```

2. `.github/workflows/ci.yml`, job `validate-static`: the checkout step gains `fetch-depth: 2`, and the `parallel:` group gains one step directly after "Broken-link ratchet":

   ```yaml
             # No new breach of docs/module-conventions.md, and the baseline
             # under boundaries/ only loses entries against the first parent.
             - name: Module boundaries
               run: bun run boundaries:check -- --base HEAD^1
   ```

   No other job changes. The Windows job does not run the gate; the program is still written for Windows (Decision 10), because the hook runs there and the tests do.

3. `.githooks/pre-commit`, one block between the `catalog:check` block and `bun run lint`:

   ```bash
   echo "pre-commit: bun run boundaries:check" >&2
   if bun run boundaries:check -- --base HEAD; then
     :
   else
     echo "pre-commit: a module boundary is crossed or boundaries/ is out of date - remove the new breach, or run 'bun run boundaries:update -- --base HEAD' after removing an old one, and re-stage." >&2
     exit 1
   fi
   ```

4. `CLAUDE.md`: the section "Module conventions" is replaced by the text below. Other sections are not touched.

   ````markdown
   ## Module conventions

   [docs/module-conventions.md](docs/module-conventions.md) binds every
   declared module (a directory with a `module.json`) in full. What any change
   adds is bound by B1 (no breach that is not recorded in the baseline), L1
   (no new `require()` or other loading form), L4 (no new file directly in
   `src/core` or `src/core/brain`), L5 (`src/` holds only what is published,
   no tests), D2 (no new `export *`), Y2 (`src/core` imports no entry unit,
   and no entry unit imports another), R1 to R5 (every relocation), and C2
   and C3 (no process state, no child process) for code under `src/core` that
   is not host code. Which code is host code follows from the layers in
   `docs/module-catalogue.json`. Existing breaches are tolerated and not
   rewritten merely to conform.

   The baseline of B1 is `boundaries/`: one file per unit under
   `boundaries/baseline/`, one entry per line, and `boundaries/recorded.txt`.
   It only loses entries. Never add or edit a line by hand: a new breach is
   removed from the code, not recorded. After removing a breach, or moving a
   file that has entries, run:

   ```
   bun run boundaries:update -- --base origin/main
   bun run boundaries:check -- --base origin/main
   ```

   A merge conflict in a file under `boundaries/` is resolved by deleting the
   marker lines, keeping the lines of both sides, and running the same two
   commands. CI gates on `bun run boundaries:check` against the first parent
   (the `validate` job), and the pre-commit hook runs it against `HEAD`.
   `bun run boundaries:report` prints the progress numbers.
   ````

5. `CHANGELOG.md`: no line. No version file changes.

6. The first baseline against a moving `main`. Until this pull request is merged the base holds no `boundaries/recorded.txt`, so the first recording may be made again: after a rebase onto a `main` that gained or lost breaches, delete the directory `boundaries/` of the branch, run `bun run boundaries:update`, and commit the result. After the merge this is no longer possible, by Decision 5.

### Decision 10. Windows

Every path the program reads, compares, sorts or writes uses forward slashes, whatever the platform lists. A unit name is turned into a file path, and a file path back into a unit name, component by component, never by replacing separators in a finished string. Names are compared by exact string: on a file system that ignores letter case a baseline file whose name differs from its unit name only in case is `malformed`, not accepted. Files are written with line feeds. Read the base inventory with `git ls-tree -r -z --name-only <ref>` and split on NUL so Git cannot quote or escape path bytes. The test that uses a temporary git repository gives it its own identity and `core.autocrlf=false` through the environment or `-c` options of each git call, and never reads the configuration of the user.

### Decision 11. Run time

`bun run boundaries:check -- --base HEAD` finishes within ten seconds on Linux on the repository (today the report takes about 3.2 seconds, Context item 6). The graph is built once per run. The tests of this change read the real tree in no new case: the gate on the real tree is the CI step, and the suite keeps the one real-tree case it has.

### Decision 12. Tests

All cases run on trees the test writes into directories from `tempDirs()` with `writeBoundariesTree`, each with its own small `docs/module-catalogue.json`. No case edits a tracked file. Each negative gate case must exit 1 and assert its named findings. Seed unrelated recording lines and adapt earlier expected reports as each capability lands. Each row is a case that fails when the thing it guards breaks; the file names under `tests/scripts/` start with `boundaries-` and are otherwise left to the implementation.

| # | Tree and action | Must hold |
| --- | --- | --- |
| 1 | a tree with at least one breach of each enforced rule, including an L1 count of two, no `boundaries/`; `--check` | exit 1, one `unrecorded` finding per enforced rule |
| 2 | the same tree; `--update`, then `--check` | exit 0 twice; `recorded.txt` holds the seven `rule` lines; each entry lies in the file of its unit, in the three line shapes of Decision 2, byte for byte as a table of expected file contents in the test states |
| 3 | after 2, a second `--update` | no file changes |
| 4 | after 2, a new file directly in each flat root in turn | `new L4` naming the file; `--update` removes only stale entries and `--check` still fails |
| 5 | after 2, using new identities for edge cases, separately add Y2 in each forbidden direction (including a type-only edge), each excluded L1 loading form, D2 star and namespace star, L5 nested or flat-root `module.json` and `*.test.ts`, C2 count (`process.env`) and edge (`node:process`), C3 count (`Bun.spawn`) and run-time edge (`node:child_process`) | exit 1 with `new` and the expected rule and path for each variant, including a count rising by one. Update records none. A type-only child process edge passes |
| 6 | after 2, a breach removed | `stale` naming the entry; after `--update` the line is gone and `--check` passes; when it was the last line the file is gone |
| 7 | after 2, a count breach lowered from 2 to 1, including a file that remains `aliased` | `stale`; after `--update` the entry records 1 |
| 8 | after 2, each defect of the `malformed` row of Decision 5 written into a copy of the baseline, one per case, including wrong case, invalid L3 depth, wrong rule and shape combination, zero count, unitless path, bare carriage return and separately unsorted, duplicate, unknown or blank lines and missing final LF in `recorded.txt` | `malformed` naming the file; for the defects the update repairs (order, repeated identity, wrong unit file) `--update` then yields the bytes of case 2 |
| 9 | after 2, separately a conflict marker in a baseline file, a unitless entry and an unknown recording line; `--update` | exit 1, no file written |
| 10 | base is the tree of 2; the tree adds a breach and, by hand, its entry; `--check --base` | `grown` naming the entry, and no `new` finding for it |
| 11 | base is the tree of 2; the tree deletes `recorded.txt` and `boundaries/baseline/` and runs `--update` without a base, after adding a breach; `--check --base` | `grown` for the added entry: a second first recording does not pass |
| 12 | base is the tree of 2; the tree removes a `rule` line | `grown` naming the rule |
| 13 | base has no `boundaries/`; the tree is that of 2; `--check --base` | exit 0 |
| 14 | base is the tree of 2; a portable file with an L1 count and a C2 external edge is moved to a path the base lacks; `--update --base`, then `--check --base` | the entries are at the new path, exit 0; without the move of the file (the old path still exists) the same added entries are `grown` |
| 15 | base is the tree of 2; a count entry of 1 raised to 2 by hand with a matching second breach | `grown` |
| 16 | a host row with `units: []` and uses of `process.env` and `Bun.spawn` under `src/<module.name>/`, a catalogue in which a unit with a `process.env` use is fed to a `host` module, and one in which a flat-root file matches a group of a `host` module only after a group of an earlier portable module | no C2 or C3 for the planned root, no C2 for the feeding unit, the flat-root file is not host |
| 17 | the catalogue of 16 edited so that the host unit becomes portable, baseline unchanged | `new C2` |
| 18 | the catalogue missing, invalid JSON, wrong top-level or row shape, each required field missing or invalid in turn, including bad array elements, layer and tier | `error` and exit 1 for check, update and report, no writes or report |
| 18a | with a valid catalogue, separately add a missing relative import (`unresolved`), a relative import above the repository (`outside-repository`) and `src/x.ts` (`no-unit`) | `--check` and `--update` report `error` and exit 1, all files unchanged. The report still prints and exits 1 |
| 19 | `--check --base` with a ref that does not exist, and in a directory that is no git work tree | exit 2, one line on stderr, nothing on stdout |
| 20 | a temporary git repository with a non-ASCII path and one commit that holds the tree of 2, the work tree then changed as in case 10; `--check --base HEAD` | `grown`, as in case 10 |
| 21 | `--check` together with `--update`, `--base` without a value, `--base` with `--report` | exit 2 |
| 22 | a path built on a platform whose separator is a backslash (the functions that map a unit name to a file path and back, called with such input) | forward slashes in every path of every finding and file name |
| 23 | the report of the tree of 2 | `schema` 2 and the keys `policy` and `baseline` with the hand counts of that tree |
| 24 | the files under `boundaries/` of case 2 rewritten with a carriage return before every line feed; `--check` | exit 0, and after the edit of case 4 the same finding as there. Update writes only LF |
| 25 | delete the last file of a unit with a baseline entry | `stale` only, then update removes the file and empty directories. Wrong case still fails as `malformed` |
| 26 | move `src/core/brain/alpha.ts` (C2 count 1) to `src/core/text/alpha.ts` and `beta.ts` (5) to `src/core/fs/beta.ts` | update and check with base pass with counts 1 and 5. A sixth use fails as `new C2` |
| 27 | move `a.ts` to `z/a.ts` without a shim and `b.ts` to `a/b.ts` with a shim at `b.ts`, both with L1 counts and a common C2 external edge | the exact shim pair wins for both shapes, both moves pass. Supply the validated pair to the matcher here and run the full commands in `declared-modules` |
| 28 | base Y2 edges `a -> x`, `b -> y` from core to an entry unit. Delete `a`, `x`, `y` and supply the validated shim pair `b` to `c`. Add `c -> z`, `d -> w` with new `c`, `d`, `z`, `w` | maximum matching preserves both entries independent of input order. A third edge cannot reuse either entry |
| 29 | move a flat-root file into the other flat root, change the external target from `node:process` to `process` during a move, or transfer a count to an unrelated existing file | `new` after update with base, `grown` if inserted by hand |

## Risks / Trade-offs

1. The comparison with the base trusts the baseline of the base. An entry that was wrong in the base stays tolerated until its breach is gone. The first baseline is therefore read as data before it is merged (`tasks.md` 5.4).
2. A pairing of Decision 7 can let a breach move from a deleted file to a new file that is not its successor in any human sense. The totals still never grow.
3. The hook adds the run time of the program to every commit. Windows runs can take longer than ten seconds, and comparing with `HEAD` can reject a local revert that restores a removed breach. CI checks the first parent.
4. A pull request that predates the gate and adds a breach fails only when its merge commit is checked, after this one is merged. That is the intended moment.
5. `HEAD^1` is the right base only while pull requests are checked on their merge commit and `main` receives one commit per pull request. A base that is too new makes entries appear `grown`, a failure that a rebase repairs. An older base can miss removals or recording moments and weaken the check. A base before the first recording compares against nothing.
6. Unlike the earlier graph design, the gate lowers a falling syntactic count even when `aliased` remains true because B1 requires the recorded count to shrink and a higher limit would admit new direct uses, although the lower count cannot prove that uses through an alias disappeared.
