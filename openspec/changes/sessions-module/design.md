# Design

## Context

Paths are relative to the repository root. The figures were measured on the base that already has commands and tools registered by owning module, using `scripts/boundaries/graph.ts`, and the branch figures on a scratch copy of the tree with the changes of this design applied. They are the reference for every comparison below.

`src/core/brain/sessions/` holds 16 source files, 3875 lines: the session formats (`types.ts`, `read-lines.ts`, the adapters `claude.ts`, `codex.ts`, `grok.ts`, `hermes.ts` and `opencode.ts`, `registry.ts`, `head.ts`, `session-files.ts`), two readers that other features use (`dream-transcript.ts`, `validate-feedback.ts`) and the import pipeline (`import.ts`, `discover.ts`, `mining-census.ts`, `checkpoint.ts`).

The catalogue plans `core/brain/sessions` as one module: layer host, tier 1, marked as a hypothesis. It is fed by this unit, `core/discipline`, `core/brain/agent-backend` and six flat-root groups, 55 files in all. No file of the unit is in a file cycle.

| Fact | Value |
| --- | --- |
| Source files outside the unit that it imports | 35. One is the `core/paths` shim `src/core/brain/time.ts`, and 34 are in no declared module. Two of the 34 are planned for `core/store`, both imported by `discover.ts` |
| Source files outside the unit that import it | 12, by 35 edges |
| Test and hook files that import it | 52, by 89 edges |
| Files loaded at run time | `import.ts` 302, `mining-census.ts` 276, `discover.ts` 244, `checkpoint.ts` 104. Each other file of the unit loads at most 11 |
| Load points | 316. No load point loads `src/core/paths/index.ts` on the base |

The fourth row drives Decision 4. A door re-exports each file it names, so code that imports the door also loads the import pipeline.

## Decision 1. Declare the unit in place

Add `src/core/brain/sessions/module.json` (`{"layer": "host", "tier": 1, "allow": ["core/paths"], "exceptions": [...]}`, with no `forbidExternal`) and `src/core/brain/sessions/index.ts`.

- **No relocation.** The 16 files keep their paths, so no shim is created. A relocation and a behaviour change never share a pull request (R1), and this change rewrites three time calls, so claims are later pull requests of their own.
- **No claims.** The other 39 files of the planned row are left out of this change. The three flat-root files the unit imports have storage and audit dependencies of their own; `session-recall.ts` alone has 1667 lines.
- **One door.** The catalogue plans one module for this unit. A module for the formats would be a new catalogue row and a relocation to a new unit directory (L4). The catalogue already holds 38 modules below composition, the most its data file allows, so that row needs a decision that raises the ceiling or joins two rows. It is open question 3.

Rejected: claiming all 55 files, a relocation of size L, too large for a pilot; moving the four pipeline files out to give the formats a light door, which contradicts the catalogue row (open question 3).

## Decision 2. Declared dependencies

In `checkpoint.ts`, `discover.ts` and `import.ts`, replace `isoSecond(d)` and `isoDate(d)` from the shim with `isoSecondAt({ nowMs: d.getTime() })` and `isoDateAt({ nowMs: d.getTime() })` from `src/core/paths/index.ts`. Each call keeps the `Date` it already holds. This is step two of R3 for these three importers, and it makes the module's clock explicit.

Every other imported file is in no declared module and gets one `exceptions` entry. The `until` text depends on the file's planned owner:

| Planned owner | Files, relative to `src/core/` | `until` |
| --- | --- | --- |
| `core/fs`, declared | `fs-atomic.ts`, `path-safety.ts` | `this file is claimed into <owner> and the import is rewritten to its door` |
| `core/paths`, declared | `agent-identity.ts`, `brain/path-constants.ts`, `brain/types.ts`, `brain/vault-identity.ts` | as above |
| `core/integrity`, declared | `brain/dedup-hash.ts` | as above |
| `core/store` | `brain/sync-lockfile.ts`, `state/machine-state.ts` | `<owner> is declared with this file` |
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
| this module | `brain/import-census.ts`, `brain/session-mining-ledger.ts`, `brain/session-recall.ts` | `the import is rewritten to the file's claimed path in core/brain/sessions` |
| none yet | `brain/checkpoint-store.ts`, `brain/progress.ts` | `a module claims this file` |

