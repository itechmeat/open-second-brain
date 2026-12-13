# Independent review

## Findings

One independent review of these artifacts was recorded. Every finding is resolved in the artifacts as they stand.

1. Blocker: the name of a merge-base blob and the `sum` and `base` of a `view-render` body follow the generated ids, and the two replacements did not make them equal between runs. Resolved: a third replacement for digests of content that held an id (design Decision 3, Context item 16), with two synthetic cases.
2. Blocker: the scenario claimed no view writer, so its view pass wrote nothing. Resolved: the scenario claims the writer and runs two passes, and fails unless the second answers `rendered` (design Decision 3 step 3, Context item 15).
3. Blocker: the earlier path of a `same` entry stood before the path on one line and was ambiguous with a space. Resolved: the earlier path is the line after the entry line (design Decision 2 item 4), and the round trip uses an earlier path with a space.
4. Major: a read-only pulse page blocks the removal of a temporary tree on Windows. Resolved: `makeTreeWritable` before every removal (design Decisions 3 and 5, Context item 17).
5. Major: one 60 second timeout for twelve child processes. Resolved: six children per timed block, three budgets per block, the limit per child and the scratch removal timeout (design Decision 5, Context item 19).
6. Major: the working directory stamped the project of this repository into fixtures and tests. Resolved: every child runs in its vault, the golden passes no origin, the builder and the inventory refuse a stamped project (design Decisions 3, 4 and 5, Context item 18).
7. Major: the environment of the golden left variables and Windows roots that reach real user state. Resolved: the full list of design Decision 3 "The environment" (Context item 20).
8. Major: refusals without a case and acceptance without a command. Resolved: the added refusal rules and cases of design Decisions 2, 5 and 6, exit code 0 on every command row, and commands with a known violation in `tasks.md` 2.5, 7.2 and 7.3.
9. Minor: the diff of `tasks.md` 7.2 ran against a branch that may be stale. Resolved: it runs against the merge base.

Two points differ from the fix the review stated, each on evidence from the tree:

1. `tasks.md` 2.5 does not require an empty fake home: a plain `bun` process writes its own transpiler cache under `<HOME>/.bun/` (design Context item 20), so that one directory is left out of the check.
2. `tasks.md` 7.3 does not search every file of `tests/contract/` for child processes: the start-up smoke test there starts a child of its own, and the released-store tests start the command line by design. The check names the files that must start no process and the files that must name no script.

## Verdict

Ready for implementation: yes.
