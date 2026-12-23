# Tasks

One pull request, after `caller-report-and-flat-gate`.

## Rules

1. No file under `src/`, `hooks/` or `plugins/` changes.
2. No list is edited by hand, and no existing test is weakened.
3. A refusal names the caller file, the declaring file, its owner, and the name that has no origin in the base.

## 1. Before the merge

- [ ] 1.1 The open pull requests that declare modules or cut files are merged. If one is not, the pull request names its new targets.
- [ ] 1.2 Take the figures of the design again from the report on the merged base.
- [ ] 1.3 If the import rewrite is still to come, repeat its preview and compare the targets of the callers.

## 2. The second scope (can be written before 1)

- [ ] 2.1 Failing first: a file of an undeclared unit that no list holds is refused for a command, a tool and a hook; the first recording of the units takes no flat target.
- [ ] 2.2 The line `callers units` and its first recording.

## 3. Successors (can be written before 1)

- [ ] 3.1 Failing first, with a base: each row of the table in Decision 3. Among them a listed `core/brain/diff-old.ts` that is deleted while an unrelated `core/sources/unrelated-new.ts` appears, a flat file cut into another unit, and a move under another file name.
- [ ] 3.2 Failing first: an import of the whole new file, once with only old names in it and once with a new one.
- [ ] 3.3 The texts of the base. Failing first: a text that cannot be parsed gives a finding.

## 4. Declarations and reverts (can be written before 1)

- [ ] 4.1 Failing first: in a declaring change a command starts to import an inner file no list held; a command starts to import one its list held through another command; a new command file does the same. All three are refused.
- [ ] 4.2 Failing first: in a declaring change a caller follows a cut, and a caller turns from a shim to the inner file. Both are accepted.
- [ ] 4.3 A revert of a declaration, of a move and of a cut passes. A revert that brings back the last import of a file is refused.

## 5. Records

- [ ] 5.1 The lists and the record of loads as metadata in the selection of tests, with the version raised, and the cases of the real tree inside their bounds.
- [ ] 5.2 The conventions page: the full reach of D7, the successor by names, the declaration. The section of `CLAUDE.md` on the module conventions names the lists and how a conflict in them is resolved.
- [ ] 5.3 On the merged base, run the update once and commit the lists.

## 6. Acceptance

- [ ] 6.1 On the real tree: an import of an unlisted unit file in one command, one tool and one hook, one after the other. The gate fails each time and names it. Undo each.
- [ ] 6.2 On a scratch copy, revert one merged declaration of the series and run the gate against its parent. It passes, or the pull request names the entry that stops it.
- [ ] 6.3 Two updates in a row leave the same bytes. The gate passes with the base and with `--staged`, inside its time budget, also for a change that moves 40 files.
- [ ] 6.4 `withoutOwner` is stated, and it is zero once `forwarder-removal` is merged.
- [ ] 6.5 The full gate, the changelog, the version by its command, and this change archived in the same pull request.
