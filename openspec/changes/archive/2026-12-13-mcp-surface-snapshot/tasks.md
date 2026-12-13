# Tasks: MCP surface snapshot

Work in order, one section at a time. Before a section, read the decision of
`design.md` and the requirement of the spec delta it names. Tick each box
(`- [x]`) as soon as it is done, so that interrupted work resumes from the
first open box.

For every behaviour: write the failing test first, run it and see it fail,
then write the code.

## Phases and what each may change

The work has three phases, all inside one pull request on the branch `test/mcp-surface-snapshot`.

| Phase | Sections | Deliverables it may create or change | Bookkeeping it may change |
| --- | --- | --- | --- |
| Implementation | 0 to 7 | `scripts/mcp-surface.ts`, `tests/contract/mcp-surface.test.ts`, the four files `mcp-tools.txt`, `mcp-profiles.txt`, `mcp-registry-meta.txt` and `mcp-resources.txt` under `tests/contract/snapshots/`, and one new section in `CLAUDE.md` | `openspec/changes/mcp-surface-snapshot/tasks.md` (ticks) and `review.md` |
| Archive | 8 | none | the move of `openspec/changes/mcp-surface-snapshot/` to `openspec/changes/archive/<date>-mcp-surface-snapshot/` and the new file `openspec/specs/mcp-surface-snapshot/spec.md`, both written by the archive command |
| After CI | the last section, without boxes | `.github/windows-test-timings.json`, only under the condition stated there | none |

Nothing else changes in any phase: no file under `src/`, `plugins/`, `docs/`, `.githooks/`, `hooks/` or `skills/`, no other file under `.github/`, and not `package.json`, `CHANGELOG.md`, an existing test or any manifest. The directory `tests/contract/snapshots/` is created when it does not exist; files of another change in it are left alone.

## Rules

1. Everything needed is in this change's `proposal.md`, `brainstorm.md`, `design.md`, the spec delta, `CLAUDE.md` and `openspec/project.md`.
2. Each phase ends with a commit on the branch, made as `CLAUDE.md` and `openspec/project.md` describe. The archive is committed before the branch is pushed, so the pull request holds the archived change and the new spec from its first push.
3. English only, no exclamation marks in comments and documents, the product name written "Open Second Brain" in full, no commit hashes. No version bump and no changelog entry (design Decision 10).
4. The exported names of design Decision 6, the file formats of Decisions 2 to 5 and the message texts of Decision 6 item 2 are fixed. The four snapshot files are written by the script only, never by hand.
5. When to stop and when not. Stop at a task, and state why in the summary, only when: a name or interface the design relies on does not exist or behaves differently (the exports of design "Context" items 1 to 3 and 5, `tempDirs`); a safety assumption fails (the script would have to construct a server, or a test would have to read or write real user state); or a file at a deliverable path exists and is not work of this change. Do not stop for a number or for a sibling change: every count of design "Context" goes stale and is re-measured and recorded, old and new; files of `cli-surface-snapshot` in the shared directory and its section in `CLAUDE.md` are expected. Partial work of this change found in the tree is reviewed, kept where right and finished.
6. The script constructs no server. The test starts no child process; its temporary directories come from `tempDirs()` of `tests/helpers/temp-dir.ts`. No test reads or writes real user state. No check of this list edits a tracked file to see a test fail, and none uses a command that restores or discards files: a check that needs a changed registry builds a changed copy of the table as a value in the test.
7. Snapshot paths in messages and in `MCP_SURFACE_SNAPSHOTS` use forward slashes on every platform; files are opened through `join` of the platform. Files are compared and written as bytes, the UTF-8 encoding of the rendered text.
8. During a section run only the test file it names. The whole gate runs once, in section 6.

## 0. Preconditions

- [x] 0.1 Read `openspec/project.md`, `CLAUDE.md` (the sections "Hermes plugin schemas" and "Windows test shards" in full), then this change's artifacts.
- [x] 0.2 Run `bun install --frozen-lockfile`. For each of the six new deliverable paths and the `CLAUDE.md` section "MCP surface snapshot": it is absent, or it is partial work of this change (keep it and go on from the first open box). A file at one of those paths that is something else is a conflict: stop.
- [x] 0.3 Confirm the interfaces of design "Context" items 1 to 3 and 5 in `src/mcp/tools.ts` (`buildToolTable`), `src/mcp/tool-contract.ts` (`TOOL_SCOPES`, `TOOL_KIND`, `ToolDefinition`), `src/mcp/capabilities.ts` (`evaluateToolCapabilities`), `src/mcp/protocol.ts` (`SERVER_NAME`), `src/mcp/profiles.ts` (`TOOL_SURFACE_PROFILES`, `resolveToolSurface`), `src/mcp/server.ts` (the constructor, its default scope, and the handler of `tools/list`) and `src/mcp/resources.ts`; and the anchor of item 11: `grep -n "^## " CLAUDE.md` lists "Hermes plugin schemas" directly before "Windows test shards" (or before "MCP surface snapshot" when 0.2 found the section).
- [x] 0.4 Run `bun test tests/contract tests/mcp/scope-filter.test.ts tests/mcp/catalog-scope.test.ts tests/mcp/profiles.test.ts --timeout 60000` and record the counts.

