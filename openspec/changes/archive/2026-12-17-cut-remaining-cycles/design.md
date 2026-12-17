# Design

## Context

Start after `decouple-store-and-diagnostics`, `relocate-serving-and-migration` and `decouple-storage-and-diagnostics` have merged in that order, and after `store-door` has merged on top of them. Their results are regression constraints: the entry directions, the serving and migration moves, the storage cuts, the doctor and diagnostics cuts, the ownership corrections, the nine cut lines named in tasks 4.5d to 4.5j of the third change, and the store engine's declaration, door, reach and inventory. This change repeats none of them. Decision 6 states why the store door comes first and which files the lane shares with changes that are open at the same time.

The rules in `docs/module-conventions.md` apply with the reach stated there. Planned owners and their order come from `docs/module-catalogue.json`. A valid declaration takes precedence where one exists. The cut list format and gate are those of the `cycle-report` capability. This change does not alter them.

This change also holds the cuts of the import cycle inside `core/search`, first prepared on the same base as the separate change `search-cycle-cut`. That change is folded in here and is not carried out on its own. Group 5 already names the same file-level entries of the cut list, and on its own that change would be a pull request of about 15 to 20 files, far below the 70 to 90 this lane aims at. Decision 2 ("The internal search cycle") holds its three cuts with their techniques, Decision 4 its acceptance, its known violations and the re-checked size of group 5, Decision 5 its guard and Decision 7 its evidence. The numbering and the file estimate of this change apply: group 5 of the tasks carries the work, and the forecast of Decision 4 sizes it.

## What remains

### Terms

- Proposal: an edge that `bun run boundaries:cycles` proposes. At module level it is an import from an earlier to a later planned module inside one module cycle over the `all` edge set. At file level it is a dynamic-only edge inside one run-time file cycle. One edge can be a proposal at both levels.
- Closing edge: a module proposal whose target module reaches the importing module through edges that follow the planned order alone. It ends a cycle together with plan-conforming imports. It cannot leave the list unless it is cut or a plan-conforming import is removed. Every file-level proposal also counts as closing.
- Dropping edge: any other proposal. It belongs to a cycle only through another import against the order.
- Reduced graph: the graph from which every closing edge that is not an exception is removed. The exception edges stay in it.
- Residual cycle: a module cycle of the reduced graph from which every exception edge is removed as well. It consists of dropping edges and plan-conforming imports only (Decision 1).
- Exception: an edge named in the permanent assertion with the date it was recorded and the condition that ends it (Decision 3).
- Held proposal: a proposal of the reduced graph that stops being one when the exception edges are removed from it as well.
- Group and part: the lane cuts in seven groups of importing owners. A group lands as one or more pull requests, its parts, each near 70 to 90 changed files and each with its own acceptance (Decision 4).

### The measurement

Run this program at the repository root with dependencies installed. It prints one line per kind, level and importing owner. Each line holds the number of edges, the number of importing files and the number of proposals not yet listed. `shim` marks proposals whose importing file is a relocation shim. `exception` marks proposals from a file of the storage row, found by its layer, to a file of `core/machine`. Assertion item 4 of Decision 5 requires each of them to be a recorded exception and validates them, so the program counts them apart and never as closing. It then prints the number of distinct importing files of all closing edges, one `closing edge` line per closing edge with its level, importing owner, unit, importing file and target, and every file cycle of the `all` edge set that is not a run-time file cycle, with its members outside the run-time cycles.

    bun -e '
    import {readFileSync} from "node:fs";
    import {buildGraph} from "./scripts/boundaries/graph.ts";
    import {readCatalogue} from "./scripts/boundaries/catalogue.ts";
    import {plannedModules, proposals} from "./scripts/boundaries/planned.ts";
    import {fileCycles} from "./scripts/boundaries/cycles.ts";
    import {unitOf} from "./scripts/boundaries/units.ts";
    const g=buildGraph(".");
    if(g.errors.length) throw Error(JSON.stringify(g.errors));
    const c=readCatalogue(".");
    if("error" in c) throw Error(c.error);
    const {moduleOf:own, order}=plannedModules(g, c.catalogue);
    const layer=new Map(c.catalogue.modules.map(m=>[m.name, m.layer]));
    const f=Bun.file("boundaries/cycle-cuts.jsonl"), listed=new Set((await f.exists() ? await f.text() : "")
      .split("\n").filter(Boolean).map(l=>{const e=JSON.parse(l); return e.level+" "+e.from+" "+e.to}));
    const down=new Map();
    for(const e of g.edges){const a=own.get(e.from), b=own.get(e.to);
      if(e.external===false && a && b && order.get(a)>order.get(b)) down.set(a,(down.get(a)??new Set()).add(b))}
    const reaches=(s,t)=>{const seen=new Set([s]), st=[s];
      while(st.length){const n=st.pop(); if(n===t) return true;
        for(const m of down.get(n)??[]) if(seen.has(m)===false){seen.add(m); st.push(m)}} return false};
    const groups=new Map(), closingFiles=new Set(), closingEdges=[];
    for(const p of proposals(g, own, order)){
      const shim=readFileSync(p.from,"utf8").startsWith("// relocation-shim:");
      const kind=shim ? "shim" : layer.get(own.get(p.from))==="storage" && own.get(p.to)==="core/machine" ? "exception"
        : p.level==="file" || reaches(own.get(p.to), own.get(p.from)) ? "closing" : "dropping";
      if(kind==="closing"){closingFiles.add(p.from);
        closingEdges.push(["closing edge", p.level, own.get(p.from), unitOf(p.from), p.from, p.to].join(" "))}
      const key=kind+" "+p.level+" "+(own.get(p.from) ?? p.from.split("/")[1]);
      const v=groups.get(key) ?? {edges:0, files:new Set(), unlisted:0};
      v.edges++; v.files.add(p.from); if(listed.has(p.level+" "+p.from+" "+p.to)===false) v.unlisted++; groups.set(key,v)}
    for(const [k,v] of [...groups].sort()) console.log(k, v.edges, v.files.size, v.unlisted);
    console.log("closing importing files", closingFiles.size);
    for(const l of closingEdges.sort()) console.log(l);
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

The three rows count the storage-to-machine edges among the closing edges, as the earlier form of the program did. The current form prints them as `exception` lines. Run on the base of this branch on 2026-12-14, whose totals equal the second row, it prints 500 closing edges in 277 importing files, 41 `exception` edges in 35 files, one of them unlisted, and 115 dropping edges.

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