That makes 34 entries. An entry ends in one of two ways. When the owner's unit is declared with the file in it, M2 makes that change resolve the entry. When the file is claimed later into a module that already exists, the entry ends at step two of that relocation, when the import is rewritten to the owner's door or, for a file of this module, to its claimed path. A claim alone ends no entry: by R3 its first step leaves the module's import on the shim at the old path, which lies in no declared module. The three declared owners can never meet the first case, which is why their text names the claim.

No entry names an import that the layers or the catalogue order forbid. Every owner above comes before `core/brain/sessions` in the catalogue and is permitted to a host module, and the two files without an owner are placed when a module claims them. The dependency command under Decision 7 prints the list from the graph, and the declaration must hold exactly that list.

## Decision 3. The door

The door exports by name each name that a source file outside the unit imported from it on the base, counting only importers that meet conditions 1 to 3 of Decision 4. Those three conditions follow from the plan and do not change with the code, so the importers that fail one of them can never take a name from the door. Condition 4 is not counted, because a load figure changes when the module or its importers change. The door exports nothing else, and names that only tests use stay private. Later migrations then change only a specifier, and the inventory can be checked.

| File | Values | Types |
| --- | --- | --- |
| `import.ts` | `importSession`, `importSessionPath`, `IMPORT_WRITE_MODE` | |
| `discover.ts` | `discoverSessions`, `discoveryGap`, `recordSessionImports`, `runtimeForPath` | `RuntimeCoverage`, `SessionDiscovery`, `SessionImportRecord` |
| `mining-census.ts` | `buildMiningCensus`, `minedTurnMaterial` | `SessionMiningCensus` |
| `checkpoint.ts` | `SESSION_RESUME_DISCARD` | `SessionResumeDiscard` |
| `types.ts` | `SessionImportError`, `isSessionAdapterId` | `SessionAdapterId`, `SessionTurn` |
| `registry.ts` | `detectAdapterFromHead`, `getAdapter`, `sessionAdapterFormatChoices` | |
| `head.ts` | `readSessionDetectHead` | |
| `validate-feedback.ts` | `validateBrainFeedbackInput` | |

The table lists 17 values and 7 types, imported on the base by `src/cli/brain/verbs/import-session.ts`, `src/cli/brain/verbs/handoff.ts`, `src/mcp/brain/feedback-tool.ts`, `src/core/brain/recompile.ts` and `hooks/backlog-nudge.ts`. `isSessionAdapterId` is defined in `types.ts` and re-exported by `registry.ts`, from which two importers take it; the door forwards it from `types.ts`, the same binding. Types use whole `export type` statements.

Nine names that outside files import stay private. `SESSION_ADAPTER_REGISTRY`, the type `SessionAdapterRegistry`, `sessionFilesUnder` and `SESSION_TIMESTAMP_UNKNOWN` are imported only by `src/core/brain/export-transcripts.ts`, which is planned into this module. `SESSION_FILE_EXTENSION` is imported only by `src/core/runtime/host-facts.ts`, which the module reaches. `SESSION_ADAPTER_ID`, `SESSION_ADAPTER_IDS`, `readSessionLedger` and `isDreamSessionTranscript` are imported only by such files and by the three files of `core/board`, a domain module whose imports of this module `boundaries/cycle-cuts.jsonl` lists for removal. Their importers keep the edges recorded at declaration. A name that a permitted importer needs later is added to the door, and that addition is stated as a contract change.

## Decision 4. Which importers use the door

An outside importer moves to the door as a whole file, and only when all four conditions hold:

1. It is not planned into this module. After a claim it would import its own door, which D4 forbids.
2. The module cannot reach it. Otherwise the move closes a cycle.
3. Its planned module may import this module by the layers and the order of the catalogue, and no line of `boundaries/cycle-cuts.jsonl` names its edge into the module. Otherwise the move turns a listed cut into an import of the door against the plan: the baseline update rewrites the cut line to target the door.
4. No load point gains a file other than a door of a declared module or a file of a module that this module's `allow` names. A load point is `src/cli/main.ts`, `src/mcp/index.ts`, `src/openclaw/index.ts`, a top-level file of `hooks/`, or the target of a dynamic import.

Every importer that does not move keeps the edges recorded at declaration and names its disposition, the way those edges end: claimed with the row, cut by a hypothesis or by the cut list, a split of the module under a numbered decision or open question, or an accepted load of a stated number of files at a stated load point, approved in the review of the change that moves it. A recorded edge without a disposition is not allowed, so "recorded" never means "for ever".

| Importer | Moves | Condition that fails, measured on the branch | Disposition |
| --- | --- | --- | --- |
| `src/cli/brain/verbs/import-session.ts` | yes | none. It is the module's own command, already loads every file, and gains only the door | |
| `src/core/brain/export-transcripts.ts`, `session-lifecycle.ts`, `session-recall.ts` | no | 1, and 2 for `session-recall.ts` | claimed with the row; the claim and its rewrite make the edges internal |
| `src/core/brain/handoff.ts` | no | 3. Planned into `core/delivery`, a domain module, and the cut list names its type-only edge | cut: `SessionTurn` moves to a module below `core/delivery`, the formats module of open question 3 or another |
| `src/core/runtime/host-facts.ts` | no | 2 and 3. `core/machine` comes before this module, and the cut list names the edge | cut by hypothesis 16 |
| `src/core/board/provenance.ts`, `session-logs.ts`, `capture-health.ts` | no | 3. `core/board` is a domain module, and the cut list names every edge. Condition 4 fails as well: up to 68, 37 and 71 more files at one load point, in three, no and five hooks | cut by hypothesis 17 |
| `src/core/brain/recompile.ts` | no | 4. The MCP entry would load 4 more files, the `refresh` verb 57 | split of the formats under open question 3; it imports only format names |
| `src/mcp/brain/feedback-tool.ts` | no | 4. The MCP entry would load 4 more files | follows the feedback validator under open question 4; if the validator stays, an accepted load of 4 files at the MCP entry |
| `src/cli/brain/verbs/handoff.ts` | no | 4. The `handoff` verb would load 57 more files | split of the formats under open question 3 |
| `hooks/backlog-nudge.ts` | no | 4. Its dynamic import would load 313 files instead of 278 | an accepted load of 35 files at its dynamic import |

The edges of the "no" rows are recorded at declaration, and so are those of the 51 test files (D5). Tests are not rewritten.

## Decision 5. Commands and tools

Of the commands in `src/cli/registrations/core/brain/sessions.ts`, only `brain import-session` reaches the 16 files, through `src/cli/brain/verbs/import-session.ts`, which now calls the door. The other commands there and the six tools in `src/mcp/registrations/core/brain/sessions.ts` call flat-root files of the planned row; their handlers change when those files are claimed. `handoff` (registered by `core/delivery`) and `brain_feedback` (by `core/rules`) are outside consumers under Decision 4. A handler moves to the door only when it meets the four conditions; otherwise it is recorded with a disposition like any importer. No registration file changes.

## Decision 6. Contract page and tests

`docs/modules/core/brain/sessions.md`, at most 80 lines. **State:** the import ledger of each vault, kept in the machine state of that vault, and per-import resume checkpoints removed when an import completes; the signals it writes belong to the modules it calls; one process-wide counter of retained line-reader bytes, for measurement, depends on no vault. **Promises:** five, in the order of the spec requirements from "A log's format" to "Vaults do not affect each other".

