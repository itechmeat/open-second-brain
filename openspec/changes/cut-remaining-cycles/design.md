# Design

## Context

Start after `decouple-store-and-diagnostics`, `relocate-serving-and-migration` and `decouple-storage-and-diagnostics` have merged in that order. Their results are regression constraints: the entry directions, the serving and migration moves, the storage cuts, the doctor and diagnostics cuts, the ownership corrections and the nine cut lines named in tasks 4.5d to 4.5j of the third change. This change repeats none of them. `store-door` runs alongside. Decision 6 states the shared files and the order rule.

The rules in `docs/module-conventions.md` apply with the reach stated there. Planned owners and their order come from `docs/module-catalogue.json`. A valid declaration takes precedence where one exists. The cut list format and gate are those of the `cycle-report` capability. This change does not alter them.

## What remains

### Terms

- Proposal: an edge that `bun run boundaries:cycles` proposes. At module level it is an import from an earlier to a later planned module inside one module cycle over the `all` edge set. At file level it is a dynamic-only edge inside one run-time file cycle.
- Closing edge: a module proposal whose target module reaches the importing module through edges that follow the planned order alone. It ends a cycle together with plan-conforming imports. It cannot leave the list unless it is cut or a plan-conforming import is removed. Every file-level proposal also counts as closing.
- Dropping edge: any other proposal. It belongs to a cycle only through another import against the order, and it leaves the list when those imports are cut.
- Exception: an edge named in the permanent assertion with the date it was recorded and the condition that ends it (Decision 3).

### The measurement

Run this program at the repository root with dependencies installed. It prints one line per kind, level and importing owner. Each line holds the number of edges, the number of importing files and the number of proposals not yet listed. `shim` marks proposals whose importing file is a relocation shim.

    bun -e '
    import {readFileSync} from "node:fs";
    import {buildGraph} from "./scripts/boundaries/graph.ts";
    import {readCatalogue} from "./scripts/boundaries/catalogue.ts";
    import {plannedModules, proposals} from "./scripts/boundaries/planned.ts";
    const g=buildGraph(".");
    if(g.errors.length) throw Error(JSON.stringify(g.errors));
    const {moduleOf:own, order}=plannedModules(g, readCatalogue(".").catalogue);
    const f=Bun.file("boundaries/cycle-cuts.jsonl"), listed=new Set((await f.exists() ? await f.text() : "")
      .split("\n").filter(Boolean).map(l=>{const e=JSON.parse(l); return e.level+" "+e.from+" "+e.to}));
    const down=new Map();
    for(const e of g.edges){const a=own.get(e.from), b=own.get(e.to);
      if(e.external===false && a && b && order.get(a)>order.get(b)) down.set(a,(down.get(a)??new Set()).add(b))}
    const reaches=(s,t)=>{const seen=new Set([s]), st=[s];
      while(st.length){const n=st.pop(); if(n===t) return true;
        for(const m of down.get(n)??[]) if(seen.has(m)===false){seen.add(m); st.push(m)}} return false};
    const groups=new Map();
    for(const p of proposals(g, own, order)){
      const shim=readFileSync(p.from,"utf8").startsWith("// relocation-shim:");
      const kind=shim ? "shim" : p.level==="file" || reaches(own.get(p.to), own.get(p.from)) ? "closing" : "dropping";
      const key=kind+" "+p.level+" "+(own.get(p.from) ?? p.from.split("/")[1]);
      const v=groups.get(key) ?? {edges:0, files:new Set(), unlisted:0};
      v.edges++; v.files.add(p.from); if(listed.has(p.level+" "+p.from+" "+p.to)===false) v.unlisted++; groups.set(key,v)}
    for(const [k,v] of [...groups].sort()) console.log(k, v.edges, v.files.size, v.unlisted);'

Two further commands complete the picture. `bun run boundaries:cycles -- --json | jq -c '{listed, unlisted, cycles: ([.fileCycles[], .moduleCycles[]] | map(length) | add), unassignedFiles}'` counts listed and unlisted proposals and all cycles. `bun run boundaries:report -- --json | jq -c .cuts` gives the listed total per level.

