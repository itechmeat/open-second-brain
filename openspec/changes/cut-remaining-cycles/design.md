# Design

## Context

Start after `decouple-store-and-diagnostics`, `relocate-serving-and-migration` and `decouple-storage-and-diagnostics` have merged in that order, and after `store-door` has merged on top of them. Their results are regression constraints: the entry directions, the serving and migration moves, the storage cuts, the doctor and diagnostics cuts, the ownership corrections, the nine cut lines named in tasks 4.5d to 4.5j of the third change, and the store engine's declaration, door, reach and inventory. This change repeats none of them. Decision 6 states why the store door comes first and which files the lane shares with changes that are open at the same time.

The rules in `docs/module-conventions.md` apply with the reach stated there. Planned owners and their order come from `docs/module-catalogue.json`. A valid declaration takes precedence where one exists. The cut list format and gate are those of the `cycle-report` capability. This change does not alter them.

## What remains

### Terms

- Proposal: an edge that `bun run boundaries:cycles` proposes. At module level it is an import from an earlier to a later planned module inside one module cycle over the `all` edge set. At file level it is a dynamic-only edge inside one run-time file cycle. One edge can be a proposal at both levels.
- Closing edge: a module proposal whose target module reaches the importing module through edges that follow the planned order alone. It ends a cycle together with plan-conforming imports. It cannot leave the list unless it is cut or a plan-conforming import is removed. Every file-level proposal also counts as closing.
- Dropping edge: any other proposal. It belongs to a cycle only through another import against the order.
- Residual cycle: a module cycle of the graph from which every closing edge and every exception edge is removed. It consists of dropping edges and plan-conforming imports only (Decision 1).
- Exception: an edge named in the permanent assertion with the date it was recorded and the condition that ends it (Decision 3).
- Held proposal: a proposal that stops being one when the exception edges are removed from the graph.
- Group and part: the lane cuts in seven groups of importing owners. A group lands as one or more pull requests, its parts, each near 70 to 90 changed files and each with its own acceptance (Decision 4).

### The measurement

Run this program at the repository root with dependencies installed. It prints one line per kind, level and importing owner. Each line holds the number of edges, the number of importing files and the number of proposals not yet listed. `shim` marks proposals whose importing file is a relocation shim. It then prints the number of distinct importing files of all closing edges, and every file cycle of the `all` edge set that is not a run-time file cycle, with its members outside the run-time cycles.

    bun -e '
    import {readFileSync} from "node:fs";
    import {buildGraph} from "./scripts/boundaries/graph.ts";
    import {readCatalogue} from "./scripts/boundaries/catalogue.ts";
    import {plannedModules, proposals} from "./scripts/boundaries/planned.ts";
    import {fileCycles} from "./scripts/boundaries/cycles.ts";
    const g=buildGraph(".");
    if(g.errors.length) throw Error(JSON.stringify(g.errors));
    const c=readCatalogue(".");
    if("error" in c) throw Error(c.error);
    const {moduleOf:own, order}=plannedModules(g, c.catalogue);
    const f=Bun.file("boundaries/cycle-cuts.jsonl"), listed=new Set((await f.exists() ? await f.text() : "")
      .split("\n").filter(Boolean).map(l=>{const e=JSON.parse(l); return e.level+" "+e.from+" "+e.to}));
    const down=new Map();
    for(const e of g.edges){const a=own.get(e.from), b=own.get(e.to);
      if(e.external===false && a && b && order.get(a)>order.get(b)) down.set(a,(down.get(a)??new Set()).add(b))}
    const reaches=(s,t)=>{const seen=new Set([s]), st=[s];
      while(st.length){const n=st.pop(); if(n===t) return true;
        for(const m of down.get(n)??[]) if(seen.has(m)===false){seen.add(m); st.push(m)}} return false};
    const groups=new Map(), closingFiles=new Set();
    for(const p of proposals(g, own, order)){
      const shim=readFileSync(p.from,"utf8").startsWith("// relocation-shim:");
      const kind=shim ? "shim" : p.level==="file" || reaches(own.get(p.to), own.get(p.from)) ? "closing" : "dropping";
      if(kind==="closing") closingFiles.add(p.from);
      const key=kind+" "+p.level+" "+(own.get(p.from) ?? p.from.split("/")[1]);
      const v=groups.get(key) ?? {edges:0, files:new Set(), unlisted:0};
      v.edges++; v.files.add(p.from); if(listed.has(p.level+" "+p.from+" "+p.to)===false) v.unlisted++; groups.set(key,v)}
    for(const [k,v] of [...groups].sort()) console.log(k, v.edges, v.files.size, v.unlisted);
    console.log("closing importing files", closingFiles.size);
    const runTime=new Set(fileCycles(g,"runTime").map(x=>x.toSorted().join(" "))), inRunTime=new Set(fileCycles(g,"runTime").flat());
    for(const x of fileCycles(g,"all")) if(runTime.has(x.toSorted().join(" "))===false)
      console.log("all-set file cycle", x.length, "outside run-time cycles:", x.filter(p=>inRunTime.has(p)===false).join(" "));'

Two further commands complete the picture. `bun run boundaries:cycles -- --json | jq -c '{listed, unlisted, cycles: ([.fileCycles[], .moduleCycles[]] | map(length) | add), allFileCycles: (.fileCycles.all | length), unassignedFiles}'` counts listed and unlisted proposals, all cycles and the file cycles of the `all` set. `bun run boundaries:report -- --json | jq -c .cuts` gives the listed total per level.