Every new test imports the module only through its door. Vaults are temporary, from `tempDirs()` in `tests/helpers/temp-dir.ts`. Each call passes its vault, `host` and `now` explicitly. Expected values come from the fixtures and the inputs a test builds, never from a name the door keeps private.

| Test | Proves |
| --- | --- |
| `tests/contract/sessions-door.test.ts` | The Decision 3 inventory, value and type names, in the way `tests/contract/kernel-doors.test.ts` checks it, and that `lineReaderRetainedBytes` stays private |
| `tests/contract/sessions-promises.test.ts` | One `describe` for each numbered promise, using the logs in `tests/fixtures/sessions/` and a signal-bearing log built like those in `tests/core/brain.sessions.import.test.ts` |
| `tests/cli/import-session-door.test.ts` | `brain import-session <log> --vault <v> --dry-run --json` through `runCli` from `tests/helpers/run-cli.ts`, in process, reports the counters that `importSessionPath` reports through the door, and leaves the vault byte-identical |

The import ledger lies in the machine state of its vault, outside the vault folder, and the door does not export its path. The read-only promise of discovery is therefore proved on two trees: the vault folder and the isolated state root of the test run, which the preload `tests/setup.ts` sets as `XDG_STATE_HOME` on Linux and macOS and as `LOCALAPPDATA` on Windows.

T4 does not require the two-vault promise of a host module. It is kept because later portable modules owe it, and because it would expose state kept at module level by the pipeline's dependencies.

## Decision 7. Records

- **Baseline.** Run `bun run boundaries:update -- --base origin/main`. It records D1 entries for the 118 edges of Decision 4 in six partitions under `boundaries/baseline/`: `core/brain/sessions` 89 (the test and hook edges), `core/brain` 15, `core/board` 9, `cli` 3, `core/runtime` 1 (a new file) and `mcp` 1. It removes the three R4 entries of the sessions partition and adds `module core/brain/sessions` to `boundaries/recorded.txt`. Nothing else grows, and `boundaries/cycle-cuts.jsonl` does not change.
- **Catalogue.** In `docs/module-catalogue.json` and `docs/module-catalogue.md`, the row takes `allow: ["core/paths"]` and keeps the other 19 planned dependencies of the row in its `intended` list: `core/audit`, `core/board`, `core/brain/link-graph`, `core/brain/notes`, `core/brain/policy`, `core/claims`, `core/delivery`, `core/dream`, `core/egress`, `core/fs`, `core/integrity`, `core/machine`, `core/rules`, `core/search`, `core/snapshots`, `core/sources`, `core/store`, `core/surface` and `core/text`. The gate and the measurement aid compare only `layer`, `tier` and `allow` of a declared row with its declaration; an intended entry leaves the list when its module enters `allow`. The status names five declared directories. Hypothesis 17 adds that the unit is declared alone with 34 exceptions, and that the other feeders join when they are claimed.
- **Package.** `package-files.txt` gains the door and the declaration (`bun run scripts/pack-manifest.ts --write`).
- **OpenClaw bundle.** Rebuild `openclaw/index.js`, and include it only if its output changes. The bundle holds no file of the unit today, so no change is expected.

To list the dependencies, run the following from the repository root. On the final tree it prints `allow core/paths` and 34 `exception` lines.

    bun -e '
    import { buildGraph } from "./scripts/boundaries/graph.ts";
    const g = buildGraph("."), unit = new Map(g.files.map(f => [f.path, f.unit]));
    const declared = new Set(g.units.filter(u => u.declared).map(u => u.name)), out = new Set();
    for (const e of g.edges)
      if (!e.external && unit.get(e.from) === "core/brain/sessions" && unit.get(e.to) !== "core/brain/sessions")
        out.add(declared.has(unit.get(e.to)) ? "allow " + unit.get(e.to) : "exception " + e.to.slice(4));
    console.log([...out].sort().join("\n"));'