### Figures

The program ran on the base on 2026-12-13 and on the branch of the first change after it merged that base. Nothing else was used.

| Tree | Listed (module, file) | Unlisted | Closing | Their importing files | Dropping |
| --- | ---: | ---: | ---: | ---: | ---: |
| Base | 706 (683, 23) | 0 | 558 | 304 | 148 |
| End of `decouple-store-and-diagnostics` | 655 (638, 17) | 1 | 541 | 299 | 115 |
| Projected start of this change | 587 (570, 17) | 8 | 485 (468, 17) | 279 | 110 |

On the end state of the first change the unlisted proposal is `src/core/state/layout.ts` to `src/core/platform-dirs.ts`. That tree holds one module cycle of 36 modules in all three edge sets and run-time file cycles of 22, 11 and 2 files. 67 flat-root files have no planned owner.

The projection applies the owner changes of the next two changes to the first change's tree, at the old paths, and then drops the proposals the third change claims. Owner changes:

1. The relocation change moves `core/brain/health/iso-time.ts` and `core/install/semver.ts` to `core/text`, `core/state/migrate.ts` to `core/store-migration`, `core/brain/secrets/owner-acl.ts` to `core/machine`, `core/brain/health/edit-history.ts` to `core/rules` and its thirteen serving files to `core/serving`.
2. The third change corrects `core/brain/init-store.ts` and `core/brain/payload-inventory.ts` to `core/upkeep`, `core/brain/shared-namespace.ts` to `core/rules`, `core/brain/store-record-visibility.ts` to `core/brain/notes` and `core/brain/near-duplicate.ts` to `core/text`.

The third change claims three kinds of proposal: those from the storage row to a domain module, those into `core/brain/doctor` from another owner and those into `core/brain/diagnostics.ts`. Of the 638 listed module entries, 16 stop being proposals through the owner changes and 52 are claimed. 570 remain. Of these, 460 are closing and 110 dropping. The owner changes add 8 closing edges that are not listed:

- 5 from `src/core/brain/attestation/signing.ts` and the secrets files `crypto.ts`, `envelope.ts`, `store.ts` and `token-store.ts` to the relocated `owner-acl.ts`
- `src/core/brain/lessons.ts` to `src/core/brain/store-record-visibility.ts`
- `src/core/state/layout.ts` to `src/core/platform-dirs.ts`
- `src/core/store-migration/auto-claimed-writes.ts` to `src/core/brain/init-store.ts`

The projection does not model the new liveness callers of the third change, the files it extracts or the store door. The program run at task 0.2 on the merged tree replaces these figures. Decision 4 re-balances the split from that run.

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

## Decision 1. Cut the closing edges

Cut every closing edge outside the exceptions. Cutting exactly the closing edges ended every module cycle in the projection. A closing edge is the smallest unavoidable set: the alternative is to drop a plan-conforming import, which would invert the planned order. The 110 dropping entries are removed from the list by the update once they stop being proposals. They are not cut here. They remain imports against the plan, counted but not listed in the catalogue. The declaration of their module resolves them under Y1 and C1.

Two cycle edges can close a cycle together with neither one closing alone. If proposals remain on the merged tree after the closing edges of a pull request's owners are cut, take each remaining cycle in turn. Cut the upward edges of its lowest module that leave from an owner of that pull request, unless an exception holds them.

Do not reorder catalogue rows. Do not cut a plan-conforming import to empty the list. An ownership correction is allowed only for a flat-root file, recorded with its evidence in both catalogue forms. It must add no closing edge anywhere, under either mapping. Move no file.

## Decision 2. Cut technique by class of edge