### Figures

The program ran on the base on 2026-12-13 and on the branch of the first change after it merged that base. Nothing else was used for those two rows. The third row is a projection. It is indicative only: no acceptance refers to it, and the program run at task 0.2 on the merged tree replaces it.

| Tree | Listed (module, file) | Unlisted | Closing | Their importing files | Dropping |
| --- | ---: | ---: | ---: | ---: | ---: |
| Base | 706 (683, 23) | 0 | 558 | 304 | 148 |
| End of `decouple-store-and-diagnostics` | 655 (638, 17) | 1 | 541 | 299 | 115 |
| Projected start of this change | 587 (570, 17) | 10 | 485 (468, 17) | 277 | 112 |

On the end state of the first change the unlisted proposal is `src/core/state/layout.ts` to `src/core/platform-dirs.ts`. That tree holds one module cycle of 36 modules in all three edge sets and run-time file cycles of 22, 11 and 2 files. Its `all` edge set holds two file cycles more than the run-time set shows: `src/core/search/pipeline/assemble.ts` joins the search cycle through a type-only import, and `src/core/board/dream-step.ts` and `src/core/brain/dream-types.ts` import each other through types only. 67 flat-root files have no planned owner.

The projection applies the owner changes of the next two changes to the first change's tree, at the old paths, and then drops the proposals the third change claims. Owner changes:

1. The relocation change moves `core/brain/health/iso-time.ts` and `core/install/semver.ts` to `core/text`, `core/state/migrate.ts` to `core/store-migration`, `core/brain/secrets/owner-acl.ts` to `core/machine`, `core/brain/health/edit-history.ts` to `core/rules` and its thirteen serving files to `core/serving`.
2. The third change corrects `core/brain/init-store.ts` and `core/brain/payload-inventory.ts` to `core/upkeep`, `core/brain/shared-namespace.ts` to `core/rules`, `core/brain/store-record-visibility.ts` to `core/brain/notes` and `core/brain/near-duplicate.ts` to `core/text`.

The third change claims three kinds of proposal: those from the storage row to a domain module, those into `core/brain/doctor` from another owner and those into `core/brain/diagnostics.ts`. Of the 638 listed module entries, 16 stop being proposals through the owner changes and 52 are claimed. 570 remain. Of these, 460 are closing and 110 dropping. The owner changes add 10 proposals that are not listed, 8 closing and 2 dropping:

- 5 closing from `src/core/brain/attestation/signing.ts` and the secrets files `crypto.ts`, `envelope.ts`, `store.ts` and `token-store.ts` to the relocated `owner-acl.ts`
- closing from `src/core/brain/lessons.ts` to `src/core/brain/store-record-visibility.ts`
- closing from `src/core/state/layout.ts` to `src/core/platform-dirs.ts`
- closing from `src/core/store-migration/auto-claimed-writes.ts` to `src/core/brain/init-store.ts`
- 2 dropping from `src/core/store-migration/device-config.ts` and `src/core/store-migration/owner-only-copy.ts` to the relocated `owner-acl.ts`

The closing entries are 468 module and 17 file entries. One edge, `src/core/search/pipeline/store-open.ts` to `src/core/maintenance/ensure-current.ts`, is an entry at both levels. Their importing files are 277 distinct files, or 243 without the 34 storage files. Counted per owner and level they are 279, because `src/core/search/indexer.ts` and `src/core/search/pipeline/store-open.ts` import at both levels. The 112 dropping proposals are the 110 listed and the 2 unlisted. A recount that also removes the 52 claimed edges from the graph takes `core/brain/doctor` out of the module cycle and finds 96 dropping proposals.

The projection does not model the new liveness callers of the third change, the files it extracts or the store door. In particular it leaves out the signal and start-identity probes that `core/store/process-lock.ts` and `core/migration-gate.ts` take from `core/runtime` under the third change's limited transfer rule, up to 4 more storage-to-machine edges. Decision 4 re-balances the split from the run at task 0.2.

The 468 projected closing module edges by layer pair:

| From | To | Edges |
| --- | --- | ---: |
| domain | domain | 273 |
| domain | host | 115 |
| storage | host (all `core/machine`) | 40 |
| kernel | domain | 17 |
| kernel | kernel | 11 |
| kernel | storage | 6 |
| kernel | host | 5 |
| host | host | 1 |

On the end state of the first change the storage row imports `core/machine` 41 times: 22 times `core/config.ts`, 18 times `core/platform-dirs.ts` and once `core/runtime/connection-context.ts`. The projected 40 drop the two files the third change assigns elsewhere (`core/brain/init-store.ts`, `core/brain/shared-namespace.ts`) and add `core/state/state-moves.ts` to the relocated `owner-acl.ts`.

## Decision 1. Cut the closing edges, then the residual cycles

Cut every closing edge outside the exceptions. A closing edge is the smallest unavoidable set: the alternative is to drop a plan-conforming import, which would invert the planned order. The dropping entries leave the list through the update once they stop being proposals. They are not cut, except under the next paragraph. Imports against the plan that belong to no cycle remain counted but not listed in the catalogue. The declaration of their module resolves them under Y1 and C1.