The inner-edge count prints, for source files and for importers outside `src/`, the files and edges that reach an inner file of the module. On the base it prints `source 12 35` and `importers 52 89`. On the final tree it prints `source 11 29` and `importers 52 89`, which are the 118 recorded edges.

    bun -e '
    import { buildGraph } from "./scripts/boundaries/graph.ts";
    const g = buildGraph("."), dir = "src/core/brain/sessions/", inside = p => p.startsWith(dir);
    for (const [label, edges] of [["source", g.edges], ["importers", g.importerEdges]]) {
      const x = edges.filter(e => !e.external && inside(e.to) && e.to !== dir + "index.ts" && !inside(e.from));
      console.log(label, new Set(x.map(e => e.from)).size, x.length);
    }'

The load-point listing prints, as one JSON object, each load point with the sorted list of files its static value imports load. Redirect it to `"$T/base/load.json"` on the base and to `"$T/head/load.json"` on the branch.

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
    const out = {};
    for (const s of [...points].sort()) {
      const seen = new Set([s]), todo = [s];
      while (todo.length) for (const t of next.get(todo.pop()) ?? []) if (!seen.has(t)) { seen.add(t); todo.push(t); }
      out[s] = [...seen].sort();
    }
    console.log(JSON.stringify(out));'

The load comparison reads both listings from the directory in the exported variable `T`. It prints each file that a load point gains and that is neither a door of a declared module nor a file of a module the declaration's `allow` names, then one summary line. On the final tree it prints `load points 316 added 19 findings 0`: the door at the load point of `src/cli/brain/verbs/import-session.ts`, and `src/core/paths/index.ts` and `src/core/paths/context.ts` at that point and at eight others that reach the three rewritten files. A comparison of sets, not of counts, also catches one file swapped for another.

    bun -e '
    import { readFileSync } from "node:fs";
    import { buildGraph } from "./scripts/boundaries/graph.ts";
    const read = p => JSON.parse(readFileSync(p, "utf8"));
    const base = read(process.env.T + "/base/load.json"), head = read(process.env.T + "/head/load.json");
    const g = buildGraph("."), doors = new Set(g.units.filter(u => u.declared).map(u => "src/" + u.name + "/index.ts"));
    const allow = read("src/core/brain/sessions/module.json").allow.map(a => "src/" + a + "/");
    let added = 0, findings = 0;
    for (const [point, files] of Object.entries(head)) {
      const before = new Set(base[point] ?? []);
      for (const f of files.filter(f => !before.has(f))) {
        added++;
        if (!doors.has(f) && !allow.some(a => f.startsWith(a))) { console.log(point, f); findings++; }
      }
    }
    console.log("load points", Object.keys(head).length, "added", added, "findings", findings);'

## Acceptance

Run every command on the final tree. To produce a known violation, edit a temporary copy, never the checkout. Make the copy with `git ls-files -co --exclude-standard | tar -cf - -T - | tar -xf - -C "$T/copy"` and link `node_modules` into it.

| Command | Success | Known violation that must fail |
| --- | --- | --- |
| `bun run boundaries:check -- --base origin/main` | Prints `boundaries: ok` and exits 0 | In the copy, run `bun run boundaries:check` after each of three edits. Importing `SessionImportError` in `src/cli/brain/verbs/import-session.ts` from `sessions/types.ts` again gives D1. Deleting the `core/brain/progress.ts` exception gives M2. Setting `allow` to `["core/fs", "core/paths"]`, sorted so that M1 does not mask it, gives M2 |
| `bun run boundaries:report -- --json` | `modules` shows 5 declared, 34 exceptions and 6 shims. File cycles are identical to the base | |
| The load comparison | `findings 0` | In the copy, point the session import of `src/mcp/brain/feedback-tool.ts` at the door. The comparison reports inner files of the module at `src/mcp/index.ts` |
| `bun test tests/contract/sessions-door.test.ts tests/contract/sessions-promises.test.ts tests/cli/import-session-door.test.ts` | All tests pass | In the copy, an extra door export fails the inventory test |
| `python3 -I "$O2B_CATALOGUE_AID" check docs/module-catalogue.json`, then `doc` with both catalogue files | `RESULT pass` | On a copy of `docs/module-catalogue.json` alone, a row `allow` of `[]` fails `check`, and `doc` with that copy and an unchanged copy of `docs/module-catalogue.md` fails too |
| `bun test tests/contract --timeout 60000` and `bun run scripts/{cli,mcp,plugin}-surface.ts --check`, `bun run scripts/store-golden.ts --check` | All pass with snapshots, fixtures and exclusions unchanged | Their existing negative controls |
| `bun run pack:check` | Passes | Its existing tests fail a package list that lacks a path |