1. Task 0.2 of every part removes every closing edge and every exception edge from the graph of the merged base and lists the module cycles that remain, the residual cycles. It also lists the proposals of the reduced graph that the exception edges alone hold.
2. For each residual cycle, cut the edges of its lowest module that lie in the cycle and lead to a later module, unless an exception covers them. Every cycle through the lowest module leaves it by such an edge, so this removes the module from the cycle. Repeat until no residual cycle remains.
3. The work belongs to the group of that lowest module when that group is the current one or a later one. It belongs to the current part when that group has merged. It belongs to group 6 when the lowest module belongs to no group. The allowlist of the part then includes the importing files of those edges, whichever group their owner belongs to.
4. A dropping edge of an owner whose cuts are complete that only the exception edges hold on the reduced graph is cut by that owner's group, or by the current part when that group has merged, unless a shim exception holds it. The allowlist of that part includes its importing file, whatever group its owner belongs to. The projection shows one: `core/sources` to `core/brain/link-graph`, which group 4 cuts.

The permanent assertion checks both on every head (Decision 5, item 3).

Do not reorder catalogue rows. Do not cut a plan-conforming import to empty the list. An ownership correction is allowed only for a flat-root file, recorded with its evidence in both catalogue forms. It must add no closing edge anywhere, under either mapping. Move no file.

## Decision 2. Cut technique by class of edge

| Class | Closing edges | Cut |
| --- | ---: | --- |
| Kernel to a later module | 39 (`core/paths` 25, `core/text` 6, `core/integrity` 5, `core/fs` 2, `core/egress` 1) | Hypothesis 2 names the seven `core/paths` files that import upwards. Each fact they read gets a kernel owner, either an existing kernel file or a new file in a kernel unit directory exported by name through its door. Otherwise the caller hands over the result. `STORE_VAULT_DIR` and `isPathInside` are owned as Decision 6 states. The resolver `resolveMarkdownNeutralizeModeForProcess` in `core/brain/text/neutralize-markdown.ts` reads the environment and the configuration file and leaves for host code (Hypothesis 1). Its five callers, `core/brain/capture/capture-note.ts`, `core/brain/distill/distill-source.ts`, `core/brain/ingest/ingest.ts` and `core/brain/intake/extract-intake.ts` in `core/sources` and `core/brain/doctor/planted-rows-check.ts` in `core/brain/doctor`, are portable and earlier than `core/machine`. Moving the resolver alone would give each of them an import against the order. So in the same part each of them receives the resolved `MarkdownNeutralizeMode` as a required input from its host or entry caller and imports no host resolver. |
| Domain to a later domain module | 273 | A shared fact moves to the importing module or to the lowest module both sides may import. A fact is a type, constant, pure function, validator, error class or record shape. The later file imports it downward and keeps its own exports. Behaviour is inverted: the lower module receives the result, or an operation named for its subject, from its caller. The catalogue's directions decide which side gives way. The view asks topics and the board. The pass receives the board, topic and view steps as a list from the entry units (Hypothesis 12). The pulse page service receives the view operations from the command that starts it. Its move to `core/pages` stays with that module's own change. The decision model is cut in place, as described below. |
| Portable to host | 120 (115 domain, 5 kernel) | Split the configuration (below). Settings, agent, device and platform directories arrive as required inputs. Effects arrive as an interface named for their subject, supplied by host or entry code at the existing call point (Hypotheses 16 to 19). These are detached launches, starts of maintenance work, git reads, session facts and owner protection. |
| `core/machine` to `core/brain/sessions` | 1 | `core/runtime/host-facts.ts` takes `SESSION_ADAPTER_ID`, `SESSION_FILE_EXTENSION` and `SessionAdapterId` from a lower owner (Hypothesis 16). |
| File level | 17 (`cli` 13, `core/search` 4) | Replace each lazy load back to a caller with an operation the caller passes, because the caller already holds the loaded module. The forward lazy loads then leave the list. Keep every demand point. Group 1 cuts the 13 of `cli`. Group 5 cuts the 4 of `core/search` together with the module-level edges of that owner, because `core/search/indexer.ts` and `core/search/pipeline/store-open.ts` import at both levels and `store-open.ts` to `core/maintenance/ensure-current.ts` is an entry at both levels. That edge is cut once: `store-open.ts` receives the reindex start from host code through the search options (class 3 of "The internal search cycle"). The other three have both ends in `core/search` and are cut by the techniques of "The internal search cycle" below. |
| Type-only file back references | not proposals | The `all` set holds file cycles that no proposal addresses (What remains). The final form requires none. A back reference that still keeps such a cycle once the dynamic edges of that cycle are cut is cut by moving the type to the lower file, in the group of its importing owner: `core/brain/dream-types.ts` to `core/board/dream-step.ts`, a closing edge of `core/dream`, in group 5. The two type-only edges inside the search cycle, the import that holds `core/search/pipeline/assemble.ts` in it and `pipeline/outcome.ts` to `pipeline/post-rank.ts`, need no cut: measured, they lie on no cycle once the three internal dynamic edges are cut ("The internal search cycle"). Task 0.2 lists any others by name. |
| Storage row to `core/machine` | 40 | Exception (Decision 3). |

### The decision model in place

Hypothesis 5 and Direction 4 settle where the decision model's upward imports go. Their stated consequences move files: the two use reports to `core/claims`, the recall-inject report to `core/search`, the two helpers to `core/egress`. This lane moves no file, so it reaches the same dependency direction in place, and the moves stay with the change that declares `core/claims`, `core/search` or `core/egress`:

- The pure bodies of `core/search/embeddings/http-util.ts` and `core/search/embeddings/provider-resolve.ts` become facts of `core/egress`, with kernel-owned forms of the three search facts they read (the error type, the vector guard and the token estimate), so `core/egress` gains no upward import. If they cannot be made kernel-only, they become facts of `core/decision-model`, which search may import. The two search files import them downward and keep their exports.
- Every closing edge of `core/decision-model` is cut, not only the helpers and two reports. The five use reports `reports/labels.ts`, `reports/pair-verdict.ts`, `reports/recall-inject.ts`, `reports/answerable.ts` and `reports/skills.ts`, the report table `reports/index.ts`, `thresholds-fit.ts` and `eval/grade.ts` stay where they are. Each receives the reads of its subject (labels and note paths, entities and tensions, recall telemetry, context receipts and outcomes, skill usage) as operations from the command that runs it, `src/cli/decision-model.ts`, or that command registers the reports per use. Where the read is a plain record or frontmatter read, the edge may end instead by moving the fact the report needs down, and the report keeps that read: group 2 cut the labels report and the recall-inject report this way. The answerable report's reads of the context receipts and the gate telemetry were not cut: they close no cycle and stay direct reads.