## 1. The projection and the renderers (design Decisions 2 to 5; spec "The tool list of the default server is recorded", "The tool sets of the named profiles are recorded", "The registry metadata of every tool is recorded", "The resource lists are recorded", "The record cannot silently lose a value")

- [x] 1.1 Test first: in `tests/contract/mcp-surface.test.ts` write the helpers `body`, `parseProfiles` and `parseMeta` of design Decision 7 and these cases: "a small table renders to the documented tools form", "small surfaces render to the documented profiles form", "the metadata of a small table renders to the documented form", "a changed kind or budget changes the metadata", "the wire projection keeps key order and drops registry metadata", the table-driven "a wire projection JSON cannot state is refused" with its eight rows, "metadata the format cannot hold is refused", "a name the profiles format cannot hold is refused", "the rendered metadata is the registry" and "the rendered profiles are the registry". Run the file and see them fail.
- [x] 1.2 Create `scripts/mcp-surface.ts` with `MCP_SURFACE_UPDATE_COMMAND`, `MCP_SNAPSHOT_HEADER_LINES`, `wireTool`, `profileSurfaces`, `renderMcpTools`, `renderMcpProfiles`, `renderMcpRegistryMeta` and `renderMcpResources`. Verified by the cases of 1.1.

## 2. The rendered texts against real servers (design Decision 7; spec "The two texts determine every profile's answer", "The record is what the registered servers answer", "The resource lists are recorded")

- [x] 2.1 Add `answerFromTexts`, the seven server objects on directories from `tempDirs()`, and the cases "the rendered tools are what the default server answers", "the two texts rebuild the answer of every profile" (one per profile, generated from `Object.keys(TOOL_SURFACE_PROFILES)`), "the profiles `full` and `writer` are the two registered servers" and "every server answers the rendered resources" (one per profile). Verified by running the file: these cases pass, since they compare rendered texts with servers and read no snapshot file.
- [x] 2.2 Add the case "a wrong text does not rebuild the answer" of design Decision 7, which shows with changed copies of the table and of the surfaces that the server comparisons can fail. Verified by running the file.

## 3. The run function and the entry (design Decision 6; spec "A difference fails the test and says what to do", "One command regenerates the record")

- [x] 3.1 Test first: add the cases "the write form creates the files", "the check form passes on what the write form wrote", "a changed description in the registry fails the check on the tools file only", "a changed kind in the registry fails the check on the metadata file only", "a changed line in a file fails the check", "a missing file fails the check", "a truncated file fails the check", "a missing final line feed fails the check", "bytes that are not UTF-8 fail the check" and "the check form writes nothing". Run and see them fail.
- [x] 3.2 Add `MCP_SURFACE_SNAPSHOTS`, `runMcpSurface` with the byte comparison, the three diagnostics, the line rule and the `snapshots` option, and the entry to the script. Verified by the ten cases.
- [x] 3.3 `bun run scripts/mcp-surface.ts --frobnicate` prints a usage line to stderr and exits with code 2.

## 4. The snapshot, the gate case and the section in `CLAUDE.md` (design Decisions 1, 7, 8 and 9; spec "The check is cheap and the same on every platform")

- [x] 4.1 Test first: add the case "the recorded MCP surface matches the code". Run and see it fail with the four files reported as missing.
- [x] 4.2 Run `bun run scripts/mcp-surface.ts`. It prints `wrote` for the four files. Run it again: it prints `unchanged` for the four files.
- [x] 4.3 `bun test tests/contract/mcp-surface.test.ts` passes. `bun run scripts/mcp-surface.ts --check` exits with code 0.
- [x] 4.4 Check the files by eye: each starts with its two header lines; `mcp-profiles.txt` has one `profile` line per key of `TOOL_SURFACE_PROFILES`, in key order; every line of `mcp-registry-meta.txt` after the header holds ` kind=` and ` previewBudget=`; no file holds a carriage return (`grep -c $'\r' tests/contract/snapshots/mcp-*.txt` prints 0 for each).
- [x] 4.5 Add the section of design Decision 9 to `CLAUDE.md`, directly after "Hermes plugin schemas" and before "Windows test shards", verbatim. `git diff CLAUDE.md` shows only added lines in one hunk.

