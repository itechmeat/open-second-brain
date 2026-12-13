# Design

## Context

Paths are relative to the repository root. The figures were measured on the base that already has commands and tools registered by owning module, using `scripts/boundaries/graph.ts`. They are the reference for every comparison below.

`src/core/brain/sessions/` holds 16 source files, 3875 lines: the session formats (`types.ts`, `read-lines.ts`, the adapters `claude.ts`, `codex.ts`, `grok.ts`, `hermes.ts` and `opencode.ts`, `registry.ts`, `head.ts`, `session-files.ts`), two readers that other features use (`dream-transcript.ts`, `validate-feedback.ts`) and the import pipeline (`import.ts`, `discover.ts`, `mining-census.ts`, `checkpoint.ts`).

The catalogue plans `core/brain/sessions` as one module: layer host, tier 1, marked as a hypothesis. It is fed by this unit, `core/discipline`, `core/brain/agent-backend` and six flat-root groups, 55 files in all. No file of the unit is in a file cycle.

| Fact | Value |
| --- | --- |
| Source files outside the unit that it imports | 35. One is the `core/paths` shim `src/core/brain/time.ts`, and 34 are in no declared module. Two of the 34 are planned for `core/store`, both imported by `discover.ts` |
| Source files outside the unit that import it | 12, by 35 edges |
| Test and hook files that import it | 52, by 89 edges |
| Files loaded at run time | `import.ts` 302, `mining-census.ts` 276, `discover.ts` 244, `checkpoint.ts` 104. Each other file of the unit loads at most 11 |

The last row drives Decision 4. A door re-exports each file it names, so code that imports the door also loads the import pipeline.

## Decision 1. Declare the unit in place

Add `src/core/brain/sessions/module.json` (`{"layer": "host", "tier": 1, "allow": ["core/paths"], "exceptions": [...]}`, with no `forbidExternal`) and `src/core/brain/sessions/index.ts`.

- **No relocation.** The 16 files keep their paths, so no shim is created.
- **No claims.** The other 39 files of the planned row are left out of this change. The three flat-root files the unit imports have storage and audit dependencies of their own; `session-recall.ts` alone has 1667 lines.
- **One door.** Rule L2 forbids splitting a module, so the formats and the pipeline share one door.

Rejected: claiming all 55 files, a relocation of size L, too large for a pilot; moving the four pipeline files out to give the formats a light door, which contradicts the catalogue row (open question 3).

## Decision 2. Declared dependencies

In `checkpoint.ts`, `discover.ts` and `import.ts`, replace `isoSecond(d)` and `isoDate(d)` from the shim with `isoSecondAt({ nowMs: d.getTime() })` and `isoDateAt({ nowMs: d.getTime() })` from `src/core/paths/index.ts`. Each call keeps the `Date` it already holds. This is step two of R3 for these three importers, and it makes the module's clock explicit.

Every other imported file is in no declared module and gets one `exceptions` entry. The `until` text depends on the file's planned owner:

| Planned owner | Files, relative to `src/core/` | `until` |
| --- | --- | --- |
| `core/fs` | `fs-atomic.ts`, `path-safety.ts` | `<owner> is declared with this file` |
| `core/paths` | `agent-identity.ts`, `brain/path-constants.ts`, `brain/types.ts`, `brain/vault-identity.ts` | as above |
| `core/integrity` | `brain/dedup-hash.ts` | as above |
| `core/store` | `brain/sync-lockfile.ts`, `state/machine-state.ts` | as above |
| `core/brain/policy` | `brain/safeguard.ts` | as above |
| `core/audit` | `brain/continuity/store.ts`, `brain/dedup-telemetry.ts`, `brain/lineage/ledger.ts`, `brain/lineage/resolve.ts`, `brain/lineage/types.ts` | as above |
| `core/claims` | `brain/fact-extract.ts` | as above |
| `core/rules` | `brain/extract-signals.ts`, `brain/signal.ts`, `brain/trust/assess-rule-quality.ts` | as above |
| `core/brain/notes` | `brain/inline.ts` | as above |
| `core/sources` | `brain/capture-boundary.ts`, `brain/ingest/content-manifest.ts`, `brain/provenance/content-class.ts` | as above |
| `core/brain/link-graph` | `brain/link-graph/session-mining.ts` | as above |
| `core/dream` | `brain/dream-queue/dream-session.ts` | as above |
| `core/board` | `board/machine-settings.ts`, `board/regular-file.ts` | as above |
| `core/surface` | `surface/skill-offer.ts` | as above |
| `core/machine` | `runtime/host-facts.ts` | as above |
| this module | `brain/import-census.ts`, `brain/session-mining-ledger.ts`, `brain/session-recall.ts` | `this file is claimed into core/brain/sessions` |
| none yet | `brain/checkpoint-store.ts`, `brain/progress.ts` | `a module claims this file` |