### The configuration split

The catalogue plans the portable part of the configuration in `core/paths`. Group 1 creates new files under `src/core/paths/` and exports them by name through `src/core/paths/index.ts`. They hold the settings types, defaults and validators that portable callers and `core/config.ts` share. They also hold the computation of platform directories from an explicit environment record. These files read no process state and start no process.

`src/core/paths/module.json` declares `allow: []` and no `exceptions`. Under M2 an import of a file in no declared module needs an `exceptions` entry, and every imported declared module must be in `allow`. So the new files are self-contained or import only declared kernel doors (`core/fs`, `core/text`, `core/integrity`). Each door they use is added to `allow` and to the row in both catalogue forms in the same part, because the gate requires the declaration and the catalogue to agree. No `exceptions` entry is added. A pure type or validator they need from an undeclared flat-root file (`core/types.ts`, `core/validate.ts`, `core/brain/yaml-parse.ts`, `core/brain/path-constants.ts` and the like) moves into `src/core/paths/` or `src/core/text/`, and the old file imports it downward and keeps its export. State the added exports of the `core/paths` door as a contract change in the pull request description.

`core/config.ts` takes five groups of names from storage and domain modules: `isSecretReferenceValue` and `SecretReferenceError`, `BrainConfigError`, `resolveSkillRewriteMode`, `isWikiLinkFormat` with `WIKI_LINK_FORMATS`, and the two dual-write names. Each group gets a kernel owner or leaves the configuration contract, as Hypothesis 16 states. The dual-write names `STORE_DUAL_WRITE_CONFIG_KEY` and `STORE_DUAL_WRITE_ENV` leave the contract: `core/config.ts` keeps importing them downward from storage, and the portable part does not hold them (Decision 6). `core/config.ts` and `core/platform-dirs.ts` keep reading the configuration file, the environment and the home directory, and import the portable part downward. Move only what the callers of this lane need.

### The secret resolver and the configuration

`core/secret-resolver.ts` belongs to `core/brain/secrets`. It imports `core/config.ts` in `core/machine` twice: a static import of `installNamedSecretResolver`, called as a side effect when the file loads, and a lazy `require` of `core/config.ts` for `discoverConfig`. Both are closing edges of group 2. The cut:

- The install moves to host or entry code. `core/config.ts` may import `core/brain/secrets` downward and install the resolver itself, or the entry code installs it at the point where `src/cli/dispatch.ts` loads the resolver today. The third change requires that side effect before configuration use or launch resolution. That order stays, and so does every other route that loads the resolver now (`src/mcp/server.ts`, `src/mcp/tools.ts`, `src/openclaw/index.ts`). The hooks are not such routes: the import graphs of nine hooks reach the resolver file through reads they share with those routes, but no hook reaches a user of the port (`resolveInstallationSecret`, `resolveTelegramBotToken` and their callers), so the hooks install nothing. A hook that comes to reach a user of the port installs the resolver in its entry first.
- The lazy `require` of `core/config.ts` goes. The functions that needed the device configuration receive the configuration data as a required argument from their callers, which already hold it or are entry code.
- OpenClaw M3 reach and the bundle's `node:child_process` imports stay as the third change left them (task 8.6). The lazy `require` of the custody store stays.

### Explicit host inputs

Supply each value at the nearest existing caller that is host or entry code, or that already receives the value. A required parameter or a required field of the module's own context replaces each default that read the host. For example, `source: PlatformDirsEnv = processDirsEnv()` and `resolveAgentName(configPath)` inside portable code are replaced this way. The following are not allowed in the result of a cut: an optional supplier, a fallback that reads the host, a module-level slot (S1), ambient per-call storage read by portable code, and a general command or process interface. The one transitional optional input, which keeps the old code path until its cut, is the carrier of the reindex start (Decision 4, group 5). A missing input fails before any write or effect. An interface for owner protection is required wherever protection ran before, and nothing silently skips it. Resolved settings match the earlier resolution for every key a moved caller reads, including environment overrides.

### The internal search cycle

An edge is internal when both of its files have `core/search` as planned owner. Three of the four file-level entries of `core/search` are internal. The fourth, `src/core/search/pipeline/store-open.ts` to `src/core/maintenance/ensure-current.ts`, and every module-level closing edge of the owner, among them `store-open.ts` to `src/core/config.ts`, cross into other planned modules. Group 5 cuts both kinds, and `core/search` enters the finished set whole, at both levels, with the part that completes it (Decision 4). An internal edge that task 0.2 finds already gone is recorded and not cut again.

This program, run at the repository root, prints for each edge set the number of files the catalogue assigns to `core/search`, the number of strongly connected components among them over the edges between them, their sizes, and every edge inside a component that has no value kind.

    bun -e '
    import {buildGraph} from "./scripts/boundaries/graph.ts";
    import {readCatalogue} from "./scripts/boundaries/catalogue.ts";
    import {plannedModules} from "./scripts/boundaries/planned.ts";
    import {EDGE_SETS, stronglyConnected} from "./scripts/boundaries/cycles.ts";
    const g=buildGraph("."); if(g.errors.length) throw Error(JSON.stringify(g.errors));
    const c=readCatalogue("."); if("error" in c) throw Error(c.error);
    const {moduleOf}=plannedModules(g, c.catalogue);
    const files=g.files.map(f=>f.path).filter(p=>moduleOf.get(p)==="core/search"), own=new Set(files);
    for(const set of ["all","runTime","value"]){
      const next=new Map();
      for(const e of g.edges) if(EDGE_SETS[set](e) && own.has(e.from) && own.has(e.to)) next.set(e.from,[...(next.get(e.from)??[]),e.to]);
      const cycles=stronglyConnected(files,n=>next.get(n)??[]);
      console.log(set, files.length, cycles.length, cycles.map(x=>x.length).join(" "));
      for(const x of cycles){const m=new Set(x); for(const e of g.edges) if(EDGE_SETS[set](e) && m.has(e.from) && m.has(e.to) && e.kinds.includes("value")===false) console.log("  ", e.kinds.join("+"), e.from, e.to)}
    }'