## 5. Self-check against the spec

- [x] 5.1 Neither file starts a process and the script builds no server: `grep -n "Bun\.spawn\|spawnSync\|execPath\|child_process" scripts/mcp-surface.ts tests/contract/mcp-surface.test.ts` prints nothing, and `grep -n "new MCPServer" scripts/mcp-surface.ts` prints nothing.
- [x] 5.2 Record three figures for the summary with this one command, which parses the files instead of counting text: `bun -e 'import { readFileSync } from "node:fs"; import { TOOL_SURFACE_PROFILES } from "./src/mcp/profiles.ts"; const d = "tests/contract/snapshots/"; const rest = (f) => readFileSync(d + f, "utf8").split("\n").slice(2); console.log(JSON.parse(rest("mcp-tools.txt").join("\n")).tools.length, rest("mcp-profiles.txt").filter((l) => l.startsWith("profile ")).length, Object.keys(TOOL_SURFACE_PROFILES).length, rest("mcp-registry-meta.txt").filter((l) => l.length > 0).length)'`. It prints the number of recorded tools, the number of recorded profiles, the number of named profiles and the number of metadata lines; the second and third are equal.
- [x] 5.3 `wc -l scripts/mcp-surface.ts tests/contract/mcp-surface.test.ts`: both below 700. If the test file would pass 700 lines, split the run-function cases into `tests/contract/mcp-surface-check.test.ts`, which then is a seventh deliverable named in the summary.
- [x] 5.4 No `CHANGELOG.md` entry, no `package.json` change, no change under `docs/` or `plugins/`. `bun run catalog:check` passes unchanged.

## 6. The gate

- [x] 6.1 `bun test tests/contract tests/mcp/scope-filter.test.ts tests/mcp/catalog-scope.test.ts tests/mcp/profiles.test.ts --timeout 60000`: no new failure against 0.4. Record the run time `bun test tests/contract/mcp-surface.test.ts` prints, against the 3000 milliseconds of design Decision 10.
- [x] 6.2 The local gate of `openspec/project.md`, each command on its own: `bun run test`, `bunx tsc --noEmit -p .`, `bun run lint`, `bun run fmt:check`, `bun run check:paths`, `bun run sync-plugin-mirrors:check`, `bun run scripts/sync-version.ts --check`. Then `bun run catalog:check`, `bun run link-ratchet:check`, `bun run pack:check` and the Python plugin tests as `CLAUDE.md` "Hermes plugin schemas" gives the command. The whole suite (`bun run test`) is left to the pull request gate and CI; see `review.md`.
- [x] 6.3 `git status --short --untracked-files=all` lists exactly: the new deliverable files, `CLAUDE.md`, and files under `openspec/changes/mcp-surface-snapshot/`. With both changes on one branch, the list also holds the other change's files and the two shared files; see `review.md`.

## 7. Summary and commit

- [x] 7.1 Write the summary for the pull request text: the files with their line counts and byte sizes; the figures of 5.2, the number of each `kind` and of each preview budget value, and the listed, hidden and withheld counts per profile; the result of each check of sections 4, 5 and 6; the run time of the test file; every figure of "Context" that drifted, old and new; every deviation from `design.md` with its reason.
- [x] 7.2 If the base branch gained a change to a tool definition, a profile or a resource descriptor meanwhile, rebase and run `bun run scripts/mcp-surface.ts` again. Commit the implementation on the branch.

## 8. Archive (same pull request)

- [x] 8.1 Tick this box and 8.2 first, so that the list holds no open box, as every archived list does. Then run `openspec archive mcp-surface-snapshot --yes`. It moves this directory to `openspec/changes/archive/<date>-mcp-surface-snapshot/` and writes `openspec/specs/mcp-surface-snapshot/spec.md`.
- [x] 8.2 After the command: `openspec validate mcp-surface-snapshot --type spec --strict` passes, and `git status --short --untracked-files=all` lists only paths under `openspec/`. Commit the archive on the branch, then push the branch and open the pull request with the summary. Pushing and opening the pull request belong to the pull request preparation that follows this run.

## After CI (same pull request; a procedure without boxes, because the archived list holds none that is open)

1. Read the Windows shards of the pull request for every new test file of this change.
2. For every such file above 5000 milliseconds: run `.github/scripts/windows-timings.sh <run-id>` once and commit the changed `.github/windows-test-timings.json` on the branch. If the base branch changed that file meanwhile, rebase first and run the script again, so that the entries of other changes are kept.
3. If no file is above 5000 milliseconds, no timing file changes and nothing is committed.