Cutting the closing edges is not enough in general. Two upward edges can close a cycle together while neither one is closing. With planned order A before B before C before D, the edges A to C and B to D against the order and the plan-conforming edges C to B and D to A form the cycle A, C, B, D, and neither upward edge is closing. On the end state of the first change, removing every closing module edge leaves such a residual cycle of six modules (`core/board`, `core/delivery`, `core/install`, `core/maintenance`, `core/repairs`, `core/upkeep`). In the projection it ends only because the relocation change moves `semver.ts` out of `core/install`. So the lane treats residual cycles as work of its own:

1. Task 0.2 of every part removes every closing edge and every exception edge from the graph of the merged base and lists the module cycles that remain, the residual cycles.
2. For each residual cycle, cut the edges of its lowest module that lie in the cycle and lead to a later module, unless an exception covers them. Every cycle through the lowest module leaves it by such an edge, so this removes the module from the cycle. Repeat until no residual cycle remains.
3. The work belongs to the group of that lowest module when that group is the current one or a later one. It belongs to the current part when that group has merged. It belongs to group 6 when the lowest module belongs to no group. The allowlist of the part then includes the importing files of those edges, whichever group their owner belongs to.
4. A dropping edge of an owner whose cuts are complete that only the exception edges hold is cut by that owner's group, unless a shim exception holds it. The projection shows one: `core/sources` to `core/brain/link-graph`, which group 4 cuts.

The permanent assertion checks both on every head (Decision 5, item 3).

Do not reorder catalogue rows. Do not cut a plan-conforming import to empty the list. An ownership correction is allowed only for a flat-root file, recorded with its evidence in both catalogue forms. It must add no closing edge anywhere, under either mapping. Move no file.

## Decision 2. Cut technique by class of edge

| Class | Closing edges | Cut |
| --- | ---: | --- |
| Kernel to a later module | 39 (`core/paths` 25, `core/text` 6, `core/integrity` 5, `core/fs` 2, `core/egress` 1) | Hypothesis 2 names the seven `core/paths` files that import upwards. Each fact they read gets a kernel owner, either an existing kernel file or a new file in a kernel unit directory exported by name through its door. Otherwise the caller hands over the result. `STORE_VAULT_DIR` and `isPathInside` are owned as Decision 6 states. The resolver `resolveMarkdownNeutralizeModeForProcess` in `core/brain/text/neutralize-markdown.ts` reads the environment and the configuration file and leaves for host code (Hypothesis 1). Its five callers, `core/brain/capture/capture-note.ts`, `core/brain/distill/distill-source.ts`, `core/brain/ingest/ingest.ts` and `core/brain/intake/extract-intake.ts` in `core/sources` and `core/brain/doctor/planted-rows-check.ts` in `core/brain/doctor`, are portable and earlier than `core/machine`. Moving the resolver alone would give each of them an import against the order. So in the same part each of them receives the resolved `MarkdownNeutralizeMode` as a required input from its host or entry caller and imports no host resolver. |
| Domain to a later domain module | 273 | A shared fact moves to the importing module or to the lowest module both sides may import. A fact is a type, constant, pure function, validator, error class or record shape. The later file imports it downward and keeps its own exports. Behaviour is inverted: the lower module receives the result, or an operation named for its subject, from its caller. The catalogue's directions decide which side gives way. The view asks topics and the board. The pass receives the board, topic and view steps as a list from the entry units (Hypothesis 12). The pulse page service receives the view operations from the command that starts it. Its move to `core/pages` stays with that module's own change. The decision model is cut in place, as described below. |
| Portable to host | 120 (115 domain, 5 kernel) | Split the configuration (below). Settings, agent, device and platform directories arrive as required inputs. Effects arrive as an interface named for their subject, supplied by host or entry code at the existing call point (Hypotheses 16 to 19). These are detached launches, starts of maintenance work, git reads, session facts and owner protection. |
| `core/machine` to `core/brain/sessions` | 1 | `core/runtime/host-facts.ts` takes `SESSION_ADAPTER_ID`, `SESSION_FILE_EXTENSION` and `SessionAdapterId` from a lower owner (Hypothesis 16). |
| File level | 17 (`cli` 13, `core/search` 4) | Replace each lazy load back to a caller with an operation the caller passes, because the caller already holds the loaded module. The forward lazy loads then leave the list. Keep every demand point. Group 1 cuts the 13 of `cli`. Group 5 cuts the 4 of `core/search` together with the module-level edges of that owner, because `core/search/indexer.ts` and `core/search/pipeline/store-open.ts` import at both levels and `store-open.ts` to `core/maintenance/ensure-current.ts` is an entry at both levels. That edge is cut once: `store-open.ts` receives the reindex start from host code. |
| Type-only file back references | not proposals | The `all` set holds file cycles that no proposal addresses (What remains). The final form requires none. Each back reference that keeps such a cycle is cut by moving the type to the lower file, in the group of its importing owner: the import that holds `core/search/pipeline/assemble.ts` in the search cycle in group 5, and `core/brain/dream-types.ts` to `core/board/dream-step.ts`, a closing edge of `core/dream`, in group 5. Task 0.2 lists any others by name. |
| Storage row to `core/machine` | 40 | Exception (Decision 3). |

### The decision model in place

Hypothesis 5 and Direction 4 settle where the decision model's upward imports go. Their stated consequences move files: the two use reports to `core/claims`, the recall-inject report to `core/search`, the two helpers to `core/egress`. This lane moves no file, so it reaches the same dependency direction in place, and the moves stay with the change that declares `core/claims`, `core/search` or `core/egress`:

- The pure bodies of `core/search/embeddings/http-util.ts` and `core/search/embeddings/provider-resolve.ts` become facts of `core/egress`, with kernel-owned forms of the three search facts they read (the error type, the vector guard and the token estimate), so `core/egress` gains no upward import. If they cannot be made kernel-only, they become facts of `core/decision-model`, which search may import. The two search files import them downward and keep their exports.
- Every closing edge of `core/decision-model` is cut, not only the helpers and two reports. The five use reports `reports/labels.ts`, `reports/pair-verdict.ts`, `reports/recall-inject.ts`, `reports/answerable.ts` and `reports/skills.ts`, the report table `reports/index.ts`, `thresholds-fit.ts` and `eval/grade.ts` stay where they are. Each receives the reads of its subject (labels and note paths, entities and tensions, recall telemetry, context receipts and outcomes, skill usage) as operations from the command that runs it, `src/cli/decision-model.ts`, or that command registers the reports per use.

### The configuration split

The catalogue plans the portable part of the configuration in `core/paths`. Group 1 creates new files under `src/core/paths/` and exports them by name through `src/core/paths/index.ts`. They hold the settings types, defaults and validators that portable callers and `core/config.ts` share. They also hold the computation of platform directories from an explicit environment record. These files read no process state and start no process.

`src/core/paths/module.json` declares `allow: []` and no `exceptions`. Under M2 an import of a file in no declared module needs an `exceptions` entry, and every imported declared module must be in `allow`. So the new files are self-contained or import only declared kernel doors (`core/fs`, `core/text`, `core/integrity`). Each door they use is added to `allow` and to the row in both catalogue forms in the same part, because the gate requires the declaration and the catalogue to agree. No `exceptions` entry is added. A pure type or validator they need from an undeclared flat-root file (`core/types.ts`, `core/validate.ts`, `core/brain/yaml-parse.ts`, `core/brain/path-constants.ts` and the like) moves into `src/core/paths/` or `src/core/text/`, and the old file imports it downward and keeps its export. State the added exports of the `core/paths` door as a contract change in the pull request description.

`core/config.ts` takes five groups of names from storage and domain modules: `isSecretReferenceValue` and `SecretReferenceError`, `BrainConfigError`, `resolveSkillRewriteMode`, `isWikiLinkFormat` with `WIKI_LINK_FORMATS`, and the two dual-write names. Each group gets a kernel owner or leaves the configuration contract, as Hypothesis 16 states. The dual-write names `STORE_DUAL_WRITE_CONFIG_KEY` and `STORE_DUAL_WRITE_ENV` leave the contract: `core/config.ts` keeps importing them downward from storage, and the portable part does not hold them (Decision 6). `core/config.ts` and `core/platform-dirs.ts` keep reading the configuration file, the environment and the home directory, and import the portable part downward. Move only what the callers of this lane need.

### The secret resolver and the configuration

`core/secret-resolver.ts` belongs to `core/brain/secrets`. It imports `core/config.ts` in `core/machine` twice: a static import of `installNamedSecretResolver`, called as a side effect when the file loads, and a lazy `require` of `core/config.ts` for `discoverConfig`. Both are closing edges of group 2. The cut:

- The install moves to host or entry code. `core/config.ts` may import `core/brain/secrets` downward and install the resolver itself, or the entry code installs it at the point where `src/cli/dispatch.ts` loads the resolver today. The third change requires that side effect before configuration use or launch resolution. That order stays, and so does every other route that loads the resolver now (`src/mcp/server.ts`, `src/mcp/tools.ts`, `src/openclaw/index.ts`).
- The lazy `require` of `core/config.ts` goes. The functions that needed the device configuration receive the configuration data as a required argument from their callers, which already hold it or are entry code.
- OpenClaw M3 reach and the bundle's `node:child_process` imports stay as the third change left them (task 8.6). The lazy `require` of the custody store stays.

### Explicit host inputs

Supply each value at the nearest existing caller that is host or entry code, or that already receives the value. A required parameter or a required field of the module's own context replaces each default that read the host. For example, `source: PlatformDirsEnv = processDirsEnv()` and `resolveAgentName(configPath)` inside portable code are replaced this way. The following are not allowed: an optional supplier, a fallback that reads the host, a module-level slot (S1), ambient per-call storage read by portable code, and a general command or process interface. A missing input fails before any write or effect. An interface for owner protection is required wherever protection ran before, and nothing silently skips it. Resolved settings match the earlier resolution for every key a moved caller reads, including environment overrides.

### Limits for every cut

- No new import against the planned order.
- No new closing edge or proposal.
- No new direction fault.
- No new or larger C2, C3, L1, L4 or D2 record. No new M2 `exceptions` entry.
- No computed import.
- No new file in a flat root. New code goes into an existing unit directory of its owner, or into the planned root `src/<module name>/` registered as a unit of its row in both catalogue forms.
- No new `export *`.
- No whole-file relocation, shim or importer rewrite of a relocation.
- Declared kernel modules stay valid under D1 to D4 and M1 to M3.
- Keep the surfaces, start-up, lazy demand points, stored bytes and supported upgrades.

## Decision 3. Named exceptions