## Graduation template

Each later module repeats these steps in this order. The note after each step says what this change did. A module's design names every step, and says why when a step does not apply.

1. **Measure** with the graph: the file set, the outgoing targets and their planned owners, the importers with their planned modules, the load per file, and the load-point listing of the base. Here: the Context table and `$T/base/load.json`.
2. **Plan the pull requests.** A relocation never shares a pull request with a behaviour change (R1). Declare in place when the unit root exists and holds the files the door needs; claims then follow as relocation pull requests into the declared module, each adding to `exceptions` the outside files the claimed file imports and recording the R4 entries of its shim. Claim first, in a relocation pull request of its own, only when the unit root does not exist yet. Here: declared in place; the claim of the module's three flat-root files is the next pull request.
3. **Clear what the declaration cannot carry**, before declaring:
   1. Incoming exceptions (M2): every `exceptions` entry of a declared module that names a file of this unit is resolved in the same change, by removing the import or by importing the new door and adding this module to that module's `allow` and catalogue row. A cycle (Y3) is broken first; until then the unit stays undeclared. Here: none, since no declared module holds an exception.
   2. Imports against the plan: an import that the layers or the catalogue order do not permit is cut before the declaration, or kept as an exception with `until` `the import is removed` and present in the cut list. It never gets an owner condition. Here: none of the 34.
   3. Portable modules only (kernel, storage, domain): clear the uses C2 and C3 name, pass a context to every door function that touches a vault, a store or an identity (C1), and move module-level state into handles with `close()` (S1, S2). Every module decides whether it declares `forbidExternal` (M3). Here: host, so C1 to C3, S1 and S2 do not bind; no `forbidExternal`.
4. **Declare** `module.json` with the catalogue's layer and tier. `allow` lists only declared modules. Each other imported file is an exception whose `until` follows its planned owner as in the Decision 2 table. Here: 1 allowed module and 34 exceptions.
5. **Rewrite own imports into declared modules** (D1): every import of an inner file or a shim of a declared module goes to that module's door, with explicit context where the door asks for one. Here: three time calls through the `core/paths` shim.
6. **Build the door** from the names that outside source files import today, counting only importers that meet conditions 1 to 3 of step 7. Here: 17 values and 7 types.
7. **Move importers** that meet the four conditions of Decision 4. Record every other importer with its disposition. Here: 1 moved and 12 recorded, 11 source files and 1 hook.
8. **Point handlers at the door.** A command or tool handler of the module calls the door when it meets the conditions of step 7, and is recorded with a disposition otherwise. Here: one command.
9. **Write the contract page and tests by tier.** Every module: an inventory test of its door. Tier 0: ordinary tests (T1). Tier 1: a contract page with three to seven promises and one test per promise through the door (T2). Tier 2: tier 1, plus protocol and fault verification (T3, `docs/verification.md`). A portable module of tier 1 or 2 that holds state: the two-vault test (T4). A module that owns commands or tools: an in-process test of each owned command or tool that moved to the door. Here: tier 1 host module; contract page, five promises, inventory test, in-process command test, and the two-vault test kept by choice.
10. **Update the records.** The baseline update, the catalogue row (`allow` equal to the declaration, the other planned dependencies in `intended`), the package list and the bundle.
11. **Accept** with the table above, with one known violation per command.