| Class | Closing edges | Cut |
| --- | ---: | --- |
| Kernel to a later module | 39 (`core/paths` 25, `core/text` 6, `core/integrity` 5, `core/fs` 2, `core/egress` 1) | Hypothesis 2 names the seven `core/paths` files that import upwards. Each fact they read gets a kernel owner, either an existing kernel file or a new file in a kernel unit directory exported by name through its door. Otherwise the caller hands over the result. The resolver in `core/brain/text/neutralize-markdown.ts` reads the environment and leaves for host code (Hypothesis 1). |
| Domain to a later domain module | 273 | A shared fact moves to the importing module or to the lowest module both sides may import. A fact is a type, constant, pure function, validator, error class or record shape. The later file imports it downward and keeps its own exports. Behaviour is inverted: the lower module receives the result, or an operation named for its subject, from its caller. The catalogue's directions decide which side gives way. The view asks topics and the board. The pass receives the board, topic and view steps as a list from the entry units (Hypothesis 12). The two decision model helpers lose their search imports (Direction 4, Hypothesis 5). The pulse page service receives the view operations from the command that starts it. Its move to `core/pages` stays with that module's own change. |
| Portable to host | 120 (115 domain, 5 kernel) | Split the configuration (below). Settings, agent, device and platform directories arrive as required inputs. Effects arrive as an interface named for their subject, supplied by host or entry code at the existing call point (Hypotheses 16 to 19). These are detached launches, starts of maintenance work, git reads, session facts and owner protection. |
| `core/machine` to `core/brain/sessions` | 1 | `core/runtime/host-facts.ts` takes `SESSION_ADAPTER_ID`, `SESSION_FILE_EXTENSION` and `SessionAdapterId` from a lower owner (Hypothesis 16). |
| File level | 17 (`cli` 13, `core/search` 4) | Replace each lazy load back to a caller with an operation the caller passes, because the caller already holds the loaded module. The forward lazy loads then leave the list. Keep every demand point. `core/search/pipeline/store-open.ts` receives the reindex start from host code instead of loading `core/maintenance/ensure-current.ts`. |
| Storage row to `core/machine` | 40 | Exception (Decision 3). |

### The configuration split

The catalogue plans the portable part of the configuration in `core/paths`. Pull request 1 creates new files under `src/core/paths/` and exports them by name through `src/core/paths/index.ts`. They hold the settings types, defaults and validators that portable callers and `core/config.ts` share. They also hold the computation of platform directories from an explicit environment record. These files import only kernel modules, read no process state and start no process. `src/core/paths/module.json` stays valid under M1 and M2. State the added exports of the `core/paths` door as a contract change in the pull request description.

`core/config.ts` takes five groups of names from storage and domain modules: `isSecretReferenceValue` and `SecretReferenceError`, `BrainConfigError`, `resolveSkillRewriteMode`, `isWikiLinkFormat` with `WIKI_LINK_FORMATS`, and the two dual-write names. Each group gets a kernel owner or leaves the configuration contract, as Hypothesis 16 states. Decision 6 covers a name held by a store door path. `core/config.ts` and `core/platform-dirs.ts` keep reading the configuration file, the environment and the home directory, and import the portable part downward. Move only what the callers of this lane need.

### Explicit host inputs

Supply each value at the nearest existing caller that is host or entry code, or that already receives the value. A required parameter or a required field of the module's own context replaces each default that read the host. For example, `source: PlatformDirsEnv = processDirsEnv()` and `resolveAgentName(configPath)` inside portable code are replaced this way. The following are not allowed: an optional supplier, a fallback that reads the host, a module-level slot (S1), ambient per-call storage read by portable code, and a general command or process interface. A missing input fails before any write or effect. An interface for owner protection is required wherever protection ran before, and nothing silently skips it. Resolved settings match the earlier resolution for every key a moved caller reads, including environment overrides.

### Limits for every cut

- No new import against the planned order.
- No new closing edge or proposal.
- No new direction fault.
- No new or larger C2, C3, L1, L4 or D2 record.
- No computed import.
- No new file in a flat root. New code goes into an existing unit directory of its owner, or into the planned root `src/<module name>/` registered as a unit of its row in both catalogue forms.
- No new `export *`.
- No whole-file relocation, shim or importer rewrite of a relocation.
- Declared kernel modules stay valid under D1 to D4 and M1 to M3.
- Keep the surfaces, start-up, lazy demand points, stored bytes and supported upgrades.

