# Design

## Context

Facts about the tree this change is written against. Counts go stale; they explain the design, and a count that has drifted is re-measured and recorded, never a reason to stop (see `tasks.md`).

1. `src/mcp/tools.ts` exports `buildToolTable(scope)`. It assembles the tool definitions in a fixed order and applies the scope: `full` returns every tool, `writer` returns the six always-loaded tools, `catalog` returns every tool with all but eight marked `hidden`. `src/mcp/tool-contract.ts` exports `TOOL_SCOPES` (`full`, `writer`, `catalog`), `TOOL_KIND` (`read`, `write`) and the type `ToolDefinition` (`name`, `description`, `inputSchema`, optional `outputSchema`, `kind`, optional `previewBudget`, optional `hidden`, `handler`).
2. `src/mcp/capabilities.ts` exports `evaluateToolCapabilities(tools, { scope, serverName, window })`, which applies a capability window and returns the tools left callable and a report whose `withheld` list names the others; the server name enters the report only, never the tool list. `src/mcp/protocol.ts` exports `SERVER_NAME` (`open-second-brain`), the name a server has when none is given. `src/mcp/profiles.ts` exports `TOOL_SURFACE_PROFILES` with five named profiles in this order: `full`, `writer`, `catalog`, `recall`, `minimal`; and `resolveToolSurface({ profileName })`, which returns the scope and the optional window of a profile.
3. `src/mcp/server.ts`: the constructor of `MCPServer` computes its tools as `evaluateToolCapabilities(buildToolTable(scope), ...)`, and `tools/list` answers `{ tools }` with one object per tool that is not `hidden`, holding `name`, `description`, `inputSchema` and, when the definition has one, `outputSchema`, in that key order and in table order. A test drives a server in process with `new MCPServer({ vault }, { scope, capabilityWindow })` and `server.handleRequest({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })` (`tests/mcp/catalog-scope.test.ts`). The constructor reads machine state and prunes stale artifacts, so it belongs in a test with a temporary vault, not in a script that is run in a working tree. With no runtime option the constructor uses the scope `full` and no window; the plugin manifests start the second server with the scope `writer` and nothing else.
4. Measured: the full scope has 129 tools, none hidden, 14 with an output schema, 72 of kind `write`, all names distinct. Advertised tools per profile: `full` 129, `writer` 6, `catalog` 8 (121 hidden), `recall` 12 (117 withheld), `minimal` 8 (121 withheld). The `tools/list` answer of the full scope is about 183 kilobytes as compact JSON and about 291 kilobytes in 8079 lines with an indent of two, the longest line 324 characters. It holds a few characters beyond ASCII (punctuation in descriptions). The answer is the same under a different home directory, time zone and identity: it depends on the code alone.
5. `src/mcp/resources.ts` exports `listResources()` (4 descriptors) and `listResourceTemplates()` (5 descriptors), which `resources/list` and `resources/templates/list` answer as `{ resources }` and `{ resourceTemplates }`.
6. The plugin manifests register two servers: the default one (`o2b mcp`, scope `full`) and the writer one (`o2b mcp --scope writer`). `src/mcp/dream-executor.ts` is a second server class with three tools of its own; its `tools/list` depends on the state of a run and its definitions are not exported.
7. What already holds the surface is listed in `brainstorm.md` "Related work". In short: twelve tools are recorded by the Hermes vendoring; names are held by the feature catalogue; the instruction text of each scope is recorded byte for byte by `tests/mcp/instruction-segments.test.ts`; the rest is compared only with itself. For the registry metadata: `tests/mcp/registry-guard.test.ts` requires every tool to have some preview budget or a written exemption, but holds no budget to its value, and no test holds the `kind` of every tool.
8. `tests/mcp/` runs once per server mode (`scripts/test-mcp-modes.ts`); `tests/contract/` runs once. `tests/helpers/temp-dir.ts` exports `tempDirs()`, the factory for temporary directories that a test file is guaranteed to remove.
9. `bun run fmt:check` formats `**/*.{ts,js,json}`; a `.txt` file is not formatted. `.gitattributes` gives every text file line feeds in every checkout.
10. Scripts with a write form and a check form that share one code path, with a run function that takes a root and output sinks: `scripts/link-ratchet.ts`.
11. `CLAUDE.md` sections in order: "Versioning", "Codex plugin mirrors", "Feature catalog", "Module conventions", "Hermes plugin schemas", "Windows test shards", "Languages", "Git hooks". The change `cli-surface-snapshot` adds a section "CLI surface snapshot" between "Feature catalog" and "Module conventions"; it does not touch the place this change edits. The directory `tests/contract/snapshots/` does not exist in the tree this change was written against; `cli-surface-snapshot` creates the same directory for its own files, and either of the two may merge first.
12. Importing `src/mcp/tools.ts` in a fresh process takes about 0.2 seconds; rendering takes a few milliseconds.