The permanent assertion of Decision 5 records each exception with its importing file, target, kind, recording date and end condition. The first part of group 1 records every exception from the program's output on its base: both shim exceptions and every storage-to-machine edge. After that the list only shrinks. A later relocation may add the forwarding edge of a shim it creates. Two kinds are allowed:

1. Forwarding edges of validated relocation shims whose target is a later module. Projected: `src/core/state/migrate.ts` to `src/core/store-migration/state-migrate.ts`, and `src/core/brain/secrets/owner-acl.ts` to `src/core/runtime/owner-acl.ts`. They end in group 7 under R3 step 3, once no source file, test or open pull request imports the old path. Until then they hold proposals: 24 in the projection once group 4 cuts the one edge the storage exceptions hold. The assertion lists the held proposals by importing file and target and accepts no unlisted one. While the first shim exists it keeps `core/store-migration` in a cycle with the storage row and `core/machine`, so a new upward import from `core/store-migration` would otherwise pass as held.
2. Edges from a file of the storage row to a file of `core/machine`: 40 in 34 files in the projection, plus the lock probes the projection does not model. The storage row is the row whose layer is `storage`, whatever its working name.

Each exception names one end condition from this closed list. The assertion accepts no other.

| End condition | Edges it covers | Where the end is decided |
| --- | --- | --- |
| `bridge-moved` | the command bridge's import of `core/runtime/connection-context.ts` | the R1 move of the bridge to `core/machine` in its own change (Hypothesis 3) |
| `lock-injected` | the signal and start-identity probes that `core/store/process-lock.ts` and `core/migration-gate.ts` take from `core/runtime`, up to 4 edges | host injection of the lock probes before the storage row is declared, under the third change's limited transfer rule |
| `acl-injected` | `core/state/state-moves.ts` to `core/runtime/owner-acl.ts` | host injection of owner protection before the storage row is declared, under the same rule |
| `engine-adopted` | reads of `core/config.ts` or `core/platform-dirs.ts` by a file the store door keeps as storage compatibility | the callers of that file consume the store engine door, and its row of the store door's inventory expires |
| `remainder-owner` | reads of `core/config.ts` or `core/platform-dirs.ts` by any other file of the old storage feeds, among them `core/state/layout.ts` to `core/platform-dirs.ts` | the row of that file in `docs/modules/core/store-remainder.md`: its owner takes it or its removal predicate holds, before the storage row is declared |
| `shim-removed` | the forwarding edge of a shim of kind 1 | group 7 |

An `engine-adopted` or `remainder-owner` exception also names the path of its inventory row. The counts per condition are measured at task 0.2 of the first part and written into the assertion and the pull request description. They cannot be counted earlier, because the split between compatibility files and the other feeds is made by the store door on its merged tree. Each end is a decision of another change. This lane does not anticipate it, and it changes no storage file for these edges.

How the list is held to shrinking. A storage exception that is an entry of `boundaries/cycle-cuts.jsonl` must stay one, and the assertion checks it. The cut list gate reports any entry that its base does not hold as grown (`scripts/boundaries/cuts.ts`), and the static CI job and the pre-commit hook run that gate against a base, so an added exception of this sort fails there. A storage exception that the cut list does not hold, such as `core/state/layout.ts` to `core/platform-dirs.ts`, carries the mark `unlisted`. The marked ones and the shim exceptions are named in the first part of group 1. That they are never added to is a Review rule, visible in the diff of the test file. A comparison with the base inside the test would be skipped in CI: the job that runs the tests checks out a single commit with no history.

With the exception edges in place, the lane ends with one strongly connected set of modules: the storage row, `core/machine` and every domain module on a plan-conforming path from `core/machine` down to storage (14 modules in a recount on the projection; task 0.2 measures it). The exceptions hold no proposal of an owner whose cuts are complete, other than the shim-held ones.

No other exception is allowed. In particular, a cut that seems to need a relocation is not an exception. It is done in place.

## Decision 4. Order, groups, parts and acceptance

The lane is sequential and starts after the store door merges (Decision 6). Each part starts from the merged previous one, because the parts share records and generated files. Owners go in catalogue order, so a fact moved down in one part is in place for the later ones. Group 1 comes first because the configuration split and the assertion serve every later group. Group 7 comes last and needs no later cut. No part relocates a file, so no part needs a relocation made in a later part.

| Group | Importing owners | Closing edges | Importing files | Forecast at 1.6 | Forecast at 3.08 |
| --- | --- | ---: | ---: | ---: | ---: |
| 1 | `core/fs`, `core/text`, `core/integrity`, `core/paths`, `core/egress`, `core/brain/policy`, `core/machine`; file level in `cli` | 73 | 35 | 61 | 113 |
| 2 | `core/brain/secrets`, `core/audit`, `core/decision-model` | 78 | 42 | 72 | 134 |
| 3 | `core/claims`, then `core/rules` | 116 | 53 | 90 | 168 |
| 4 | `core/brain/notes`, `core/sources`, `core/brain/portability`, `core/brain/link-graph` | 62 | 41 | 71 | 131 |
| 5 | `core/search` at both levels, `core/store-migration`, `core/dream` | 61 (60 edges) | 40 | 69 | 128 |
| 6 | `core/topics`, `core/commitments`, `core/board`, `core/pulse`, `core/surface`, `core/upkeep`, `core/repairs`, `core/delivery`; residual cycles of owners in no group; final form of the assertion | 55 | 32 | 56 | 104 |
| 7 | Removal of the two dormant upward shims | 2 | 2 | under 15 | under 15 |