On the base of this branch on 2026-12-14 it prints `all 208 2 15 2`, `runTime 208 2 14 2` and `value 208 0`, over 736 edges among the 208 files. No cycle runs over value edges alone. The run-time cycle of 14 files is `search.ts`, `index.ts`, `feedback.ts`, `reinforce.ts`, `benchmark.ts`, `rerank-eval-gate.ts`, `activation/store.ts` and seven files of `pipeline/` (`attribution`, `cache-slot`, `candidate-signals`, `outcome`, `post-rank`, `store-open`, `weights`), all under `src/core/search/`. Three dynamic edges close the two cycles. Each is a file-level entry of `boundaries/cycle-cuts.jsonl`:

1. `feedback.ts` to `search.ts`. `captureRecallFeedback` re-runs the judged query, while `search.ts` ranks with the learned weights of `feedback.ts` through `pipeline/weights.ts` and other pipeline files.
2. `pipeline/store-open.ts` to `index.ts`. The background-build check loads `resolveSearchConfig`, and `index.ts` re-exports `search.ts`, which imports `store-open.ts`.
3. `indexer.ts` to `self-heal.ts`, the cycle of 2 files. `indexStatus` opens an older schema through `openReadWithUpgrade`, while `self-heal.ts` imports `reindexVaultUnless` and the re-exported `countStoredEmbeddings` from `indexer.ts` by value.

Over all edges the cycle also holds `pipeline/assemble.ts` through its type-only import of `pipeline/candidate-signals.ts`. `pipeline/outcome.ts` to `pipeline/post-rank.ts` is the other type-only edge inside. In the whole graph the 14 files lie in a run-time cycle of 22 files with 8 files of other owners, which `store-open.ts` to `ensure-current.ts` closes. A simulation on the same graph, with the three edges replaced by the edges the cuts below create, leaves no cycle among the planned search files in any edge set. With the edge to `ensure-current.ts` removed as well, no file cycle of the whole graph has a search member. 7 search files call `require()`. Each loads an external package or, under a `typeof import()` type edge that the `all` set already holds, a file that closes no cycle.

The cuts by class of edge:

1. A lower file re-runs the composition above it (edge 1). Split `captureRecallFeedback` at the search call. The part after the search stays in `feedback.ts` as one exported function that receives the search outcome: the hit lookup, the degraded codes, the contributions, the event, the record, the fold and the count narrowed to the caller's reach. `captureRecallFeedback` moves to the new file `src/core/search/feedback-capture.ts`. It loads `search.ts` lazily at the same point and calls that function. The input and outcome types stay in `feedback.ts`. `index.ts` re-exports `captureRecallFeedback` from the new file by name. The command line and MCP callers of `captureRecallFeedback` (`src/cli/search/verbs/learned-weights.ts`, `src/mcp/search-tools.ts`) pass the reindex-start input of class 3, which it forwards to `search()`. Nothing else in them changes. The writes, the ledger name and the store reads stay in `feedback.ts`, so the census rows keyed by that file do not change and the new file imports no store or kernel file. The import of `tests/core/search/feedback-spend-gate.test.ts` moves to the new file. The reason text in `src/core/search/visibility-surface-registry.ts` names it.
2. A file mixes a lower decision with a higher operation (edge 3). Move `IndexCondition`, `IndexRepairPlan`, the chunk-state and integrity-fault reads, `inspectIndex`, `planIndexRepair`, `owesRepairBeyondUpgrade`, `rebuildRepairsUpgradeFailure`, `openReadWithUpgrade` and `upgradeIndexInPlace` from `self-heal.ts` to the new file `src/core/search/index-repair.ts`. It takes `countStoredEmbeddings` from `parked-index.ts`, its owner. `self-heal.ts` keeps `rebuildIndexForSelfHeal`, `HealOutcome` and `healIndex` and re-exports the moved names by name. Its importers (`cards.ts`, `src/core/maintenance/ensure-current.ts`, `src/cli/search/verbs/indexing.ts`, tests) are untouched. The lazy import in `indexStatus` targets `index-repair.ts`.
3. A lower file reads the would-be door for a value of host state (edge 2). The check resolves the configuration that the started child, `o2b search reindex --vault <vault> --config <config>`, will read, and compares its index shape. That resolution reads the environment and the configuration file. Its read of `process.env` is one of the two uses the baseline records under C2 for `index.ts`, so the resolver cannot move into another search file without a new breach. Group 5 hands `store-open.ts` a reindex-start input from host code in place of its lazy loads of `ensure-current.ts`, `src/core/config.ts` and `index.ts`.
   - The input has three required members. The reindex start is implemented with `startSelfHealReindex` from `ensure-current.ts`. The default configuration path is implemented with `defaultConfigPath` from `src/core/config.ts`, which cuts the module-level entry of `store-open.ts` to that file. The configuration the started child resolves for a vault and a configuration path is implemented with `resolveSearchConfig` from `src/core/search/index.ts`.
   - The carrier is a required member `backgroundBuild` of `SearchOptions` in `src/core/search/types.ts` whenever `selfHeal` is not `false`. `search.ts` hands it to `openReadOrSelfHeal` together with `serveBuilding`, and `store-open.ts` passes it to the background build. The background build is reached only through `openReadOrSelfHeal(effectiveConfig, { serveBuilding: true })` in `search.ts`, which every `search()` call that does not pass `selfHeal: false` runs. No other caller of `openReadOrSelfHeal` passes `serveBuilding`.
   - On the base of this branch, 11 calls in 10 files reach it: `src/cli/brain/verbs/sgrep.ts`, `src/cli/search/verbs/query.ts`, `src/mcp/search-tools.ts`, `src/core/bench/failure-modes.ts`, `src/core/bench/phases.ts` (two calls), `src/core/brain/deep-synthesis.ts`, `src/core/brain/file-recall.ts`, `src/core/search/cross-vault.ts` (the active origin, through the options it receives), `src/core/search/feedback.ts` (the capture, which moves to `feedback-capture.ts`) and `src/core/search/benchmark.ts`. The calls that pass `selfHeal: false`, for the read-only origins of `cross-vault.ts` and in `src/core/search/rerank-fit-check.ts`, need no input.
   - Each portable caller among them receives the input as a required input from its own caller and forwards it, up to the host or entry code that builds it. On the same base 19 further files import these callers directly or name the capture, some of them for types or a re-export only, before the callers further up. Task 0.3 names every file that forwards the input.
   - The host members are defined in host or entry code that the route already loads. They load `ensure-current.ts`, `src/core/config.ts` and `index.ts` lazily when first called, so the fresh-process traces show the same modules at the same points. Each member is called at the point where its lazy load stands today, the resolution inside the same `try`.
   - No member has a default that reads process state. A search that reaches the background build without the input fails before any start. The existing `catch` around the resolution stays, so a resolution that throws still means the search builds the index itself. `store-open.ts` compares the shapes as before and imports neither `index.ts`, `src/core/config.ts`, `ensure-current.ts` nor any other host file.