## Goals / Non-Goals

**Goals:**

1. A recorded state of the `tools/list` answer of the default server: every tool in order with its name, description, input schema and output schema, byte for byte.
2. A recorded state, per named profile, of the tools it lists (in order), hides and withholds, such that the first file and this one determine the `tools/list` answer of every profile, the writer server included.
3. A recorded state of the registry metadata a host never receives but that decides behaviour: the `kind` of every tool (its dispatch class, which decides whether calls are serialised as writes), its `previewBudget` and its `hidden` mark. The planned split of the registry into several files must not be able to change any of them unnoticed.
4. A recorded state of the resource and resource template descriptors.
5. A test that fails on any byte of difference, that proves the rendered texts are what real server objects answer, and that states the file, the first differing line and the update command.
6. One update command.
7. A check cheap enough for every pull request on Linux and on the Windows shards: in process, no child process.

**Non-Goals:**

1. The tools of the dream work server (see "Context" item 6). Their three names stay held by the feature catalogue.
2. The instruction text of `initialize`: already recorded by an existing test.
3. The handlers of the tools and what a call does.
4. Capability windows other than the ones of the named profiles (`--allow-tool`, `--disable-tool`, `--max-tools`, a host target).
5. The behaviour of `tools/call`, `resources/read` and the HTTP transport.
6. Any change under `src/` or `plugins/`, to the Hermes vendoring, to the existing tests, to `package.json` or to `docs/catalog/`, or to `.github/` apart from `.github/windows-test-timings.json` when Decision 10 item 1 requires it.

## Decisions

### Decision 1. Files

| Path | Kind | Holds |
| --- | --- | --- |
| `scripts/mcp-surface.ts` | new | the renderers, the snapshot table, the run function and the entry |
| `tests/contract/mcp-surface.test.ts` | new | the test |
| `tests/contract/snapshots/mcp-tools.txt` | new, generated | the `tools/list` answer of the full scope (Decision 2) |
| `tests/contract/snapshots/mcp-profiles.txt` | new, generated | the tool sets of the named profiles (Decision 3) |
| `tests/contract/snapshots/mcp-registry-meta.txt` | new, generated | the registry metadata of every tool (Decision 4) |
| `tests/contract/snapshots/mcp-resources.txt` | new, generated | the resource lists (Decision 5) |
| `CLAUDE.md` | edited | one new section (Decision 9) |

No other deliverable changes, apart from `.github/windows-test-timings.json` when Decision 10 item 1 requires it. The directory `tests/contract/snapshots/` is created when it does not exist; when another change created it first, its files are left alone.

Relation to the change `cli-surface-snapshot`: the two have independent scripts, tests and generated files, so neither reads or writes a file of the other. They do meet in two shared files: both add a section to `CLAUDE.md`, at different anchors that do not touch, and either may fold a timing into `.github/windows-test-timings.json`, where the later one is rebased on the latest base and the timing script is run again so that both entries are kept. With that, they merge in either order and each holds whichever comes first.

### Decision 2. The format of `mcp-tools.txt`

Text in UTF-8 with line feeds, ending with exactly one line feed:

1. Two header lines, exactly:

   ```
   # Open Second Brain MCP tools: the `tools/list` answer of the default server.
   # Generated by `bun run scripts/mcp-surface.ts`; never edit by hand.
   ```