The forecast is the importing files times the ratio, plus five records and generated files. The ratio counts the new or edited lower owners, the callers that now supply values and the adapted tests. Callers beyond the importing files, such as the five callers of the neutralize resolver in group 1, are added by name at task 0.3. The only measured ratio is that of the first change of this programme, 265 changed files for 86 importing files, or 3.08. The value 1.6 is an assumption without a measurement. So:

1. The first part of group 1 is forecast at 3.08, unless a pilot shows less. The pilot cuts ten importing files of group 1 in the first part's branch and counts the changed files. Record the pilot and its ratio.
2. Every later part is forecast with the ratio the previous part showed.
3. A group lands in as many parts as its forecast needs. Cut a group into parts in catalogue order of its owners and, inside an owner, by unit, so that each part forecasts 70 to 90 changed files. A part under 60 takes the first owner or units of the next group. Group 3 has two parts at any ratio above 1.6, first `core/claims`, then `core/rules`. At 3.08 the `core/rules` part splits by unit again.
4. Owners with no closing edge, such as `core/view`, `core/snapshots`, `core/brain/doctor` and the host modules after `core/machine`, belong to no group. Their residual cycles go to group 6 (Decision 1), and the final form covers them.
5. An owner moved to a later part never goes back to a part that has merged.

Each part of groups 1 to 6 is accepted when all of these hold on its head:

1. The measurement program prints no `closing` line for an owner of the finished set. The finished set holds the storage row and the owners this and earlier parts completed. For an owner the part completes only in part, the program's closing edges whose importing file lies in a unit the part lists are none. Only recorded exceptions remain.
2. `bun test tests/core/architecture/module-cycles.test.ts` passes with the finished set extended. On a temporary worktree of the head, add one type-only import from a file of an owner this part adds to the finished set to a later-module file that imports that file directly or through plan-conforming imports. The same test then fails and names this edge, and `bun run boundaries:cycles -- --json | jq .unlisted` rises by one. For group 1 the control is: append `export type {} from "./signal.ts";` to `src/core/brain/paths.ts`, a type-only import from `core/paths` to `core/rules`, where `src/core/brain/signal.ts` imports that file.
3. `bun run boundaries:update -- --base origin/main` runs, then `bun run boundaries:check -- --base origin/main` passes and a second update writes nothing. `bun run boundaries:report -- --json | jq .cuts.listed` falls at least by the listed closing edges of the part. `jq .unlisted` on the cycles form does not rise.
4. No owner outside the finished set has more closing edges than task 0.2 of this part recorded.
5. No baseline entry is added or grows. The gate shows this.
6. The gates of tasks section 8 pass.

The last part of group 6 additionally switches the assertion to its final form. The proposals of the tree are exactly the exceptions plus the proposals held by shim exceptions. The graph without the exception edges has no module cycle and no file cycle in any edge set. Every unit cycle of that graph lies inside one planned module. `bun run boundaries:cycles -- --json | jq '[.fileCycles[]] | map(length) | add'` prints 0, which sums the `all`, `runTime` and `value` sets.

Group 7 removes each dormant upward shim whose condition holds. `scripts/relocate.ts` has no path filter, and `remove` on the whole archived plan of `relocate-serving-and-migration` removes all of its 18 shims or, while any of them is still imported, none. That change reserves the full `remove` for its own later cleanup. So write a derived plan in a temporary directory outside the checkout. It holds the `until` text of the archived plan unchanged, because the expected shim bytes depend on it, and only the move entries of the qualifying shims, copied verbatim. `bun scripts/relocate.ts remove --plan <derived plan> --dry-run` must name exactly those shims. Then run it without `--dry-run`. The other 16 shims stay with the relocation change's cleanup. A later `remove` on the full plan classifies the two removed shims as removed and does not refuse them (`scripts/relocation/classify.ts`). Group 7 also removes their exceptions, their held proposals and their records. A shim whose condition fails keeps its exception, and the pull request states which open pull request imports it. Once the storage exceptions end outside this lane, `bun run boundaries:cycles -- --json | jq '([.fileCycles[], .moduleCycles[]] | map(length) | add) == 0 and .listed == 0'` prints `true`. The update then deletes `boundaries/cycle-cuts.jsonl`, and `boundaries/recorded.txt` keeps its `cuts` line.

## Decision 5. The permanent assertion and the records

`tests/core/architecture/module-cycles.test.ts` uses `scripts/boundaries/graph.ts`, `catalogue.ts`, `planned.ts`, `cycles.ts` and the shim validation of `shims.ts`. The first part of group 1 writes its records from the program's output on its base:

- `ORDER`: the catalogue rows of that base in their order, the storage row named by its layer.
- `FINISHED`: the owners whose cuts are complete. At first it holds only the storage row, matched by its layer: after the third change its only closing edges lead to `core/machine`, and those are exceptions. Each part extends it.
- `EXCEPTIONS`: the records of Decision 3.
- `HELD_BY_SHIMS`: the proposals held by the shim exceptions, by importing file and target.
- `UNLISTED`: the proposals the cut list does not hold that are neither exceptions nor held by shims, by importing file and target. In the projection these are at most the 7 unlisted closing edges outside the storage row and the 2 unlisted dropping edges.

It asserts:

