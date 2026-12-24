# Tasks

One pull request, after `caller-report-and-flat-gate`.

## Rules

1. No file under `src/`, `hooks/` or `plugins/` changes.
2. No list is edited by hand, and no existing test is weakened.
3. A refusal names the caller file, the declaring file, its owner, and the name that has no origin in the base.

## 1. Before the merge

- [x] 1.1 The declarations and cuts the lists rest on are in the tree they are recorded on.
- [x] 1.2 Take the figures of the design again from the report on the merged base.
- [x] 1.3 The import rewrite is in that tree, so no preview is repeated.

## 2. The second scope (can be written before 1)

- [x] 2.1 Failing first: a file of an undeclared unit that no list holds is refused for a command, a tool and a hook; the first recording of the units takes no flat target.
- [x] 2.2 The line `callers units` and its first recording.

## 3. Successors (can be written before 1)

- [x] 3.1 Failing first, with a base: each row of the table in Decision 3. Among them a listed `core/brain/diff-old.ts` that is deleted while an unrelated `core/sources/unrelated-new.ts` appears, a flat file cut into another unit, and a move under another file name.
- [x] 3.2 Failing first: an import of the whole new file, once with only old names in it and once with a new one.
- [x] 3.3 The texts of the base. Failing first: a text that cannot be parsed gives a finding.

## 4. Declarations and reverts (can be written before 1)

- [x] 4.1 Failing first: in a declaring change a command starts to import an inner file no list held; a command starts to import one its list held through another command; a new command file does the same. All three are refused.
- [x] 4.2 Failing first: in a declaring change a caller follows a cut, and a caller turns from a shim to the inner file. Both are accepted.
- [x] 4.3 A revert of a declaration, of a move and of a cut passes, also for a caller that went through the door. A revert that brings back the last import of a file, or takes a name no caller took, is refused.

## 5. Records

- [x] 5.1 The lists and the record of loads as metadata in the selection of tests, with the version raised, and the cases of the real tree inside their bounds.
- [x] 5.2 The conventions page: the full reach of D7, the successor by names, the declaration. The section of `CLAUDE.md` on the module conventions names the lists and how a conflict in them is resolved.
- [x] 5.3 On the merged base, run the update once and commit the lists.

## 6. Acceptance

- [x] 6.1 On the real tree: an import of an unlisted unit file in one command, one tool and one hook, one after the other. The gate fails each time and names it. Undo each.
- [x] 6.2 On a scratch copy, revert merged declarations of the series and run the gate against their parent. Those of `core/store-migration` and `core/brain/doctor` pass. Those of `core/topics` and of the four host groups are refused where they also moved callers to other names or to a door, the last row of the table in Decision 5; the pull request names what stops them.
- [x] 6.3 Two updates in a row leave the same bytes. The gate passes with the base and with `--staged`, inside its time budget, also for a change that moves 40 files.
- [x] 6.4 `withoutOwner` is zero for every caller, and `recorded.units` is true.
- [x] 6.5 The full gate and the changelog. The version and the archive follow with the release.
