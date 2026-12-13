# Brainstorm

## Problem

Prove that what the MCP server lists did not change unless the change was intended: tool names, their order, descriptions, input and output schemas, in the default server and in the writer server that every plugin manifest registers beside it, and in the other named profiles. The proof must be cheap on every pull request on Linux and Windows, and an intended change must be one command and one readable diff.

## Related work

What already pins the surface, and what each leaves open:

1. `plugins/hermes/_schemas.py` with `tests/python/test_static_schemas.py`: the name, description and input schema of the twelve tools of `MEMORY_TOOLS`, compared with a live server. It covers twelve of 129 tools, no output schema and no order.
2. `bun run catalog:check`: every MCP tool belongs to exactly one feature and is named in `docs/mcp.md`. It knows names only. It computes which profile lists, hides or withholds each tool, but records none of that in a checked-in file.
3. `tests/mcp/scope-filter.test.ts`: the six names of the writer scope, and that its definitions are the same objects as in the full scope.
4. `tests/mcp/catalog-scope.test.ts` and `tests/mcp/profiles.test.ts`: the first pass of the catalog scope and the two window profiles, by hand-written lists.
5. `tests/mcp/registry-guard.test.ts`: length caps of descriptions, a description on every parameter, preview budgets. Rules about form, not a recorded state.
6. `tests/mcp/instruction-segments.test.ts`: the instruction text of each scope, byte for byte against fixtures under `tests/fixtures/instruction-bodies/`. The instruction text is therefore already recorded and is not part of this change.
7. `tests/mcp/resources.test.ts`: the URIs of the resources and templates, not their names and descriptions.
8. No change in flight under `openspec/changes/` records the tool surface.

The gap: descriptions and input schemas of the 117 tools outside the Hermes set, every output schema, the order of the list, a recorded tool set per profile, the dispatch class and preview budget of every tool, and the text of the resource descriptors.

## Doubts

1. Whether to take the snapshot from a live server over stdio, as the Hermes test does. A process start per profile costs seconds on Windows, and the answer is a pure projection of the registry that a test can compare with a real server object in process.
2. Whether the script may construct a server object. It may not: the constructor prunes artifacts and reads machine state, so running the update command in a working tree would touch real state directories. The script uses the registry functions only; the test, inside the sandbox of the suite, proves that a real server answers the same.
3. Whether one file per profile is needed. Every profile lists a subset of the same definitions, so the full list once plus the names per profile determine every answer, provided a test proves that a listed tool serialises identically in every profile.
4. The form of the file. A `.json` file is reformatted by `bun run fmt:check`; one line per tool gives lines of a kilobyte and an unreadable diff. Indented JSON in a text file gives one changed line per changed value.
5. Key order inside a schema. It is part of the bytes a host receives and is kept as the code writes it.
6. Whether the dream work server, the second server of the product with three tools of its own, belongs here. Its `tools/list` depends on the state of a run and its definitions are not exported; reaching them needs a store fixture or a new export in `src/`.
7. Whether tests under `tests/mcp/` are the right home. That directory runs twice, once per server mode; the snapshot needs one run.

## Approaches considered

1. **Extend the Hermes vendoring to all tools.** It is a Python file for a Python plugin, compared through a live process; it would grow twenty times and still skip itself where no launcher is found.
2. **A snapshot matcher of the test runner.** Runner-specific files and an update flag that rewrites every snapshot of a file. A named script and plain files are easier to regenerate and to read.
3. **Indented JSON of the full `tools/list` answer in a text file, a line-oriented file of names per profile, and indented JSON of the resource lists**, rendered in process by a script with a write form and a check form that share one code path; the test calls the check form and, separately, compares the rendered answer with real server objects for every profile. Chosen.
4. **Recording the dispatch class and the preview budget of each tool as well.** They are not sent to a host, but they decide behaviour: the class decides whether a call is serialised as a write, the budget when a result is cut to a preview. `tests/mcp/registry-guard.test.ts` requires some budget or an exemption for every tool and holds no value, and no test holds the class of every tool, so a split of the registry into several files could change either unnoticed. Chosen, in a file of its own, so that the first file stays exactly the answer a host receives.
5. **A CI step and a package script.** Not needed: the test runs with the suite, and both files are edited by other open changes.

## Decision

Four text files under `tests/contract/snapshots/` (the wire answer, the profile sets, the registry metadata, the resource lists), rendered by `scripts/mcp-surface.ts` from `buildToolTable`, `evaluateToolCapabilities`, `TOOL_SURFACE_PROFILES`, `listResources` and `listResourceTemplates`; one test under `tests/contract/` that calls the check form of the script, and that binds the rendered texts, read back by the test, to the answers of real server objects on temporary vaults: one per named profile, the default server and the writer server as the plugin manifests start them. The comparison of files is of bytes. Every proof that the check can fail works on a temporary directory or on a table built as a value; none edits a tracked file. The update command is documented in `CLAUDE.md` and printed on failure.

## Rejected

1. A live server over stdio for the snapshot: slow, and no stronger than the in-process comparison.
2. A server object inside the script: it would touch real state whenever the update command runs.
3. One file per profile with full schemas: five copies of the same definitions.
4. A `.json` snapshot: reformatted by the gate.
5. The tools of the dream work server: not reachable without a store fixture or a new export; its three names stay covered by the feature catalogue.
6. The instruction text: already recorded byte for byte by an existing test.
7. A `CHANGELOG.md` entry: nothing a user can observe changes.