That makes 34 entries. M2 ends each entry in the change that declares its owner. The command under "Records" prints the list from the graph, and the declaration must hold exactly that list.

## Decision 3. The door

The door exports by name each name that a source file outside the unit imported from it on the base. It exports nothing else. Later migrations then change only a specifier, and the inventory can be checked. Names that only tests use stay private.

| File | Values | Types |
| --- | --- | --- |
| `import.ts` | `importSession`, `importSessionPath`, `IMPORT_WRITE_MODE` | |
| `discover.ts` | `discoverSessions`, `discoveryGap`, `readSessionLedger`, `recordSessionImports`, `runtimeForPath` | `RuntimeCoverage`, `SessionDiscovery`, `SessionImportRecord` |
| `mining-census.ts` | `buildMiningCensus`, `minedTurnMaterial` | `SessionMiningCensus` |
| `checkpoint.ts` | `SESSION_RESUME_DISCARD` | `SessionResumeDiscard` |
| `types.ts` | `SESSION_ADAPTER_ID`, `SESSION_ADAPTER_IDS`, `SESSION_FILE_EXTENSION`, `SESSION_TIMESTAMP_UNKNOWN`, `SessionImportError`, `isSessionAdapterId` | `SessionAdapterId`, `SessionTurn` |
| `registry.ts` | `SESSION_ADAPTER_REGISTRY`, `detectAdapterFromHead`, `getAdapter`, `sessionAdapterFormatChoices` | `SessionAdapterRegistry` |
| `head.ts` | `readSessionDetectHead` | |
| `dream-transcript.ts` | `isDreamSessionTranscript` | |
| `session-files.ts` | `sessionFilesUnder` | |
| `validate-feedback.ts` | `validateBrainFeedbackInput` | |

The table lists 25 values and 8 types. `isSessionAdapterId` is forwarded from `types.ts`, where it is defined. Types use whole `export type` statements.

## Decision 4. Which importers use the door

An outside importer moves to the door as a whole file, and only when all three conditions hold:

1. It is not planned into this module. After a claim it would import its own door, which D4 forbids.
2. The module cannot reach it. Otherwise the move closes a cycle.
3. No load point loads more files. A load point is `src/cli/main.ts`, `src/mcp/index.ts`, `src/openclaw/index.ts`, a top-level file of `hooks/`, or the target of a dynamic import.

| Importer | Moves | Reason on the base |
| --- | --- | --- |
| `src/cli/brain/verbs/import-session.ts` | yes | It is the module's own command and already loads every file |
| `src/core/brain/handoff.ts` | yes | Its import is type-only |
| `src/core/brain/export-transcripts.ts`, `session-lifecycle.ts`, `session-recall.ts` | no | Planned into this module. The module can also reach `session-recall.ts` |
| `src/core/runtime/host-facts.ts` | no | The module can reach it. Catalogue hypothesis 16 moves its two constants and type lower |
| `src/core/board/provenance.ts`, `session-logs.ts`, `capture-health.ts` | no | Up to 57 more files in seven hooks and the MCP entry. Hypothesis 17 cuts these imports |
| `src/core/brain/recompile.ts` | no | The MCP entry would load 4 more files, the `refresh` and `hygiene` verbs up to 57 |
| `src/mcp/brain/feedback-tool.ts` | no | The MCP entry would load 4 more files |
| `src/cli/brain/verbs/handoff.ts` | no | The `handoff` verb would load 57 more files |
| `hooks/backlog-nudge.ts` | no | Its dynamic import would load the whole pipeline |

The edges of the "no" rows are recorded at declaration, and so are those of the 51 test files (D5). Tests are not rewritten.

## Decision 5. Commands and tools

Of the commands in `src/cli/registrations/core/brain/sessions.ts`, only `brain import-session` reaches the 16 files, through `src/cli/brain/verbs/import-session.ts`, which now calls the door. The other commands there and the six tools in `src/mcp/registrations/core/brain/sessions.ts` call flat-root files of the planned row; their handlers change when those files are claimed. `handoff` (registered by `core/delivery`) and `brain_feedback` (by `core/rules`) are outside consumers under Decision 4. No registration file changes.

## Decision 6. Contract page and tests

`docs/modules/core/brain/sessions.md`, at most 80 lines. **State:** the import ledger of each vault, and per-import resume checkpoints removed when an import completes; the signals it writes belong to the modules it calls; one process-wide counter of retained line-reader bytes, for measurement, depends on no vault. **Promises:** five, in the order of the spec requirements from "A log's format" to "Vaults do not affect each other".

