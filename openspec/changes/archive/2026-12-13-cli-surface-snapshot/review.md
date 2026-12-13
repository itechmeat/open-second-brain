# Independent review

## Findings

None recorded yet.

## Verdict

Ready for implementation: no: the review of these artifacts has not been recorded.

## Implementation summary

Implemented together with `mcp-surface-snapshot` in one pull request on the branch `test/surface-snapshots`.

Files and line counts: `scripts/cli-surface.ts` 168, `tests/contract/cli-surface.test.ts` 259, `tests/contract/snapshots/cli-surface.txt` 1819, `cli-help.txt` 673, `cli-usage.txt` 5; shared with the MCP change: `scripts/surface-snapshot.ts` 173 and `tests/helpers/surface-snapshot.ts` 183.

Figures: 392 lines of `cli-surface.txt` start with neither a space nor `#` (the root and 391 command blocks). The figures of design "Context" hold as written: 30 top-level commands, 391 commands, depth 4, 12 runnable, 730 declared and 290 inherited flags, `renderHelp()` 46324 bytes in 673 lines, `renderUsage()` 386 bytes.

Checks: the write form printed `wrote` and then `unchanged` for the three files; `--check` exits 0; an unknown argument prints the usage line and exits 2; no file holds a carriage return; neither file starts a process; `bun run catalog:check` passes unchanged. Section 0.4 ran 27 tests, section 6.1 98 (the new CLI and MCP contract files added), none failing. `tests/contract/cli-surface.test.ts` runs 29 tests in about 250 milliseconds. Typecheck, lint (no error), format, hard-coded paths, plugin mirrors, version sync, catalog, link ratchet and pack checks pass. The whole suite (`bun run test`) is run by the pull request gate and CI, not in this step.

Deviations from `design.md`:

1. The comparison, the three diagnostics, the line rule and the entry live in `scripts/surface-snapshot.ts`, which `scripts/mcp-surface.ts` uses as well. Both changes ship in one pull request, so the repetition the MCP design accepted to keep the scripts independent of merge order buys nothing here. The exported names of Decision 3, the format of Decision 2 and every message text are unchanged; `CliSurfaceSnapshot` is a type alias of the shared `SurfaceSnapshot`.
2. The run-function cases of Decision 4 that both scripts share are registered by `snapshotRunCases` of `tests/helpers/surface-snapshot.ts`; the test file adds one case that pins the order of `CLI_SURFACE_SNAPSHOTS`.
3. The decoder of the check form keeps a byte order mark, so a file that differs from the rendering by a leading byte order mark alone is reported at line 1, as the byte comparison requires.
4. Section 6.3 also lists the files of `mcp-surface-snapshot` and the two shared files, since both changes share the branch.