4. The two type-only edges inside the cycle need no cut. Measured, they lie on no cycle once the edges of classes 1 to 3 are cut.

These limits apply to the internal cuts in addition to the limits for every cut below:

- New files only under `src/core/search/`. A new file imports a declared module only through its door and never imports a shim.
- Moved declarations stay verbatim apart from import lines, the outcome parameter of class 1 and the reindex-start parameter that `captureRecallFeedback` forwards to `search()`.
- Every lazy demand point stays at the same call site and loads no module earlier than before. It stays a lazy `await import`, or, for class 3, becomes a call of a host-supplied member that loads its module lazily when first called. The fresh-process traces show this.
- The traces may differ from the old ones only by these documented changes. `feedback-capture.ts` loads with `index.ts` through its re-export. `index-repair.ts` loads with `self-heal.ts` through its re-export and in place of `self-heal.ts` at the lazy load of `indexStatus`. That lazy load now loads fewer modules and drops only modules without a top-level statement that has an effect (`self-heal.ts` and `entity-refresh.ts`).
- `index.ts` and `self-heal.ts` keep every exported name. `feedback.ts` hands `captureRecallFeedback` to the new file and gains the function that receives the outcome. The rerun limit moves with the search call.
- Ranking, results and recall stay byte-identical (Decision 7, "Search behaviour").

No part of this lane graduates `core/search`. Its `module.json`, a pure door, the resolver and the value imports that keep `index.ts` from being one, and the relocation of `core/bench`, `core/brain/gaps` and the flat-root search files stay with a later change. None of them is in a cycle on the base.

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

1. Forwarding edges of validated relocation shims whose target is a later module. Projected: `src/core/state/migrate.ts` to `src/core/store-migration/state-migrate.ts`, and `src/core/brain/secrets/owner-acl.ts` to `src/core/runtime/owner-acl.ts`. They end in group 7 under R3 step 3, once no source file, test or open pull request imports the old path. Until then they hold proposals: 24 in the projection once group 4 cuts the one edge the storage exceptions hold. The assertion lists the held proposals of the reduced graph by level, importing file and target and accepts no unlisted one. While the first shim exists it keeps `core/store-migration` in a cycle with the storage row and `core/machine`, so a new upward import from `core/store-migration` would otherwise pass as held.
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

The lane is sequential and starts after the store door merges (Decision 6). Each part starts from the merged previous one, because the parts share records and generated files. Owners go in catalogue order, so a fact moved down in one part is in place for the later ones. Group 1 comes first because the configuration split and the assertion serve every later group. Group 7 comes last and needs no later cut. Because it cuts nothing, it may also run earlier, as soon as both shims qualify. The pairs its shims held then stay proposals through the closing edges of owners not yet complete: the cut list keeps the listed ones, `UNLISTED` takes the others (Decision 5), and task 7.3 closes once they are gone. No part relocates a file, so no part needs a relocation made in a later part.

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
3. A group lands in as many parts as its forecast needs. Cut a group into parts in catalogue order of its owners and, inside an owner, by unit, so that each part forecasts 70 to 90 changed files. A part under 60 takes the first owner or units of the next group. Group 3 has two parts at any ratio above 1.6, first `core/claims`, then `core/rules`. At 3.08 the `core/rules` part splits by unit again. Inside `core/search`, the carrier of class 3 is cut by caller rather than by unit (below).
4. Owners with no closing edge, such as `core/view`, `core/snapshots`, `core/brain/doctor` and the host modules after `core/machine`, belong to no group. Their residual cycles go to group 6 (Decision 1), and the final form covers them.
5. An owner moved to a later part never goes back to a part that has merged.

Group 5 also carries the internal search cuts (Decision 2, "The internal search cycle"). Classes 1 and 2 leave its entries and importing files unchanged: `feedback.ts`, `indexer.ts` and `store-open.ts` are already among its 40 importing files. They add 5 to 8 files by name at task 0.3: `feedback-capture.ts`, `index-repair.ts`, `self-heal.ts`, `visibility-surface-registry.ts`, the search guard of Decision 5 and up to three adapted tests. Measured on the base of this branch on 2026-12-14, group 5 holds the same 61 entries in 40 importing files as the projected row: `core/search` 31 entries, 4 of them at file level, in 22 files, `core/store-migration` 8 in 6 and `core/dream` 22 in 12. Without the carrier of class 3, the group forecasts 74 to 77 at 1.6. At 3.08 it forecasts 133 to 136, where `core/search` alone forecasts 78 to 81 and `core/store-migration` with `core/dream` forecasts 60, the floor of rule 3.

The carrier of class 3 adds the files that forward the reindex-start input. On the base of this branch these are the 10 files that hold its 11 calls, the 19 files that import them directly or name the capture, the callers further up to entry code, and 105 test files that call `search()` without `selfHeal: false`, which the required member makes pass the input. The tests pass the input that host code builds, through one shared helper under `tests/helpers/`, so that a test that reaches the background build today still starts it. Task 0.3 forecasts each part with these files by name and re-cuts the group with the ratio the previous part showed.

The carrier does not fit into the part that completes `core/search`. It lands first, cut by caller, in as many parts as the forecast needs, two or three at the counts above:

1. In these parts the member `backgroundBuild` exists but is optional, and `store-open.ts` keeps its lazy loads when the member is absent, so the background build behaves as before. This is a transition and not a cut. The forms that "Explicit host inputs" forbids bind the cut, which the part that completes `core/search` makes.
2. Each such part threads the input through the source callers it lists, up to entry code, or makes the test files it lists pass it. Where rule 3 needs more to reach 70, it takes the units `core/bench` and `core/brain/gaps` and the flat-root files of `core/search`, never a later owner, so catalogue order holds.
3. Such a part completes no owner or unit for the carrier work. Its acceptance for that work is items 1 and 3 to 6 below and the class 3 tests of Decision 7, run with the input supplied on every route the part threads.
4. The part that completes `core/search` makes the member required, removes the lazy loads of `ensure-current.ts`, `src/core/config.ts` and `index.ts` from `store-open.ts`, and holds classes 1 and 2, the search guard and the search acceptance. A route that still lacks the input then fails the type check.

Each part of groups 1 to 6 is accepted when all of these hold on its head:

1. The measurement program prints no `closing` line for an owner of the finished set. The finished set holds the storage row and the owners this and earlier parts completed. The storage exceptions print as `exception` lines and the shim exceptions as `shim` lines. They are not closing lines, and assertion item 4 of Decision 5 validates them. For an owner the part completes only in part, the program prints no `closing edge` line whose unit, or whose importing file for a flat-root file, the part lists.
2. `bun test tests/core/architecture/module-cycles.test.ts` passes with the finished set extended. On a temporary worktree of the head, add one type-only import from a file of an owner this part adds to the finished set to a later-module file that imports that file directly or through plan-conforming imports. The same test then fails and names this edge, and `bun run boundaries:cycles -- --json | jq .unlisted` rises by one. For group 1 the control is: append `export type {} from "./signal.ts";` to `src/core/brain/paths.ts`, a type-only import from `core/paths` to `core/rules`, where `src/core/brain/signal.ts` imports that file. Two cases need another form of the control:
   - A part that completes no owner shows the control on a unit it lists, with the same kind of import from a file of that unit. The measurement program then prints a `closing edge` line for that unit, so acceptance item 1 fails on the temporary worktree, and `jq .unlisted` rises by one. The permanent assertion guards such a unit only from the part that completes its owner. Until then acceptance item 4 bounds its owner at each acceptance.
   - An owner with no later module that may import it, such as `cli`, has no type-only control: in the catalogue only the entry units `mcp` and `openclaw` follow `cli`, and no entry unit may import another (Y2). Its control is a lazy back reference: append `export async function loadBack() { return await import("./<file>"); }` to a file of the owner, where `<file>` is a file of the same owner that imports it statically. This creates a run-time file cycle whose lazy edge is a file-level proposal. The test then fails on it, and `jq .unlisted` rises by one.
3. `bun run boundaries:update -- --base origin/main` runs, then `bun run boundaries:check -- --base origin/main` passes and a second update writes nothing. `bun run boundaries:report -- --json | jq .cuts.listed` falls at least by the listed closing edges of the part. `jq .unlisted` on the cycles form does not rise.
4. No owner outside the finished set has more closing edges than task 0.2 of this part recorded.
5. No baseline entry is added or grows. The gate shows this.
6. The gates of tasks section 8 pass.

The part that completes `core/search` is accepted only when these hold on its head as well:

1. The search measurement program of Decision 2 prints 0 cycles for `all`, `runTime` and `value`.
2. `bun run boundaries:cycles -- --json | jq '[.fileCycles[][][] | select(startswith("src/core/search/"))] | length'` prints 0, and `jq -c '[.proposals[] | select(.level == "file" and (.from | startswith("src/core/search/")))]'` on the same output prints `[]`.
3. `bun run boundaries:report -- --json | jq .cuts.file` falls by the file-level entries of `core/search` that task 0.2 found, 4 when none was gone.
4. `bun test tests/core/architecture/search-cycles.test.ts tests/core/architecture/module-cycles.test.ts tests/core/architecture/import-cycles.test.ts` passes.
5. The tests of Decision 7, "Search behaviour", pass, and `git diff --exit-code origin/main -- tests/core/search/score-stability.test.ts tests/core/search/recall-benchmark.test.ts tests/core/search/keyword-lane-top-score.test.ts tests/fixtures/recall-benchmark tests/contract/snapshots` exits 0.

Two known violations, each on a temporary worktree of that head, must fail:

1. Append `export type {} from "./search.ts";` to `src/core/search/feedback.ts`. The search guard fails and names `feedback.ts` and `search.ts`, the test "src/ carries no import cycle" of `tests/core/architecture/import-cycles.test.ts` fails, and the search measurement program prints one cycle for `all` and none for `runTime`.
2. Append `export async function loadSelfHeal() { return await import("./self-heal.ts"); }` to `src/core/search/indexer.ts`. The search guard fails, `tests/core/architecture/module-cycles.test.ts` fails on a file-level proposal of a finished owner, and `bun run boundaries:cycles -- --json | jq .unlisted` rises by one.

The last part of group 6 additionally switches the assertion to its final form. The proposals of the tree are exactly the exceptions plus the proposals held by shim exceptions. The graph without the exception edges has no module cycle and no file cycle in any edge set. Every unit cycle of that graph lies inside one planned module. `bun run boundaries:cycles -- --json | jq '[.fileCycles[]] | map(length) | add'` prints 0, which sums the `all`, `runTime` and `value` sets.

Group 7 removes each dormant upward shim whose condition holds. `scripts/relocate.ts` has no path filter, and `remove` on the whole archived plan of `relocate-serving-and-migration` removes all of its 18 shims or, while any of them is still imported, none. That change reserves the full `remove` for its own later cleanup. So write a derived plan in a temporary directory outside the checkout. It holds the `until` text of the archived plan unchanged, because the expected shim bytes depend on it, and only the move entries of the qualifying shims, copied verbatim. `bun scripts/relocate.ts remove --plan <derived plan> --dry-run` must name exactly those shims. Then run it without `--dry-run`. The other 16 shims stay with the relocation change's cleanup. A later `remove` on the full plan classifies the two removed shims as removed and does not refuse them (`scripts/relocation/classify.ts`). Group 7 also removes their exceptions, their held proposals and their records. A shim whose condition fails keeps its exception, and the pull request states which open pull request imports it. When no shim qualifies, group 7 writes no plan and runs no removal, because `scripts/relocation/plan.ts` refuses a plan without moves. Both exceptions stay with their held proposals, task 7.3 records the importers that block each shim, and group 7 holds only the archive. Once the storage exceptions end outside this lane, `bun run boundaries:cycles -- --json | jq '([.fileCycles[], .moduleCycles[]] | map(length) | add) == 0 and .listed == 0'` prints `true`. The update then deletes `boundaries/cycle-cuts.jsonl`, and `boundaries/recorded.txt` keeps its `cuts` line.

## Decision 5. The permanent assertion and the records

`tests/core/architecture/module-cycles.test.ts` uses `scripts/boundaries/graph.ts`, `catalogue.ts`, `planned.ts`, `cycles.ts` and the shim validation of `shims.ts`. The first part of group 1 writes its records from the program's output on its base:

- `ORDER`: the catalogue rows of that base in their order, the storage row named by its layer.
- `FINISHED`: the owners whose cuts are complete. At first it holds only the storage row, matched by its layer: after the third change its only closing edges lead to `core/machine`, and those are exceptions. Each part extends it.
- `EXCEPTIONS`: the records of Decision 3.
- `HELD_BY_SHIMS`: the proposals of the reduced graph that stop being proposals once the shim exception edges are removed from it, by level, importing file and target.
- `UNLISTED`: the proposals the cut list does not hold that are neither exceptions nor held by shims, by level, importing file and target. In the projection these are at most the 7 unlisted closing edges outside the storage row and the 2 unlisted dropping edges. A group 7 that runs before the owners that keep its held pairs are complete adds those of them the cut list does not hold (Decision 4).