Every new test imports the module only through its door. Vaults are temporary, from `tempDirs()` in `tests/helpers/temp-dir.ts`. Each call passes its vault, `host` and `now` explicitly.

| Test | Proves |
| --- | --- |
| `tests/contract/sessions-door.test.ts` | The Decision 3 inventory, value and type names, in the way `tests/contract/kernel-doors.test.ts` checks it, and that `lineReaderRetainedBytes` stays private |
| `tests/contract/sessions-promises.test.ts` | One `describe` for each numbered promise, using the logs in `tests/fixtures/sessions/` and a signal-bearing log built like those in `tests/core/brain.sessions.import.test.ts` |
| `tests/cli/import-session-door.test.ts` | `brain import-session <log> --vault <v> --dry-run --json` through `runCli` from `tests/helpers/run-cli.ts`, in process, reports the counters that `importSessionPath` reports through the door, and leaves the vault byte-identical |

T4 does not require the two-vault promise of a host module. It is kept because later portable modules owe it, and because it would expose state kept at module level by the pipeline's dependencies.

## Decision 7. Records

- **Baseline.** Run `bun run boundaries:update -- --base origin/main`. It records D1 entries for the 117 edges of Decision 4 in these partitions under `boundaries/baseline/`: `core/brain/sessions`, `core/board`, `core/brain`, `core/runtime` (a new file), `mcp` and `cli`. It removes the three R4 entries of the sessions partition and adds `module core/brain/sessions` to `boundaries/recorded.txt`. Nothing else grows, and `boundaries/cycle-cuts.jsonl` does not change.
- **Catalogue.** In `docs/module-catalogue.json` and `docs/module-catalogue.md`, the row takes `allow: ["core/paths"]`. The status names five declared directories. Hypothesis 17 adds that the unit is declared alone with 34 exceptions, and that the other feeders join when they are claimed.
- **Package.** `package-files.txt` gains the door and the declaration (`bun run scripts/pack-manifest.ts --write`).
- **OpenClaw bundle.** Rebuild `openclaw/index.js`, and include it only if its output changes.

To list the dependencies, run the following from the repository root. On the final tree it prints `allow core/paths` and 34 `exception` lines.

    bun -e '
    import { buildGraph } from "./scripts/boundaries/graph.ts";
    const g = buildGraph("."), unit = new Map(g.files.map(f => [f.path, f.unit]));
    const declared = new Set(g.units.filter(u => u.declared).map(u => u.name)), out = new Set();
    for (const e of g.edges)
      if (!e.external && unit.get(e.from) === "core/brain/sessions" && unit.get(e.to) !== "core/brain/sessions")
        out.add(declared.has(unit.get(e.to)) ? "allow " + unit.get(e.to) : "exception " + e.to.slice(4));
    console.log([...out].sort().join("\n"));'

The inner-edge count prints, for source files and for importers outside `src/`, the files and edges that reach an inner file of the module. On the base it prints `source 12 35` and `importers 52 89`. On the final tree it prints `source 10 28` and `importers 52 89`, which are the 117 recorded edges.

    bun -e '
    import { buildGraph } from "./scripts/boundaries/graph.ts";
    const g = buildGraph("."), dir = "src/core/brain/sessions/", inside = p => p.startsWith(dir);
    for (const [label, edges] of [["source", g.edges], ["importers", g.importerEdges]]) {
      const x = edges.filter(e => !e.external && inside(e.to) && e.to !== dir + "index.ts" && !inside(e.from));
      console.log(label, new Set(x.map(e => e.from)).size, x.length);
    }'

The following load-point listing prints one line per load point: the point and the number of files its static value imports load.

    bun -e '
    import { buildGraph } from "./scripts/boundaries/graph.ts";
    const g = buildGraph("."), next = new Map();
    const points = new Set(["src/cli/main.ts", "src/mcp/index.ts", "src/openclaw/index.ts"]);
    for (const e of [...g.edges, ...g.importerEdges]) {
      if (e.external) continue;
      if (e.kinds.includes("value")) next.set(e.from, [...(next.get(e.from) ?? []), e.to]);
      if (e.kinds.includes("dynamic")) points.add(e.to);
    }
    for (const f of g.importers) if (/^hooks\/[^/]+\.ts$/.test(f)) points.add(f);
    for (const s of [...points].sort()) {
      const seen = new Set([s]), todo = [s];
      while (todo.length) for (const t of next.get(todo.pop()) ?? []) if (!seen.has(t)) { seen.add(t); todo.push(t); }
      console.log(s, seen.size);
    }'

