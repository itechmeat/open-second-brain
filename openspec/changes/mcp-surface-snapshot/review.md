# Independent review

## Findings

None recorded yet.

## Verdict

Ready for implementation: no: the review of these artifacts has not been recorded.

## Implementation summary

Implemented together with `cli-surface-snapshot` in one pull request on the branch `test/surface-snapshots`.

Files, line counts and sizes: `scripts/mcp-surface.ts` 298 lines, `tests/contract/mcp-surface.test.ts` 580 lines, `tests/contract/snapshots/mcp-tools.txt` 8081 lines (290970 bytes), `mcp-profiles.txt` 529 lines (14755 bytes), `mcp-registry-meta.txt` 131 lines (6285 bytes), `mcp-resources.txt` 62 lines (2865 bytes); shared with the CLI change: `scripts/surface-snapshot.ts` 173 lines and `tests/helpers/surface-snapshot.ts` 183 lines.

Figures of 5.2: 129 recorded tools, 5 recorded profiles, 5 named profiles, 129 metadata lines. Kinds: 57 `read`, 72 `write`. Preview budgets: 71 at 2000, 1 at 6000, 57 none. Per profile: `full` 129 listed; `writer` 6 listed; `catalog` 8 listed, 121 hidden; `recall` 12 listed, 117 withheld; `minimal` 8 listed, 121 withheld. The figures of design "Context" hold as written (129 tools, none hidden in the full scope, 14 with an output schema, 72 of kind `write`, 4 resources, 5 resource templates).

Checks: the write form printed `wrote` and then `unchanged` for the four files; `--check` exits 0; an unknown argument prints the usage line and exits 2; every file starts with its two header lines, `mcp-profiles.txt` has one `profile` line per key of `TOOL_SURFACE_PROFILES` in key order, every metadata line holds ` kind=` and ` previewBudget=`, and no file holds a carriage return; neither file starts a process and the script builds no server; `bun run catalog:check` passes unchanged. Section 0.4 ran 27 tests, section 6.1 98 (the new MCP and CLI contract files added), none failing. `tests/contract/mcp-surface.test.ts` runs 42 tests in about 300 milliseconds. Typecheck, lint (no error), format, hard-coded paths, plugin mirrors, version sync, catalog, link ratchet and pack checks pass, and the Python plugin tests pass (232, two Windows-only skips). The whole suite (`bun run test`) is run by the pull request gate and CI, not in this step.

Deviations from `design.md`:

1. Decision 6 item 5 is not followed: the comparison, the diagnostics, the line rule and the entry live in `scripts/surface-snapshot.ts`, shared with `scripts/cli-surface.ts`, since both changes ship in one pull request. Exported names, formats and message texts are unchanged; `McpSurfaceSnapshot` is a type alias of the shared `SurfaceSnapshot`.
2. The run-function cases both scripts share are registered by `snapshotRunCases` of `tests/helpers/surface-snapshot.ts`, which keeps the test file below 700 lines without the split of task 5.3; the test file adds one case that pins the order of `MCP_SURFACE_SNAPSHOTS`.
3. The wire projection also refuses an object with a symbol key, which JSON would drop silently, beside the values Decision 2 lists.
4. Section 6.3 also lists the files of `cli-surface-snapshot` and the two shared files, since both changes share the branch.