## Decision 3. Named exceptions

The permanent assertion of Decision 5 records each exception with its importing file, target, kind, recording date and end condition. The pull request that first needs an exception records it. After that the list only shrinks. A later relocation may add the forwarding edge of a shim it creates. Two kinds are allowed:

1. Forwarding edges of validated relocation shims whose target is a later module. Projected: `src/core/state/migrate.ts` to `src/core/store-migration/state-migrate.ts`, and `src/core/brain/secrets/owner-acl.ts` to `src/core/runtime/owner-acl.ts`. They end in pull request 7 under R3 step 3, once no source file, test or open pull request imports the old path. Until then the proposals that stop being proposals without these edges are held by them: 24 in the projection, once pull request 4 cuts the one edge the storage exceptions hold. The assertion reports held proposals by name and accepts no other kind of held proposal.
2. Edges from a file of the storage row to a file of `core/machine`, 40 in 34 files in the projection. This includes the command bridge's import of `core/runtime/connection-context.ts`, the lock and owner-protection transfers the third change bounds, and `src/core/state/layout.ts` to `src/core/platform-dirs.ts`. They end in three ways. The bridge moves to `core/machine` in its own R1 change (Hypothesis 3). The host lock and owner-protection operations are injected before the storage row is declared. The outside users of the old storage files consume the store engine door, which the store door leaves as storage compatibility. Each end is a decision of another change. This lane does not anticipate it, and it touches no store door file for these edges. In the projection these edges keep only the storage-to-machine cycle. They hold one other proposal, `core/sources` to `core/brain/link-graph`, which pull request 4 cuts.

No other exception is allowed. In particular, a cut that seems to need a relocation is not an exception. It is done in place.

## Decision 4. Order, split and acceptance

The lane is sequential. Each pull request starts from the merged previous one, because they share records and generated files. Owners go in catalogue order, so a fact moved down in one pull request is in place for the later ones. Pull request 1 comes first because the configuration split and the assertion serve every later pull request. Pull request 7 comes last and needs no later cut. No pull request relocates a file.

| PR | Importing owners | Closing edges | Importing files | Estimated changed files |
| --- | --- | ---: | ---: | --- |
| 1 | `core/fs`, `core/text`, `core/integrity`, `core/paths`, `core/egress`, `core/brain/policy`, `core/machine`; file level in `cli` and `core/search` | 77 | 38 | 70 to 85 |
| 2 | `core/brain/secrets`, `core/audit`, `core/decision-model` | 78 | 42 | 70 to 90 |
| 3 | `core/claims`, `core/rules` | 116 | 53 | 80 to 90 |
| 4 | `core/brain/notes`, `core/sources`, `core/brain/portability`, `core/brain/link-graph` | 62 | 41 | 65 to 80 |
| 5 | `core/search`, `core/store-migration`, `core/dream` | 57 | 39 | 65 to 80 |
| 6 | `core/topics`, `core/commitments`, `core/board`, `core/pulse`, `core/surface`, `core/upkeep`, `core/repairs`, `core/delivery`; final form of the assertion | 55 | 32 | 55 to 70 |
| 7 | Removal of the two dormant upward shims | 2 | 2 | under 15 |

The estimate counts 1.5 to 1.7 changed files per importing file, for the new or edited lower owners, the callers that now supply values and the adapted tests. It adds five records and generated files per pull request. The first change of this programme changed 265 files for 86 importing files, which bounds the ratio from above.

At the start of each pull request, run the measurement program on the merged base. Forecast the size with the ratio the previous lane pull request showed. Above 90 files, move the last owner of the group to the next pull request. Below 60, take the first owner of the next group. A forecast that still exceeds 90 for a single owner splits that owner's importing files by unit. A moved owner never goes back to a pull request that has merged.