2. Then `JSON.stringify({ tools }, null, 2)`, where `tools` is the wire projection of the given table: for every tool whose `hidden` is not `true`, in table order, an object with the keys `name`, `description`, `inputSchema` and, only when the definition has one, `outputSchema`, in that order. Keys inside the schemas keep the order the code gives them. Characters beyond ASCII are written as they are.

The wire projection is one exported function of the script, `wireTool(definition)`, used by `renderMcpTools` and by the test.

The renderer refuses, by throwing an error that names the tool, what the file could not hold without loss. The check is made on the wire projection only, never on the definition, whose `handler` is a function by design. Refused are: a table in which two tools share a name; and a projection that holds, at any depth of `inputSchema` or `outputSchema`, a value JSON cannot state: anything other than a string, a finite number, a boolean, `null`, an array without holes or a plain object; a property that is present with the value `undefined`; an object or array that contains itself. The walk keeps the set of objects on its current path and refuses one it meets again, before anything is serialised. Such a value would otherwise vanish from the file, or end the program, without naming the tool.

### Decision 3. The format of `mcp-profiles.txt`

Text with line feeds and no blank line, ending with exactly one line feed:

1. Two header lines, exactly:

   ```
   # Open Second Brain MCP profiles: what each named tool profile lists, hides and withholds.
   # Generated by `bun run scripts/mcp-surface.ts`; never edit by hand.
   ```

2. One block per profile, in the order given (the key order of `TOOL_SURFACE_PROFILES`). The first line is `profile <name> scope <scope>`, with the scope `resolveToolSurface({ profileName: name })` returns.
3. Under it, each indented by two spaces: one line `listed <tool>` per tool the profile's `tools/list` answers, in answer order; then one line `hidden <tool>` per tool that stays callable and is not listed, sorted by code unit order; then one line `withheld <tool>` per tool of the report's `withheld` list, sorted by code unit order.

`profileSurfaces()` computes the tools of a profile as the server computes them: `evaluateToolCapabilities(buildToolTable(scope), { scope, serverName: SERVER_NAME, window })` with the window of the profile when it has one; `listed` are the returned tools whose `hidden` is not `true`, `hidden` the names of the returned tools that are hidden.

An example of the form (the content is an illustration):

```
profile writer scope writer
  listed brain_apply_evidence
  listed brain_pulse
profile catalog scope catalog
  listed second_brain_capabilities
  hidden brain_search
profile minimal scope full
  listed second_brain_capabilities
  withheld vault_health
```

`renderMcpProfiles(surfaces?)` renders its argument, `profileSurfaces()` when none is given. It refuses, by throwing an error that names the offender, a tool name or a profile name that does not match `^[a-z0-9][a-z0-9_-]*$`; the parameter exists so that a test can hand it such a name.

### Decision 4. The format of `mcp-registry-meta.txt`

Text with line feeds and no blank line, ending with exactly one line feed:

1. Two header lines, exactly:

   ```
   # Open Second Brain MCP registry metadata: dispatch class, preview budget and hidden mark of every tool.
   # Generated by `bun run scripts/mcp-surface.ts`; never edit by hand.
   ```

2. One line per tool of the given table, hidden ones included, in table order: `<name> kind=<kind> previewBudget=<budget>`, followed by ` hidden=true` when the definition has `hidden` set to `true`. `<budget>` is the number as `String(n)` prints it, or `none` when the definition has no `previewBudget`.

An example of the form (the content is an illustration):

```
second_brain_status kind=read previewBudget=none
second_brain_query kind=read previewBudget=2000
brain_feedback kind=write previewBudget=none
```

`renderMcpRegistryMeta(table?)` renders its argument, `buildToolTable("full")` when none is given. It refuses, by throwing an error that names the tool: a name that does not match `^[a-z0-9][a-z0-9_-]*$`; a `kind` that is not one of the values of `TOOL_KIND`; a `previewBudget` that is present and is not a finite number above 0; two tools of one name.