1. The rows of `ORDER` appear in the catalogue in the same relative order. A missing row fails. A row added by another change may appear anywhere. The storage row is matched by its layer, never by the name `core/store` or `core/store-engine`.
2. No closing edge and no file-level proposal has its importing file owned by a finished owner, unless it is an exception.
3. On the graph without every closing edge: a module cycle that remains once the exception edges are also removed has no finished owner as its lowest member, and a proposal of a finished owner that the exception edges alone hold is listed in `HELD_BY_SHIMS`.
4. Each exception is still an edge and still a proposal, with a date and an end condition from the closed list of Decision 3. Its kind holds: its importing file is a validated shim whose target is a later module, or it leads from a storage-row file to a `core/machine` file. Every edge from a storage-row file to a `core/machine` file is an exception. A storage exception without the mark `unlisted` is an entry of the cut list. A stale exception fails until it is removed.
5. `HELD_BY_SHIMS` and `UNLISTED` are exact. A pair that is no longer such a proposal fails until it is removed, and a proposal of either kind that is not listed fails.
6. In the final form, the conditions of the last part of group 6 hold and `UNLISTED` is empty.
7. The same function runs over synthetic trees. A closing value import fails. A type-only closing import fails. A dropping edge fails once a new plan-conforming import makes it closing. Two dropping edges that close a cycle with a finished lowest member fail. Two swapped catalogue rows fail, also where no edge runs between them. A stale exception fails. A new storage-to-machine edge fails, and so does a storage exception without the mark that the cut list does not hold. A new edge from `core/store-migration` to `core/machine` while the first shim exists fails as an unknown held proposal. A new unlisted proposal fails. A valid tree passes.

The assertion names what the cut list cannot hold: the order, the date and condition of each exception, the held and unlisted proposals and the finished owners. It covers listed and unlisted proposals alike. It also closes the gap that `bun run boundaries:check` leaves by design, where a new import inside a cycle passes the gate. The `cycle-report` capability and the boundaries program stay unchanged, because changing the gate's contract would affect every open change that refreshes the list.

The pre-commit hook and the static CI job run `bun run boundaries:check` and not this test. The enforcing gate is the CI test job, which selects the test for every change under `src/` and of `docs/module-catalogue.json` because the test imports `scripts/boundaries/graph.ts`. In the first part of group 1, commit a one-line source change in a temporary worktree. Run `bun scripts/test-selection.ts select --base <base> --head <head> --out <temporary directory>/plan.json` and check that the plan selects the test.

A change that removes an edge named in `EXCEPTIONS`, `HELD_BY_SHIMS` or `UNLISTED` deletes that line and nothing else in the test file, in the same change. This holds for the changes that end storage exceptions as well as for the lane.

`tests/core/architecture/import-cycles.test.ts` asserts that the static and deferred import graph of `src/` still has a cycle, as proof that its exclusion of deferred imports matters. The file-level cuts of groups 1 and 5 end every run-time file cycle, and that assertion then fails. The part after which `importCycles` over the deferred graph is empty on `src/` replaces it in the same part: it proves the exclusion on a synthetic graph in which a deferred import closes a loop, keeps the check that the deferred graph has more edges than the static one, and asserts that the deferred graph of `src/` has no cycle. This is the one change to an existing assertion, and the part states it as such.

Records follow the gate. `boundaries/cycle-cuts.jsonl` only shrinks through the update, and entries follow their files. Baseline entries fall as breaches disappear. Update the affected rows of `docs/module-catalogue.json` and `docs/module-catalogue.md` for ownership corrections, new planned roots, added `allow` entries and changed measured dependencies. Set `O2B_CATALOGUE_AID=openspec/changes/archive/2026-12-13-module-catalogue/measure.py`, then run `python3 -I "$O2B_CATALOGUE_AID" check docs/module-catalogue.json` and `python3 -I "$O2B_CATALOGUE_AID" doc docs/module-catalogue.json docs/module-catalogue.md`. Keep the dated historical tables.

## Decision 6. The store door first, and shared files

The lane starts after the store door merges. Three cuts of group 1 need files the store door rewrites. `src/core/vault.ts` in `core/paths` takes `STORE_VAULT_DIR` from `src/core/store/constants.ts`, and `src/core/brain/project-identity.ts` in `core/paths` takes `isPathInside` from `src/core/store/store-paths.ts`. Both are closing edges of `core/paths`, so `core/paths` cannot finish without them. `core/config.ts` takes the two dual-write names from `constants.ts`. Both storage files are on the store door's implementation allowlist. Its engine declaration allows only `core/fs` and `core/integrity`, keeps `core/paths` out of its dependency set, takes `constants.ts` under an M2 exception and checks the reach of the engine. Before the store door, group 1 would either fail its own acceptance or edit a path of the store door. A third kind of exception for these edges was considered and rejected: it would keep `core/paths` unfinished across parts and add an exception that no other change ends. So:

1. `STORE_VAULT_DIR` and `isPathInside` get an owner in a kernel module that the engine's declaration already allows, `core/fs` unless the merged tree shows another allowed door as the better fit. The storage files, or the successors the store door names, import them downward and keep their exports, so `tests/core/architecture/store-vault-dir-census.test.ts` and every skip list keep the same name. The engine's reach gains no `core/paths`. Nothing re-exports `core/paths` through `constants.ts`.
2. The dual-write names stay with the host reader (Decision 2).
3. A part that changes the exports of a file listed in `docs/modules/core/store-remainder.md`, or adds or removes a file of the old storage feeds, updates its rows in the same part, and the store door's inventory test passes.
4. The storage row is identified by its layer. The store door fixes the working name `core/store` as `core/store-engine` at the same position.
5. The store door's checks of reach, M2 exceptions, inventory and door bind every part.

