# Tasks

One pull request.

## Rules

1. No file under `src/`, `hooks/` or `plugins/` changes.
2. No list is edited by hand, and no existing test is weakened.
3. A finding names the caller file, the declaring file and its owner, and says to use the door of that owner or to have the name added there.

## 1. Targets

- [x] 1.1 Failing first, on small trees: each row of the table in Decision 2, for a value, a type and an `await import`; a chain of three forwarding files; a circle of two; an import followed by an export of the same name.
- [x] 1.2 Failing first: a literal `require` in a hook gives an edge; a computed `import()`, a template text and `createRequire` give a count; an unresolved relative import in a hook is a finding.
- [x] 1.3 New files in `scripts/boundaries`: the callers and the targets, the exports of a file, the loads that are no imports, and the lists. They use the reader of imported names that is there, and read for files outside `src/` what the graph drops.
- [x] 1.4 Failing first: a recorded `require` that becomes a computed one, or turns to an inner file or a shim of a declared module; code files that do not end in `.ts`; each other use of `require` and `createRequire`; each declaration that only stands for an imported name; one name forwarded twice. For each an allowed case beside it.

## 2. The report

- [x] 2.1 The key `callers` with every key of Decision 8, `recorded`, the higher schema number and the text lines.
- [x] 2.2 Failing first: a new directory under `src/` appears as a caller; a target without an owner is counted.

## 3. The gate for the flat roots

- [x] 3.1 Failing first: a listed flat file passes; an unlisted one is refused for each caller; one listed for `cli` is refused for `mcp`; a target in an undeclared unit is not judged; a test and a development script are not callers.
- [x] 3.2 Failing first, ways round the rule: a listed file that starts to forward a name of an unlisted flat file; a hook that takes it through a file of `src/cli`; a command that takes a file of `hooks`; a caller that imports a file of `scripts/`; a new directory under `src/`; a `require` and a computed `import()` in a hook.
- [x] 3.3 Failing first: malformed lists (order, repeated line, blank line, a path outside the flat roots, no final line feed), an unknown file under `boundaries/callers/`, stale lines, a line added by hand, a second first recording.
- [x] 3.4 Reading, the recording line, the first recording, and an update that only removes.
- [x] 3.5 Every finding of D7 names the next step. One case for each guard that a change could remove unnoticed.
- [x] 3.6 Failing first: a recorded count moves with a file that moved whole. The update gains no load by a copy, a split, a higher count, two files that fit, a file of the base, another form or another caller.

## 4. Records

- [x] 4.1 The conventions page. The sentences "exactly two forms of exception" and "There is no other" name the lists as the third form. In B1 "exactly three moments" becomes four, with the first recording of a scope of the lists. D7 stands after D6, and the table of what binds new code names it.
- [x] ~~4.2 The dry run of Decision 7 is done against thirteen open branches and stated in the pull request. Repeat it on the day of the merge.~~ Struck: whether the dry run was repeated on the day of the merge is not recorded here; the gate runs on `main` since.
- [x] 4.3 Run the update once and commit the data files.

## 5. Acceptance

- [x] 5.1 On the real tree, one after the other: a command, a tool and a hook each take a name of an unlisted flat file. The gate fails each time and names it. Undo each.
- [x] 5.2 Two updates in a row leave the same bytes. The gate passes with the base and with `--staged`, inside its time budget.
- [x] 5.3 The table in [flat-files.md](flat-files.md) agrees with the lists; explain each difference by a forwarded name.
- [x] 5.4 The full gate, the changelog, the version by its command, and this change archived in the same pull request. Done: merged, and archived with the other merged changes. The version is raised by the release that holds it.

A change of a list runs the whole suite until `caller-door-gate` makes the lists known to the selection of tests. That file is being edited by an open branch.