Both records use the identity the cut list gives a proposal, level and the two files (`cutIdentity` in `scripts/boundaries/cuts.ts`). One edge can be a proposal at both levels, as `src/core/search/pipeline/store-open.ts` to `src/core/maintenance/ensure-current.ts` is, so a pair alone would let a new proposal at the second level match a record of the first.

It asserts:

1. The rows of `ORDER` appear in the catalogue in the same relative order. A missing row fails. A row added by another change may appear anywhere. The storage row is matched by its layer, never by the name `core/store` or `core/store-engine`.
2. No closing edge and no file-level proposal has its importing file owned by a finished owner, unless it is an exception.
3. On the reduced graph, which keeps the exception edges and drops every other closing edge, a proposal of a finished owner that stops being one once the exception edges are removed as well is listed in `HELD_BY_SHIMS`. On the reduced graph without the exception edges, no module cycle has a finished owner as its lowest member.
4. Each exception is still an edge and still a proposal, with a date and an end condition from the closed list of Decision 3. Its kind holds: its importing file is a validated shim whose target is a later module, or it leads from a storage-row file to a `core/machine` file. Every edge from a storage-row file to a `core/machine` file is an exception. A storage exception without the mark `unlisted` is an entry of the cut list. A stale exception fails until it is removed.
5. `HELD_BY_SHIMS` and `UNLISTED` are exact. A pair that is no longer such a proposal fails until it is removed, and a proposal of either kind that is not listed fails.
6. In the final form, the conditions of the last part of group 6 hold and `UNLISTED` is empty.
7. The same function runs over synthetic trees. A closing value import fails. A type-only closing import fails. A dropping edge fails once a new plan-conforming import makes it closing. Two dropping edges that close a cycle with a finished lowest member fail. Two swapped catalogue rows fail, also where no edge runs between them. A stale exception fails. A new storage-to-machine edge fails, and so does a storage exception without the mark that the cut list does not hold. A new edge from `core/store-migration` to `core/machine` while the first shim exists fails as an unknown held proposal. A new unlisted proposal fails. A recorded held or unlisted pair that becomes a proposal at its second level fails as a new proposal. A dropping edge of a finished owner that a storage exception alone holds on the reduced graph fails, although the same edge stays a proposal on the full graph through closing edges of later owners. A valid tree passes.

The assertion names what the cut list cannot hold: the order, the date and condition of each exception, the held and unlisted proposals and the finished owners. It covers listed and unlisted proposals alike. It also closes the gap that `bun run boundaries:check` leaves by design, where a new import inside a cycle passes the gate. The `cycle-report` capability and the boundaries program stay unchanged, because changing the gate's contract would affect every open change that refreshes the list.

The pre-commit hook and the static CI job run `bun run boundaries:check` and not this test. The enforcing gate is the CI test job, which selects the test for every change under `src/` and of `docs/module-catalogue.json` because the test imports `scripts/boundaries/graph.ts`. In the first part of group 1, commit a one-line source change in a temporary worktree. Run `bun scripts/test-selection.ts select --base <base> --head <head> --out <temporary directory>/plan.json` and check that the plan selects the test.

A change that removes an edge named in `EXCEPTIONS`, `HELD_BY_SHIMS` or `UNLISTED`, or makes a named pair stop being such a proposal, deletes those lines and nothing else in the test file, in the same change. The one addition is the change that removes a shim while closing edges of owners not yet complete keep a pair it held a proposal: it moves that pair from `HELD_BY_SHIMS` to `UNLISTED` when the cut list does not hold it. This holds for the changes that end storage exceptions, for any change that ends a cycle elsewhere, and for the lane.

`tests/core/architecture/import-cycles.test.ts` asserts that the static and deferred import graph of `src/` still has a cycle, as proof that its exclusion of deferred imports matters. The file-level cuts of groups 1 and 5 end every run-time file cycle, and that assertion then fails. The part after which `importCycles` over the deferred graph is empty on `src/` replaces it in the same part: it proves the exclusion on a synthetic graph in which a deferred import closes a loop, keeps the check that the deferred graph has more edges than the static one, and asserts that the deferred graph of `src/` has no cycle. This is the one change to an existing assertion, and the part states it as such.

The search guard. The part that completes `core/search` adds `tests/core/architecture/search-cycles.test.ts`, written before the search cuts and run to its failure on the merged base. It builds the graph with `scripts/boundaries/graph.ts`, assigns owners with `plannedModules` and asserts that the files the catalogue assigns to `core/search` hold no strongly connected component over all edges between them: value, dynamic and type-only, including `import("x").T` in type position. A failure names the members and their edges without a value kind. Floors keep it from passing on a lost input: at least 150 files and 600 edges among them (208 and 736 on the base). Synthetic graphs show that a type-only back reference fails, a lazy back reference fails and a valid graph passes. The module-cycles assertion covers only proposals, and the regular-expression graph of `import-cycles.test.ts` misses `import("x").T`, so neither replaces this guard. It stays after the lane, like the module-cycles assertion. It imports `scripts/boundaries/graph.ts`, so the CI test selection runs it for every change under `src/` and to the catalogue. The graph build takes about 6 seconds.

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
- `tests/core/architecture/module-cycles.test.ts`, for line deletions by a change that removes an edge named in `EXCEPTIONS`, `HELD_BY_SHIMS` or `UNLISTED`, or makes a named pair stop being such a proposal (Decision 5)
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
| Lazy loading | The fresh-process traces of the first change and the start-up smoke load the same modules at the same demand points, apart from the documented changes of "The internal search cycle" | An added eager import is detected by those traces |
| Compatibility | CLI, MCP and plugin snapshots, golden store bytes, released upgrades 2.0.1, 2.2.0, 2.6.1 and 2.6.4, live plugin schemas and shared mode | Their existing synthetic difference cases still fail |
| Search | The planned search files hold no file cycle in any edge set, and ranking, results and recall stay identical (below) | The synthetic cases of the search guard and the two known violations of Decision 4 |

Use temporary roots and synthetic inputs for every adverse case. Do not edit tracked code or recorded expectations to demonstrate a failure. For shared-mode tests use the isolated environment of the archived `decouple-store-and-diagnostics` design.