Each pull request (1 to 6) is accepted when all of these hold on its head:

1. The measurement program prints no `closing` line for an owner of the finished set. The finished set holds the owners of this and earlier pull requests. Only recorded exceptions remain.
2. `bun test tests/core/architecture/module-cycles.test.ts` passes with the finished set extended. On a temporary worktree of the head, append `export type {} from "./signal.ts";` to `src/core/brain/paths.ts`. This is a type-only import from `core/paths` to `core/rules`, and `src/core/brain/signal.ts` imports that file. The same test then fails and names this edge. `bun run boundaries:cycles -- --json | jq .unlisted` rises by one.
3. `bun run boundaries:update -- --base origin/main` runs, then `bun run boundaries:check -- --base origin/main` passes and a second update writes nothing. `bun run boundaries:report -- --json | jq .cuts.listed` falls at least by the listed closing edges of the group. `jq .unlisted` on the cycles form does not rise.
4. No baseline entry is added or grows. The gate shows this.
5. The gates of tasks section 8 pass.

Pull request 6 additionally switches the assertion to its final form. The proposals of the tree are exactly the exceptions plus the proposals held by shim exceptions. The graph without the exception edges has no module cycle and no file cycle in any edge set. Every unit cycle of that graph lies inside one planned module. `bun run boundaries:cycles -- --json | jq '[.fileCycles[]] | map(length) | add'` prints 0.

Pull request 7 removes each dormant upward shim whose condition holds, with `bun scripts/relocate.ts remove --plan <plan>` on the archived relocation plan, limited to those paths. It also removes their exceptions and records. A shim whose condition fails keeps its exception, and the pull request states which open pull request imports it. When only storage exceptions remain, the module cycles are the storage-to-machine cycle alone. Once those exceptions end outside this lane, `bun run boundaries:cycles -- --json | jq '([.fileCycles[], .moduleCycles[]] | map(length) | add) == 0 and .listed == 0'` prints `true`. The update then deletes `boundaries/cycle-cuts.jsonl`, and `boundaries/recorded.txt` keeps its `cuts` line.

## Decision 5. The permanent assertion and the records

`tests/core/architecture/module-cycles.test.ts` holds `FINISHED`, the importing owners whose cuts are complete, and `EXCEPTIONS`, the records of Decision 3. It uses `scripts/boundaries/graph.ts`, `catalogue.ts`, `planned.ts`, `cycles.ts` and the shim validation of `shims.ts`. It asserts four things:

1. No closing edge and no file-level proposal has its importing file owned by a finished owner, unless it is an exception.
2. Each exception is still an edge and still a proposal. It has a date and a nonempty end condition, and its kind holds: its importing file is a validated shim, or it leads from the storage row to `core/machine`. A stale exception fails until it is removed.
3. In the final form, the conditions of pull request 6 hold.
4. The same function runs over synthetic trees. A closing value import fails. A type-only closing import fails. A dropping edge fails once a new plan-conforming import makes it closing. A reordered catalogue fails. A stale exception fails. An unknown held proposal fails. A valid tree passes.

The assertion names what the cut list cannot hold: the date and condition of each exception and the finished owners. It covers listed and unlisted proposals alike. It also closes the gap that `bun run boundaries:check` leaves by design, where a new import inside a cycle passes the gate. The `cycle-report` capability and the boundaries program stay unchanged, because changing the gate's contract would affect every open change that refreshes the list.

The test must run for a source-only change. In pull request 1, commit a one-line source change in a temporary worktree. Run `bun scripts/test-selection.ts select --base <base> --head <head> --out "$tmp/plan.json"` and check that the plan selects the test.

Records follow the gate. `boundaries/cycle-cuts.jsonl` only shrinks through the update, and entries follow their files. Baseline entries fall as breaches disappear. Update the affected rows of `docs/module-catalogue.json` and `docs/module-catalogue.md` for ownership corrections, new planned roots and changed measured dependencies. Set `O2B_CATALOGUE_AID=openspec/changes/archive/2026-12-13-module-catalogue/measure.py`, then run `python3 -I "$O2B_CATALOGUE_AID" check docs/module-catalogue.json` and `python3 -I "$O2B_CATALOGUE_AID" doc docs/module-catalogue.json docs/module-catalogue.md`. Keep the dated historical tables.