## Acceptance

Run every command on the final tree. To produce a known violation, edit a temporary copy, never the checkout. Make the copy with `git ls-files -co --exclude-standard | tar -cf - -T - | tar -xf - -C "$T/copy"` and link `node_modules` into it.

| Command | Success | Known violation that must fail |
| --- | --- | --- |
| `bun run boundaries:check -- --base origin/main` | Prints `boundaries: ok` and exits 0 | In the copy, run `bun run boundaries:check` after each of three edits. Restoring the inner import in `src/core/brain/handoff.ts` gives D1. Deleting the `brain/progress.ts` exception gives M2. Adding `core/fs` to `allow` gives M2 |
| `bun run boundaries:report -- --json` | `modules` shows 5 declared, 34 exceptions and 6 shims. File cycles are identical to the base | |
| The load-point listing | Output identical on the base and the branch | In the copy, point `src/core/board/provenance.ts` at the door. Hook lines change |
| `bun test tests/contract/sessions-door.test.ts tests/contract/sessions-promises.test.ts tests/cli/import-session-door.test.ts` | All tests pass | In the copy, an extra door export fails the inventory test |
| `python3 -I "$O2B_CATALOGUE_AID" check docs/module-catalogue.json`, then `doc` with both catalogue files | `RESULT pass` | On a copy of the catalogue, a row `allow` of `[]` fails `check` |
| `bun test tests/contract --timeout 60000` and `bun run scripts/{cli,mcp,plugin}-surface.ts --check`, `bun run scripts/store-golden.ts --check` | All pass with snapshots, fixtures and exclusions unchanged | Their existing negative controls |
| `bun run pack:check` | Passes | Its existing tests fail a package list that lacks a path |

## Graduation template

Each later module repeats these steps. The note after each step says what this change did.

1. **Measure** with the graph: the file set, the outgoing targets and their owners, the importers, and the load per file. Here: the Context table.
2. **Claim** flat-root and feeder files into the unit root, using relocations with shims (R1 to R5). Here: none.
3. **Declare** `module.json` with the catalogue's layer and tier. `allow` lists only declared modules. Each other imported file is an exception whose `until` names its owner. Here: 1 allowed module and 34 exceptions.
4. **Rewrite own imports.** Imports of kernel shims go to the kernel doors, with explicit context. Here: three time calls.
5. **Build the door** from the names that outside code imports today.
6. **Move importers** that meet the three conditions of Decision 4. Record the rest. Here: 2 moved and 10 recorded.
7. **Point handlers at the door.** The module's command handlers and tool handlers call the door. Here: one command.
8. **Write the contract page and tests.** A test per promise through the door, an inventory test, an in-process command test, and the two-vault test for any module with state.
9. **Update the records.** The baseline update, the catalogue row, the package list and the bundle.
10. **Accept** with the table above, with one known violation per command.

A module counts as graduated when three things hold. Its `exceptions` list is empty: owners declared bottom-up end each entry, through M2. Nothing in the baseline records an edge into it: sweeps rewrite those importers, and claims turn the planned ones into internal edges. Its shims are removed (R3, step three). This change reaches the declared state only.

## Risks and limits

- **An invalid instant.** The legacy time functions throw `RangeError` on an invalid `Date`. The door throws its own error first. Both throw before any write. No caller passes an invalid instant: event instants are checked first, and `now` defaults to the clock.
- **Paths built from strings.** The graph cannot see a path assembled at run time. Mock paths and censuses that name files of the unit keep working because no file moves.
- **A heavy door.** Ten importers remain on recorded edges until later changes cut or claim them. Open question 3 asks whether the formats deserve a light module of their own.

## Open questions

These are for the pilot review. None of them changes this change.

1. **Graduated in full.** With the base as it is, that state cannot be reached: 34 exceptions and 117 recorded edges remain. Assumption: the pilot reaches the declared state, and the template defines graduation as above.
2. **No dependence on the store.** This premise does not hold. Two exceptions name files of `core/store`, and five name files of `core/audit`. Assumption: they stay as exceptions until those owners are declared.
3. **Splitting the formats.** A portable module for the formats would take `types.ts`, the adapters, `registry.ts`, `read-lines.ts`, `head.ts` and `session-files.ts`. It would sit below `core/board` and `core/machine`, which would settle hypotheses 16 and 17. It would also need `board/regular-file.ts` to move to the kernel. Assumption: no split here.
4. **The feedback validator.** `validate-feedback.ts` validates the input of the `brain_feedback` tool and imports `core/rules`. Assumption: it stays in this module.