The full scope is the table recorded because it holds every tool, and the other scopes reuse the same definitions: the test proves that for every scope of `TOOL_SCOPES` each tool has the `kind` and `previewBudget` of the tool of that name in the full table (Decision 7). The `hidden` marks of the catalog scope are recorded by `mcp-profiles.txt`.

### Decision 5. The format of `mcp-resources.txt`

Text in UTF-8 with line feeds, ending with exactly one line feed: two header lines, exactly

```
# Open Second Brain MCP resources: the `resources/list` and `resources/templates/list` answers.
# Generated by `bun run scripts/mcp-surface.ts`; never edit by hand.
```

then `JSON.stringify({ resources: listResources(), resourceTemplates: listResourceTemplates() }, null, 2)`.

### Decision 6. The script

`scripts/mcp-surface.ts` exports:

```ts
export const MCP_SURFACE_UPDATE_COMMAND = "bun run scripts/mcp-surface.ts";

export interface WireTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly outputSchema?: unknown;
}

export function wireTool(definition: ToolDefinition): WireTool;

export interface ProfileSurface {
  readonly name: string;
  readonly scope: ToolScope;
  readonly listed: ReadonlyArray<ToolDefinition>;
  readonly hidden: ReadonlyArray<string>;
  readonly withheld: ReadonlyArray<string>;
}

export function profileSurfaces(): ReadonlyArray<ProfileSurface>;

export function renderMcpTools(table?: ReadonlyArray<ToolDefinition>): string;
export function renderMcpProfiles(surfaces?: ReadonlyArray<ProfileSurface>): string;
export function renderMcpRegistryMeta(table?: ReadonlyArray<ToolDefinition>): string;
export function renderMcpResources(): string;

export const MCP_SNAPSHOT_HEADER_LINES = 2;

export interface McpSurfaceSnapshot {
  readonly path: string;
  readonly render: () => string;
}

export const MCP_SURFACE_SNAPSHOTS: ReadonlyArray<McpSurfaceSnapshot>;

export interface McpSurfaceRunOptions {
  readonly root: string;
  readonly check: boolean;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly snapshots?: ReadonlyArray<McpSurfaceSnapshot>;
}

export function runMcpSurface(options: McpSurfaceRunOptions): number;
```

`renderMcpTools` and `renderMcpRegistryMeta` render their argument, `buildToolTable("full")` when none is given; the parameters exist so that a test can hand them a small table.

1. `MCP_SURFACE_SNAPSHOTS` has four entries, in this order: `tests/contract/snapshots/mcp-tools.txt`, `mcp-profiles.txt`, `mcp-registry-meta.txt`, `mcp-resources.txt`, each with its renderer called without an argument. Paths are relative to the repository root with forward slashes.
2. `runMcpSurface` renders each snapshot of `options.snapshots` (`MCP_SURFACE_SNAPSHOTS` when absent) once and compares it with the file under `options.root`. The parameter exists so that a test can run the same comparison with renderers over a table it builds itself. The comparison is the same code in both forms.
   - Comparison. The rendered text is encoded as UTF-8 and compared with the bytes of the file. The two are the same only when the bytes are equal; nothing is decoded to decide it.
   - Write form (`check` false): a file that is missing or differs is written with the encoded bytes (its directory is created when missing), and a line `wrote <path>` goes to stdout; an unchanged file is left alone and a line `unchanged <path>` goes to stdout. Returns 0.
   - Check form (`check` true): nothing is written. Each file that is not the same gets exactly one of three diagnostics on stderr. A file that does not exist: `<path>: missing`. A file whose bytes are not valid UTF-8 (a decoder in fatal mode rejects them): `<path>: not valid UTF-8`. Any other file that differs: `<path>: differs at line <n>`, then `  recorded: <line of the file>` and `  rendered: <line the code renders>`, by the line rule below. After the files, when any was not the same, one line: `The MCP surface differs from its snapshot. If the change is intended, run: bun run scripts/mcp-surface.ts and commit the snapshot files.` Returns 1 when any file was not the same, else 0.
   - The line rule, used only for the diagnostic of two valid texts with different bytes. Each text is cut into lines after at most one final line feed is removed from it, and the lines are compared by position, counted from 1. The first position at which the two lines differ, or at which one side has no line, is `<n>`; a side that has no line at that position is printed as `<end of file>`. When all lines are equal, the texts differ only in the final line feed: `<n>` is the number of lines plus 1, the side that ends with a line feed is printed as `<final line feed>` and the other as `<end of file>`. A carriage return is an ordinary character of a line, so a file checked out with other line ends differs at line 1.
   - `<path>` in every message is the path of the snapshot relative to the repository root with forward slashes, on every platform; the file is opened through `join(options.root, ...)` of the platform.
