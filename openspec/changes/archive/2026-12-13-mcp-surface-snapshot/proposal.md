# Proposal

## Why

The MCP server of Open Second Brain answers `tools/list` with 129 tools, each with a name, a description, an input schema and sometimes an output schema. This answer is the contract with every host that connects to the server. Today a recorded copy exists for twelve of those tools only (the ones the Hermes plugin vendors); for the rest, a changed description, a renamed or removed property, a changed `required` list, a different order of tools, a tool removed from a named profile, or a tool whose dispatch class or preview budget changed passes every check as long as the code stays consistent with itself. The tool registry is about to be split into several files, and that work needs a proof that the assembled answer is the same before and after.

## What Changes

1. Four checked-in snapshot files under `tests/contract/snapshots/`: the `tools/list` answer of the default server (`mcp-tools.txt`), the tools each named profile lists, hides and withholds (`mcp-profiles.txt`), the registry metadata of every tool that a host never receives but that decides behaviour, its `kind`, `previewBudget` and `hidden` mark (`mcp-registry-meta.txt`), and the answers of `resources/list` and `resources/templates/list` (`mcp-resources.txt`).
2. An update script, `scripts/mcp-surface.ts`, that renders the four texts from the tool registry and writes them.
3. A test, `tests/contract/mcp-surface.test.ts`, that fails on any byte of difference between the files and what the code renders, proves that the rendered texts are what real servers answer (the default server, the writer server and every named profile), and names the file, the first differing line and the update command on failure.
4. A short section in `CLAUDE.md` that names the files and the command.

No file under `src/` or `plugins/` changes and no behaviour of the product changes. No version bump and no `CHANGELOG.md` entry: the change adds a test and a development script, and nothing a user can observe.

## Capabilities

### New Capabilities

- `mcp-surface-snapshot`: the recorded state of what the MCP server lists (tools with descriptions and schemas, the tool sets of the named profiles, resources and resource templates) and of the registry metadata of every tool and the check that holds the code to it.

## Impact

1. Scripts: `scripts/mcp-surface.ts` (new).
2. Tests: `tests/contract/mcp-surface.test.ts` (new) and four new files in `tests/contract/snapshots/` (the directory is created when it does not exist; the change `cli-surface-snapshot` puts its own files there, and either may merge first).
3. Shared files: `CLAUDE.md` (one new section after "Hermes plugin schemas"). No change to `package.json`, `.github/workflows/ci.yml` or `.githooks/pre-commit`. `.github/windows-test-timings.json` changes only if the Windows shards measure the new test file above five seconds (design Decision 10).
4. Every later pull request that changes a tool definition, a profile or a resource descriptor also commits the regenerated snapshot files. The Hermes vendoring rule of `CLAUDE.md` is unchanged and still applies beside it.
5. Package: nothing this change adds is listed in `package.json` `files`.
6. Bookkeeping: this change's directory is archived inside the same pull request, which adds `openspec/specs/mcp-surface-snapshot/spec.md`.