A module counts as graduated when four things hold:

1. Every unit and every group file of its catalogue row lies under the unit root.
2. Its `exceptions` list is empty.
3. The baseline holds no D1 entry into the module whose importing file lies under `src/` or `hooks/`. Test entries follow D5 and do not count.
4. No shim of a file claimed into it remains (R3, step three).

This change reaches the declared state only.

## Risks and limits

- **An invalid instant.** The legacy time functions throw `RangeError` on an invalid `Date`. The door throws its own error first. Both throw before any write. No caller passes an invalid instant: event instants are checked first, and `now` defaults to the clock.
- **Two more kernel files at nine load points.** The rewritten time calls load `src/core/paths/index.ts` and `src/core/paths/context.ts` where the shim loaded only `src/core/paths/time.ts`. Condition 4 accepts them as files of an allowed module, and the load comparison lists them in its count.
- **Paths built from strings.** The graph cannot see a path assembled at run time. Mock paths and censuses that name files of the unit keep working because no file moves.
- **A heavy door.** Twelve importers remain on recorded edges until later changes cut or claim them, each with its disposition in Decision 4.

## Settled review points

Two independent reviews of these artifacts disagreed on four points. The code decided each one.

1. **What the branch newly loads.** One review held that the door is the only new file, the other that the door and three files of `src/core/paths/` are. On the branch copy the listing adds `src/core/paths/index.ts` and `src/core/paths/context.ts` at nine load points and the door at one; `src/core/paths/note-path.ts` was already loaded at all nine. The load rule therefore exempts doors of declared modules and files of modules the declaration allows, which covers both readings and holds for later modules.
2. **What the baseline update does to the cut of `src/core/brain/handoff.ts`.** One review expected the cut line to be removed, the other to be rewritten. Moving the import makes the update rewrite the line to target the door, so the cut stays listed but now points at the door. Both reviews agree that the file then changes, and `handoff.ts` stays on its recorded edge.
3. **The size of the door.** One review counted 21 values and 7 types from conditions 1 and 2, the other accepted 25 and 8. With condition 3 added, the importers in `core/board` can never use the door either: Y1 forbids a domain module to import a host module, and the cut list removes every one of their edges. Counting conditions 1 to 3 gives 17 values and 7 types.
4. **Scope.** One review proposed claiming `src/core/brain/import-census.ts` and `src/core/brain/session-mining-ledger.ts` here, the other no growth. R1 keeps any relocation out of a pull request that also rewrites the time calls and adds a door, and the single R1 exception of the kernel doors ended with their declarations. `session-mining-ledger.ts` also imports two files planned for `core/store`. The claim is the next pull request, and no second module copies this template before it merges.

## Open questions

These are for the pilot review. None of them changes this change.

1. **Graduated in full.** With the base as it is, that state cannot be reached: 34 exceptions and 118 recorded edges remain. Assumption: the pilot reaches the declared state, and the template defines graduation by the four conditions above.
2. **No dependence on the store.** This premise does not hold. Two exceptions name files of `core/store`, and five name files of `core/audit`. Assumption: they stay as exceptions until those owners are declared.
3. **Splitting the formats.** A portable module for the formats would take `types.ts`, the adapters, `registry.ts`, `read-lines.ts`, `head.ts` and `session-files.ts`. The ten files import one file outside the unit, `src/core/board/regular-file.ts`, which must move into the kernel first. The module would sit below `core/board` and `core/machine`, which would settle hypotheses 16 and 17, and it is all that `recompile.ts`, `handoff.ts` and the `handoff` verb import. It needs a 39th module below composition. Assumption: no split here. The question is decided, with its date, before a second module copies this template, because three dispositions of Decision 4 depend on it.
4. **The feedback validator.** `validate-feedback.ts` validates the input of the `brain_feedback` tool and imports `core/rules`. Assumption: it stays in this module. The disposition of `src/mcp/brain/feedback-tool.ts` follows the answer.