## Decision 6. Shared files and the store door

The store door's design lists its implementation allowlist. At the time of writing it holds:

- `src/core/store-engine/`
- the listed basenames under `src/core/store/` (among them `constants.ts`, `process-lock.ts`, `store-paths.ts` and `store-write.ts`)
- `src/cli/store.ts` and `src/core/view/writer.ts`
- its pages under `docs/modules/core/`
- `tests/contract/store-door/`, `tests/verification/store-append/` and `verification/store-append/`

Read the allowlist again at the start of each pull request. This lane edits no path on it before the store door merges. A cut that needs such a path, such as moving a name out of `src/core/store/constants.ts`, waits for that merge or moves to a later lane pull request. The storage-to-machine exceptions keep this lane out of the storage files.

Both changes write these files:

- `boundaries/cycle-cuts.jsonl`, `boundaries/recorded.txt` and `boundaries/baseline/`
- `docs/module-catalogue.json` and `docs/module-catalogue.md`
- `package-files.txt` and `openclaw/index.js`
- `docs/catalog/` area files and `docs/catalog/INDEX.md`
- the census tables of `tests/core/architecture/write-site-census.test.ts`, `tests/mcp/shared/context-census.test.ts` and the tracked `tests/mcp/*-partition-reach-census.tsv`

The order rule: whichever change merges second rebases on the first and regenerates from the combined tree. That means `bun run boundaries:update -- --base origin/main`, `bun run catalog:build`, `bun run scripts/pack-manifest.ts --write`, `bunx bun@1.4.4 run build:openclaw` with the pin of the merged CI configuration, and actual census counts. Generated lines are never merged by hand. Catalogue rows are reconciled one row at a time, keeping the store door's working name for the storage row. If the store door lands after a lane pull request, it must pass the assertion: no proposal from a finished owner, and no new storage-to-machine edge.

## Decision 7. Evidence

| Contract | Positive case | Case that must expose a fault |
| --- | --- | --- |
| Cycles | Finished owners have no closing edge, exceptions are valid and the final form holds | The negative control of Decision 4, a reordered catalogue, a stale exception and an unknown held proposal |
| Configuration split | Every key a moved caller reads resolves as before from file and environment. Validators are shared | Invalid values, secret references, unknown keys and overrides keep their errors and precedence |
| Host inputs | CLI, MCP and hook routes pass the same agent, device, directories and settings. Windows owner protection and detached launches behave as before | A missing input fails before any write. No portable path reads the process environment |
| Lazy loading | The fresh-process traces of the first change and the start-up smoke load the same modules | An added eager import is detected by those traces |
| Compatibility | CLI, MCP and plugin snapshots, golden store bytes, released upgrades 2.0.1, 2.2.0, 2.6.1 and 2.6.4, live plugin schemas and shared mode | Their existing synthetic difference cases still fail |

Use temporary roots and synthetic inputs for every adverse case. Do not edit tracked code or recorded expectations to demonstrate a failure. For shared-mode tests use the isolated environment of the archived `decouple-store-and-diagnostics` design.

## Risks / Trade-offs

- Supplying values can reach further up the call chain than estimated. The forecast at each start re-splits before the work begins.
- An inversion adds plan-conforming imports, which can turn a dropping edge closing. The program and the assertion measure this on every head.
- The projection can drift from the merged tree. Task 0.2 replaces it.
- The storage exceptions keep one cycle alive after the lane. They are named, and each has an owning change.
- An ownership correction can hide a dependency. Keep both mappings and the evidence.
- Edges with an end in one of the 67 unclaimed flat-root files are outside every planned-module measure. This lane claims none of them unless a cut requires an evidenced correction. It reports their number unchanged or lower.