### Search behaviour

The internal search cuts keep search behaviour identical. This evidence binds the part that completes `core/search`:

- Golden output. `tests/core/search/score-stability.test.ts` pins the ordered `(path, score)` window over the committed corpus `tests/fixtures/recall-benchmark` with the deterministic local embedder. `tests/core/search/recall-benchmark.test.ts` pins hit@5, MRR and answer containment. `tests/core/search/keyword-lane-top-score.test.ts` pins the keyword floor. None of them, the corpus or `tests/contract/snapshots/` changes.
- Class 1: `tests/core/search/feedback.test.ts`, `tests/core/search/feedback-spend-gate.test.ts` and `tests/mcp/recall-feedback-tool.test.ts` hold the re-run, the contributions, the degraded codes and the narrowed count. `tests/core/architecture/visibility-surface-census.test.ts`, `write-site-census.test.ts` and `brain-literal-census.test.ts` keep their rows.
- Class 2: `self-heal.test.ts`, `self-heal-keeps-embeddings.test.ts`, `index-repair-plan.test.ts`, `store-open-locked-upgrade.test.ts` and `indexer.test.ts` under `tests/core/search/`.
- Class 3: `tests/core/search/first-search-background-build.test.ts` and `tests/core/search/config.test.ts`, with a characterisation run green on the old implementation first: own overrides keep the build in the search, a throwing resolution gives no target, and an equal shape starts the child once for concurrent searches of one shape. Each part of the carrier runs them with the input supplied, and the part that completes `core/search` runs them again with the member required.
- Surfaces and loading: `tests/contract`, `tests/cli/entry-lazy.test.ts`, `tests/cli/serving-load-trace.test.ts`, the fresh-process traces of the first change and the start-up smoke.

## Disagreements settled in review

Two review reports were read against the code in each of two rounds. Where they proposed different fixes, or one report found open what the other judged settled, this design takes the one the code supports.

First round:

- The search edge cut at two levels. One report proposed cutting it once with the file-level group in group 1, the other moving the four file-level proposals of `core/search` to group 5. The cut list holds `core/search/pipeline/store-open.ts` to `core/maintenance/ensure-current.ts` at both levels, and `store-open.ts` and `core/search/indexer.ts` import at both levels. Group 5 therefore cuts both levels of `core/search`, so these files are edited once and `core/search` enters the finished set whole, without a second set for file-level owners.
- When the store door lands. One report offered a carve-out for the two storage files, the other a self-expiring exception kind. Both offered starting the lane after the store door. The store door's engine declaration keeps `core/paths` out of the engine's reach, and both target files are on its allowlist. Only the late start lets group 1 finish `core/paths` without an extra exception.
- How shrinking is enforced. One report asked for a comparison with the base inside the test. The CI test job checks out one commit without history, so that comparison would be skipped. The cut list gate already reports grown entries against a base. So listed storage exceptions are tied to the cut list, and only the marked unlisted ones rest on review.
- The negative control. One report offered making the finished set self-checking: an owner with no closing edge outside the set would fail. That would pull owners in no group, with their residual work, into group 1. Instead each part adds a control from an owner it completes.

Second round:

- The storage row in the finished set. One report judged acceptance item 1 settled, the other found that it cannot hold. The program classified every proposal as `shim`, `closing` or `dropping`, so on the base of this branch it printed the 41 storage-to-machine edges as closing lines of the storage row, which is finished from the first part. The program now prints them as `exception` lines, and assertion item 4 validates them apart.
- The graph of the held check. One report judged it settled, the other found that it removed the exceptions it was meant to test. The storage-to-machine edges are closing edges: `core/machine` reaches the storage row through imports that follow the order. "The graph without every closing edge" therefore held no storage exception, and the check of task 4.2 could never fail. Assertion item 3 now works on the reduced graph, which keeps the exception edges, and `HELD_BY_SHIMS` is measured on the same graph.
- The identity of the records. One report judged the held and unlisted records settled, the other asked for the level in their key. `cutIdentity` in `scripts/boundaries/cuts.ts` keys a proposal by level and both files, and `store-open.ts` to `ensure-current.ts` is a proposal at both levels, so the records take the level.
- The control of a part that completes no owner. Both reports found it undefined. One proposed reading the owner's closing line, the other a control scoped to the completed units, plus a lazy control for `cli`. The program counted closing edges per owner, so a closing line of an owner whose other units still hold closing edges proves nothing. It now prints one line per closing edge with its unit. `cli` is followed in the catalogue only by the entry units `mcp` and `openclaw`, which may not import it (Y2), so no type-only import from `cli` can be closing. Both forms are taken.
- Lazy demand points. One report asked that no module load earlier than before and that the traces show the same modules, the other that the documented changes be allowed. `index.ts` re-exports `captureRecallFeedback` by a static export, so `feedback-capture.ts` loads with `index.ts`, and `self-heal.ts` will re-export the names of `index-repair.ts`. Traces with exactly the same modules cannot hold for classes 1 and 2. Both are taken: no module loads earlier, and the changes named in "The internal search cycle" are the only ones allowed.
- The carrier of the reindex start, raised by one report only. Its fix, a required search option forwarded from entry code with the callers forecast by name, is taken. The code adds one fact the report did not count: 105 test files call `search()` without `selfHeal: false`, and the type check covers `tests/`, so the required member reaches each of them. No single part of 70 to 90 files can hold that, so the carrier lands in parts of its own with a transitional optional member, and the part that completes `core/search` makes it required (Decision 4).

## Risks / Trade-offs

- Supplying values can reach further up the call chain than estimated. The forecast at each start re-splits before the work begins, and the first ratio is measured.
- The carrier of the reindex start reaches the source callers of `search()` up to entry code and 105 test files. Its transitional optional member keeps the old lazy loads until the part that completes `core/search`. A route the carrier parts missed then fails the type check, not a search at run time.
- An inversion adds plan-conforming imports, which can turn a dropping edge closing. The program, acceptance item 4 and the assertion measure this on every head.
- The projection can drift from the merged tree. Task 0.2 replaces it.
- The lane waits for the store door. Starting earlier would edit store door paths or leave `core/paths` unfinished.
- The storage exceptions keep one strongly connected set of modules alive after the lane. They are named and dated, and each names the change or inventory row that ends it.
- An ownership correction can hide a dependency. Keep both mappings and the evidence.
- Edges with an end in one of the 67 unclaimed flat-root files are outside every planned-module measure. This lane claims none of them unless a cut requires an evidenced correction. It reports their number unchanged or lower.