3. The entry, guarded by `import.meta.main`, calls `runMcpSurface` with the repository root (the parent of the script's directory), `check` true when the arguments hold `--check`, and the process streams, and exits with the returned code. An argument other than `--check` prints a usage line to stderr and exits with code 2.
4. The script imports from `src/mcp/tools.ts`, `src/mcp/tool-contract.ts`, `src/mcp/capabilities.ts`, `src/mcp/profiles.ts`, `src/mcp/protocol.ts` (for `SERVER_NAME`) and `src/mcp/resources.ts`. It constructs no server, reads no configuration, no vault and no environment variable, and writes only the four files.
5. The comparison code repeats what `scripts/cli-surface.ts` of the change `cli-surface-snapshot` holds, when that change is merged first. The repetition is intended, so that neither script depends on the other.

### Decision 7. The test

`tests/contract/mcp-surface.test.ts` runs in process and starts no child process. Temporary directories come from `tempDirs()` of `tests/helpers/temp-dir.ts`. No case edits a tracked file.

Three helpers of the test read the rendered texts back, so that every comparison with the product goes through the text a snapshot file would hold:

1. `body(text)` returns the text after its first `MCP_SNAPSHOT_HEADER_LINES` lines.
2. `parseProfiles(text)` reads the format of Decision 3 into, per profile in order, `name`, `scope` and the three name lists `listed`, `hidden`, `withheld` in file order; a line it cannot read throws.
3. `parseMeta(text)` reads the format of Decision 4 into, per tool in order, `name`, `kind`, `previewBudget` (a number or the absence of one) and `hidden`; a line it cannot read throws.

`answerFromTexts(profile, toolsText?, profilesText?)` rebuilds the `tools/list` answer of a profile from two rendered texts alone, `renderMcpTools()` and `renderMcpProfiles()` when none is given: the `tools` of the parsed body of the tools text are indexed by name, and the answer is `{ tools }` with, for every name of the `listed` list of that profile in the parsed profiles text, in that order, the indexed entry; a listed name with no entry throws.

Seven server objects are built, each on its own temporary vault, once for the whole file: one per named profile with `new MCPServer({ vault }, { scope, capabilityWindow })` from `resolveToolSurface` (the window only when the profile has one); the default server, `new MCPServer({ vault })`, with no runtime option at all; and the writer server as the plugin manifests start it, `new MCPServer({ vault }, { scope: "writer" })`.

| Case | Asserts |
| --- | --- |
| the recorded MCP surface matches the code | `runMcpSurface` with the repository root and `check` true returns 0; on failure the assertion message is the captured stderr text |
| the rendered tools are what the default server answers | `JSON.stringify` of the `tools/list` result of the default server equals `JSON.stringify(JSON.parse(body(renderMcpTools())))`, so every name, description and schema passes through the rendered text, key order included |
| the two texts rebuild the answer of every profile (one case per profile) | `JSON.stringify` of the `tools/list` result of that profile's server equals `JSON.stringify(answerFromTexts(profile))` |
| a wrong text does not rebuild the answer | for the profile `full`: with a tools text rendered from a copy of the table in which one description is changed, with one rendered from a copy in which one input schema lost a property, and with a profiles text rendered from surfaces in which one listed tool is dropped, `JSON.stringify(answerFromTexts(...))` differs each time from the serialised answer of that profile's server |
| the profiles `full` and `writer` are the two registered servers | the `tools/list` result of the default server equals, as serialised text, that of the server of the profile `full`; the result of the writer server that of the profile `writer` |
| every server answers the rendered resources (one case per profile) | on that profile's server, the results of `resources/list` and `resources/templates/list`, joined into `{ resources, resourceTemplates }`, equal as serialised text `JSON.stringify(JSON.parse(body(renderMcpResources())))` |
| the rendered metadata is the registry | `parseMeta(renderMcpRegistryMeta())` has exactly the names of `buildToolTable("full")` in the same order, with the `hidden` mark of each; and for every scope of `TOOL_SCOPES` and every tool of `buildToolTable(scope)`, `kind` and `previewBudget` equal the parsed values of the tool of that name |
| the rendered profiles are the registry | `parseProfiles(renderMcpProfiles())` has the profile names of `Object.keys(TOOL_SURFACE_PROFILES)` in that order; for each, `listed` together with `hidden` and `withheld` holds every tool name of `buildToolTable(scope)` for the scope of that profile exactly once, and nothing else |
| a small table renders to the documented tools form | `renderMcpTools` of a table of three hand-built definitions (one with an output schema, one with a nested input schema, one with `hidden` true) equals a literal string written in the test, in which the hidden tool does not appear and `kind`, `previewBudget` and `handler` do not appear |
| small surfaces render to the documented profiles form | `renderMcpProfiles` of two hand-built surfaces (one with listed and hidden tools, one with listed and withheld tools, the hidden and withheld names given unsorted) equals a literal string written in the test, with those names sorted |
| the metadata of a small table renders to the documented form | `renderMcpRegistryMeta` of a hand-built table of three tools (one `read` without budget, one `write` with budget 2000, one hidden) equals a literal string written in the test |
| a changed kind or budget changes the metadata | the same table with one `kind` flipped, and with one `previewBudget` changed, each render a different string |
| the wire projection keeps key order and drops registry metadata | `wireTool` of a hand-built definition with `kind`, `previewBudget`, `hidden` and `handler` returns only `name`, `description`, `inputSchema`, and `outputSchema` when present, in that order |
| a wire projection JSON cannot state is refused (table-driven, one case per row; each asserts that `renderMcpTools` throws and that the message names the tool) | two tools of one name; an input schema that holds a function; an input schema with a property whose value is `undefined`; an input schema with a non-finite number; an input schema with a sparse array; an input schema that contains itself; an output schema that holds a function; an output schema that contains itself |
| metadata the format cannot hold is refused | `renderMcpRegistryMeta` throws for a `kind` outside `TOOL_KIND`, for a `previewBudget` of 0, for one that is not finite and for two tools of one name |
| a name the profiles format cannot hold is refused | `renderMcpProfiles` of a hand-built surface whose name holds a space, and of one that lists a tool whose name holds a space, each throw |
| the write form creates the files | on an empty temporary root the write form returns 0 and the four files exist with the encoded rendered content |
| the check form passes on what the write form wrote | check on that root returns 0 and stderr is empty |
| a changed description in the registry fails the check on the tools file only | on a temporary root that the write form filled, check with `snapshots` set to the four paths with renderers over a copy of `buildToolTable("full")` in which one description is changed (`renderMcpTools(copy)`, `renderMcpRegistryMeta(copy)`, and the two unchanged renderers) returns 1; stderr names `mcp-tools.txt` with the line of that description and the update command, and names no other file |
| a changed kind in the registry fails the check on the metadata file only | the same with a copy in which only the `kind` of one tool is flipped: check returns 1; stderr names `mcp-registry-meta.txt` with the line of that tool, and does not name `mcp-tools.txt` |
| a changed line in a file fails the check | after one line of `mcp-tools.txt` in the temporary root is replaced, check returns 1 and stderr holds the path with forward slashes, `differs at line` and the right line number |
| a missing file fails the check | after `mcp-profiles.txt` is removed, check returns 1 and stderr holds `mcp-profiles.txt: missing` and no `differs at line` for that file |
| a truncated file fails the check | after the last line of `mcp-resources.txt` is removed while the text still ends with a line feed, check returns 1 and the `recorded:` line of stderr holds `<end of file>` |
| a missing final line feed fails the check | after only the final line feed of `mcp-registry-meta.txt` is removed, check returns 1; the reported line number is the number of lines plus 1, the `recorded:` line holds `<end of file>` and the `rendered:` line holds `<final line feed>` |
| bytes that are not UTF-8 fail the check | after the byte 0xFF is appended to `mcp-profiles.txt`, check returns 1 and stderr holds `mcp-profiles.txt: not valid UTF-8` |
| the check form writes nothing | after a failing check the bytes of the files of the temporary root are unchanged |

The first case is the gate. The server cases bind the rendered texts, not only the functions behind them, to the product: a renderer that dropped a description, a schema or a profile block would fail them. They need no snapshot file. The remaining cases prove that the gate can fail.

### Decision 8. The update command

The update command is `bun run scripts/mcp-surface.ts`. It is run from the repository root, rewrites the four files and prints which of them changed. `bun run scripts/mcp-surface.ts --check` is the same comparison without writing. No `package.json` script is added and no CI step: the test is the gate, and it runs wherever the suite runs.

A pull request that changes a tool definition, a profile or a resource descriptor on purpose runs the update command and commits the snapshot files with the change. When the changed tool is one of `MEMORY_TOOLS`, the Hermes vendoring of `CLAUDE.md` "Hermes plugin schemas" is done as well; this change does not replace it.

### Decision 9. The section in `CLAUDE.md`

`CLAUDE.md` gains this section, placed directly after the section "Hermes plugin schemas" and before "Windows test shards":

````markdown
## MCP surface snapshot

`tests/contract/snapshots/mcp-tools.txt` records the `tools/list` answer
of the default MCP server (every tool in order with its description and
schemas), `mcp-profiles.txt` records which tools each named tool profile
lists, hides and withholds, `mcp-registry-meta.txt` records the `kind`,
`previewBudget` and `hidden` mark of every tool, and `mcp-resources.txt`
records the resource lists. `tests/contract/mcp-surface.test.ts` fails on
any difference from what the code produces. After an intended change to a
tool definition, a profile or a resource descriptor, run:

```
bun run scripts/mcp-surface.ts
```

and commit the changed snapshot files in the same pull request. Never
edit them by hand. A snapshot diff that was not intended is a change of the
surface to undo, not a file to regenerate. A tool of `MEMORY_TOOLS` is
re-vendored for Hermes as well (the section above).
````

No other part of `CLAUDE.md` changes. The anchor holds whether or not the section "CLI surface snapshot" of the change `cli-surface-snapshot` is already in the file: that section lies before "Module conventions".

### Decision 10. Cost, changelog and version

1. The test file runs within 3000 milliseconds on Linux: one import of the tool registry, seven server objects on temporary vaults (one per named profile, the default server and the writer server), no child process. If the Windows shards of the pull request report the new test file above 5000 milliseconds, the run is folded into `.github/windows-test-timings.json` with `.github/scripts/windows-timings.sh <run-id>` as `CLAUDE.md` "Windows test shards" says, and the changed timing file is part of the pull request; that is the only case in which a file under `.github/` changes.
2. No version bump and no release heading. No line under `## [Unreleased]` of `CHANGELOG.md`: that section lists what a user of the product can observe, and this change adds a test and a development script.
3. No entry in `docs/catalog/`: no command, tool, hook, skill or setting is added.

## Risks / Trade-offs

1. `mcp-tools.txt` is about 290 kilobytes and changes with every edited description. Accepted: the diff is one line per changed value, and it is the statement of what changed for hosts.
2. Two branches that edit the same tool conflict in the snapshot as they do in the source; the conflict is resolved by running the update command after the merge.
3. The script's projection repeats four lines of `src/mcp/server.ts`. The server cases of the test hold the two together; a field the server adds to the answer fails those cases until the projection follows.
4. The snapshot records what is listed and how a tool is classed, not what a call does. A handler that stops honouring its schema is not caught here.
5. The dream work server is left out. Its tools change rarely and are held by name; a later change can record them once their definitions are reachable without a store.
6. A tuned preview budget is now a one-line snapshot change. That is the intent: the value decides when a result is cut to a preview, and the diff shows it.