Read the merged store door's design and declaration again at the start of each part (task 0.1).

The lane shares these files with any change open at the same time:

- `boundaries/cycle-cuts.jsonl`, `boundaries/recorded.txt` and `boundaries/baseline/`
- `docs/module-catalogue.json` and `docs/module-catalogue.md`
- `docs/modules/core/store-remainder.md`
- `tests/core/architecture/module-cycles.test.ts`, for line deletions by a change that removes a named edge (Decision 5)
- `package-files.txt` and `openclaw/index.js`
- `docs/catalog/` area files and `docs/catalog/INDEX.md`
- the census tables of `tests/core/architecture/write-site-census.test.ts`, `tests/mcp/shared/context-census.test.ts` and the tracked `tests/mcp/*-partition-reach-census.tsv`

The order rule: whichever change merges second rebases on the first and regenerates from the combined tree. That means `bun run boundaries:update -- --base origin/main`, `bun run catalog:build`, `bun run scripts/pack-manifest.ts --write`, `bunx bun@1.4.4 run build:openclaw` with the pin of the merged CI configuration, and actual census counts. A merge conflict in a file under `boundaries/` is resolved by deleting the marker lines and keeping the lines of both sides, a declaration line in `boundaries/recorded.txt` included, then running the update and `bun run boundaries:check -- --base origin/main`. Generated lines are never merged by hand. Catalogue rows are reconciled one row at a time. Then run `bun run boundaries:check -- --base origin/main`, both catalogue aid commands, `bun run catalog:check`, `bun run pack:check`, `bun test tests/openclaw/bundle-node.test.ts` and the module-cycles test on the combined tree.

## Decision 7. Evidence

| Contract | Positive case | Case that must expose a fault |
| --- | --- | --- |
| Cycles | Finished owners have no closing edge and no residual cycle, exceptions are valid, held and unlisted proposals are exact and the final form holds | The negative control of each part, two swapped rows, a stale exception, a residual two-edge cycle, an unknown held proposal and a new unlisted proposal |
| Configuration split | Every key a moved caller reads resolves as before from file and environment. Validators are shared | Invalid values, secret references, unknown keys and overrides keep their errors and precedence |
| Host inputs | CLI, MCP and hook routes pass the same agent, device, directories, settings and neutralize mode. Windows owner protection and detached launches behave as before | A missing input fails before any write. No portable path reads the process environment |
| Lazy loading | The fresh-process traces of the first change and the start-up smoke load the same modules | An added eager import is detected by those traces |
| Compatibility | CLI, MCP and plugin snapshots, golden store bytes, released upgrades 2.0.1, 2.2.0, 2.6.1 and 2.6.4, live plugin schemas and shared mode | Their existing synthetic difference cases still fail |

Use temporary roots and synthetic inputs for every adverse case. Do not edit tracked code or recorded expectations to demonstrate a failure. For shared-mode tests use the isolated environment of the archived `decouple-store-and-diagnostics` design.

## Disagreements settled in review

Two review reports were read against the code. Where they proposed different fixes, this design takes the one the code supports:

- The search edge cut at two levels. One report proposed cutting it once with the file-level group in group 1, the other moving the four file-level proposals of `core/search` to group 5. The cut list holds `core/search/pipeline/store-open.ts` to `core/maintenance/ensure-current.ts` at both levels, and `store-open.ts` and `core/search/indexer.ts` import at both levels. Group 5 therefore cuts both levels of `core/search`, so these files are edited once and `core/search` enters the finished set whole, without a second set for file-level owners.
- When the store door lands. One report offered a carve-out for the two storage files, the other a self-expiring exception kind. Both offered starting the lane after the store door. The store door's engine declaration keeps `core/paths` out of the engine's reach, and both target files are on its allowlist. Only the late start lets group 1 finish `core/paths` without an extra exception.
- How shrinking is enforced. One report asked for a comparison with the base inside the test. The CI test job checks out one commit without history, so that comparison would be skipped. The cut list gate already reports grown entries against a base. So listed storage exceptions are tied to the cut list, and only the marked unlisted ones rest on review.
- The negative control. One report offered making the finished set self-checking: an owner with no closing edge outside the set would fail. That would pull owners in no group, with their residual work, into group 1. Instead each part adds a control from an owner it completes.

## Risks / Trade-offs

- Supplying values can reach further up the call chain than estimated. The forecast at each start re-splits before the work begins, and the first ratio is measured.
- An inversion adds plan-conforming imports, which can turn a dropping edge closing. The program, acceptance item 4 and the assertion measure this on every head.
- The projection can drift from the merged tree. Task 0.2 replaces it.
- The lane waits for the store door. Starting earlier would edit store door paths or leave `core/paths` unfinished.
- The storage exceptions keep one strongly connected set of modules alive after the lane. They are named and dated, and each names the change or inventory row that ends it.
- An ownership correction can hide a dependency. Keep both mappings and the evidence.
- Edges with an end in one of the 67 unclaimed flat-root files are outside every planned-module measure. This lane claims none of them unless a cut requires an evidenced correction. It reports their number unchanged or lower.
