# Tasks for the link graph module

Work in order. The move is merged. Part A is pull request 3a, link graph seams: the format cut into `src/core/text/plain-text.ts` and the seams, namely the Store slot, the wikilink index value, the time and note path seams, the session mining handle, and the settings and accept ports of the hub thresholds and `acceptBridge`. Part B is pull request 3b, declare link graph: it starts from the result of part A and carries the rules, notes and claims door edges, the door, `module.json`, the sessions exception, the catalogue, the accept file, the door test, the promise tests, the page, the handlers, the census, the records and the archive. Keep the artifacts together through both parts. Part B keeps the task numbers the design refers to.

Use temporary roots from `tests/helpers/temp-dir.ts` and synthetic inputs. Run compatibility tests green before changing their subject. Run each new test to its intended failure before implementing the missing behavior. Keep assertions when adapting call sites. Use independent disposable copies for negative controls.

## Part A. Pull request 3a: link graph seams

### A0. Establish the base

- [x] A0.1 Measure the base of the part: the static value closure of every entry, hook and literal dynamic target (the design listing), the traced figures of the 13 rules commands, `brain note`, the eight rules tools and `brain_note`, the 24 hook rows of `tests/hooks/hook-load-pins.test.ts`, and `bun run boundaries:measure -- --save` for the comparison of A5.
- [x] A0.2 Record the decisions beyond the specification:
  - Two pull requests. Part A needs no notes door and carries no declaration or door. Part B needs notes pull requests 2a and 2b merged.
  - No new source file except `src/core/brain/link-graph/index.ts` and, by B0.2, its opener `open.ts`. The three format names go into the existing `src/core/text/plain-text.ts`; every new type, port or holder goes into an existing file. A new file in the text or paths closure costs every traced route one file; five new kernel files added five files to every route.
  - The load rule applies to every door edge. Before writing a static import of a door into a file, compare the static closure of every load point with and without the door (design Decision 4). Class 1, no load point grows, is allowed. Class 2, only owned routes of the link graph grow, is allowed and pinned. Class 3, a hook entry, an entry file or a route pinned by another module would rise above its pin, is forbidden; the remedy in order is to lower pure facts into an existing kernel file, put the members on a context the function already takes, composed by the caller at its async demand point, or stop and report. Class 4, only other unpinned routes or dynamic targets grow, is allowed as an accepted load listed exactly in `accepted-loads.json` with the reason "forced door edge (D6)".
  - Claims members travel through the options object of `acceptBridge`; policy members travel with the configuration read (design Decision 3).
  - Link graph takes from notes exactly `readLogSnapshot` and the type `UnreadableLogDay` (`session-refs.ts`), `scaffoldStub` (`repair-lane.ts`), and `minimalSpellingFor` through the forwarder `minimal-spelling.ts`, whose only importer is its own test. `DanglingLinkTarget` is unused.
  - Rules door edges wait for notes pull request 2a. The rules door adds 28 files to the MCP entry on the base of part A; after notes pull request 2a it is in the MCP entry (`brain_note` 1672 to 1700, rules tools unchanged). The rules door edges are in part B and allowed only if the census shows class 1, 2 or 4.

### A1. Wiki-link format cut (design Decision 4)

- [x] A1.1 Put the format type `WikiLinkFormat`, the frozen choices `WIKI_LINK_FORMATS` and the validator `isWikiLinkFormat` into the existing `src/core/text/plain-text.ts`, with bodies unchanged, and export them through `src/core/text/index.ts` (the type by a whole `export type` statement). Create no new source file. Re-point `src/core/brain/link-graph/format-wikilink.ts`, `src/core/config.ts` and `src/cli/brain/verbs/links.ts` to the text door, widen `tests/contract/kernel-doors.test.ts` with exactly the three names, name them on `docs/modules/core/text.md`, and carry the kernel-doors delta.
- [x] A1.2 Run the kernel doors test and the format tests. The move of `backlinks.ts` and its relocation plan are not part of this change: `combined-relocation` already did them, so no plan, shim or `relocate.ts` step remains.

### A2. Seams (design Decision 3)

- [x] A2.1 Apply the time and note path seams at the five time callers and the three note resolutions. Update `synthesise.ts`, `analytics-tools.ts` and direct cluster tests with explicit instants, and assert the cluster stamp. Supply the session scan instant from the doctor check and the orphan repair verb, with the log snapshot required in `collectKnownSessionIds` and built in `orphan-repair.ts` from the moved private `readLogEntries`, whose read failures keep their place in the refusal; `session-refs.ts` keeps only the type `UnreadableLogDay`, and `orphan-repair.ts` imports `readLogSnapshot` from `../notes/record-reads.ts` because the notes door is not on the base. Refuse an instant that is not a finite number before any surface is read. Test the inclusive UTC day boundary of the store-only lifecycle read. Exercise absent, escaping and linked targets without writing. Extend the refusal match of `brain_bridges accept` by `drive-relative note path`, and on the Windows shards check that a drive-relative source or target answers `INVALID_PARAMS` and the command exits 1.
- [x] A2.2 Move mining home discovery to the sessions host, pass the value through the scanner and replace the two mining collections with the run handle of `openSessionMining`. Adapt `tests/core/brain/link-graph/session-mining.test.ts` with explicit synthetic homes, both separators and run lifetimes, and keep the outcomes of `tests/core/brain/sessions/import-mining.test.ts` unchanged. The import loop closes the handle in `finally`.
- [x] A2.3 Scope suffix indexing to the links walk with `buildWikilinkIndex` and snapshot reuse to the lifetime of `src/core/search/store.ts`. Only the keyed slot `Store.slot(key, create)` and its cleanup belong in the search store, with one new test case for the close order, a repeated close and the refusal after close. Keep the directed and undirected algorithms, revision check and query behavior. Remove all four module-level collections.
- [x] A2.4 Give the hub thresholds the settings port `LinkGraphSettingsPort` (`auditMoc`, `resolveHubThresholds`, `loadHubPagePool`, `selectHubCandidate`, `createIdeaHubStager`), composed at the async demand point of `brain moc-audit`, `brain_moc_audit` and `brain inbox-drain` and from `tests/helpers/policy-capabilities.ts` in tests. Keep the base fallback: every failure of the configuration read answers the defaults. Refuse a port that lacks a member and a closed policy handle before the read. Test that an invalid settings file and any other read failure fall back, and that a closed handle and a partial port throw.
- [x] A2.5 Give `acceptBridge(vault, source, target, opts)` the accept port `BridgeAcceptPort`, composed in the accept handlers of the command and the tool from the claims door and a policy handle opened for the vault, and by `bridgeAcceptContext` in tests. Refuse a port with a missing member before any read or write. Test that a link the schema pack forbids is refused through the function, the command and the tool, and that nothing is written.
- [x] A2.6 Measure every route whose handler gained a demand point and pin the accepted figures of design Decision 3 in `tests/cli/link-graph-routes.test.ts` and `tests/mcp/link-graph-routes.test.ts`, with the unowned `brain inbox-drain` at its figure before the demand point.

### A3. Records and checks of part A

- [x] A3.1 `bun run boundaries:update -- --base HEAD`, then `bun run boundaries:measure -- --compare` against the saved base: no added file, no finding. Reconcile the `core/runtime` row of both catalogue forms and run `bun run boundaries:catalogue`. Update the live counts of `docs/modules/forwarding-paths.md`.
- [x] A3.2 `bun run scripts/pack-manifest.ts --write`, `bun run catalog:build`, `bun run sync-plugin-mirrors`, and the OpenClaw bundle rebuilt with the CI pin in a clean copy, proven by a second clean build.
- [x] A3.3 Type check, lint, format, the four surface checks, the architecture and contract folders, the hook pins, the route tests of the rules module and of part A, the censuses and `openspec validate link-graph-module --strict`.

## Part B. Pull request 3b: declare link graph

### B0. Establish the base

- [x] B0.1 Re-measure on the base of the part: the inventory of the door, every incoming and outgoing pair, the static closure of every load point, the traced figures of the owned commands and tools and of every foreign route that reads the graph, and the 24 hook rows.
- [x] B0.2 Record the decisions beyond the specification: one light door instead of eager re-exports, the operations of rules, claims, notes and policy from the caller, one pull request whatever its number of paths, because a required member and the callers that fill it cannot land apart, and the accepted growth of `brain orphan-repair` by at most four files.

### B1. Ports and consumers

- [x] B1.1 Give the functions of the module their narrow ports and an up-front refusal of a missing member, by name and before any read or write.
- [x] B1.2 Give the synchronous consumers outside the module the backlink index and the session scan through the value they already take: the doctor, the digest, the explorer, the stale dependency audit and the backlink resource.
- [x] B1.3 Compose the operations in `src/cli/brain/helpers.ts` and `src/mcp/rule-claims-operations.ts` at the demand point of each command and tool.
- [x] B1.4 Pay for the added files at the same routes: delete the six files of design Decision 4 and take their names from the file or door that declares them.

### B2. Door and declaration

- [x] B2.1 Add `index.ts` and `open.ts` with the 15 groups of design Decision 4, and move the eleven commands, the five tools, the session import and every asynchronous consumer to the handle.
- [x] B2.2 Add `module.json` as in design Decision 2, remove the mining exception of sessions and add the link graph to its `allow`, and reconcile both catalogue forms.
- [x] B2.3 Teach both censuses the opener and the ports of this module, with a fixture for each rule. The table keeps its bytes.

### B3. Contract and tests

- [x] B3.1 `tests/contract/link-graph-door.test.ts` and `tests/contract/link-graph-loads.test.ts`: inventory, bindings, kernel names, handlers, group files and closure of the door.
- [x] B3.2 `tests/contract/link-graph-promises.test.ts`: the six promises through the door only.
- [x] B3.3 `tests/core/brain/link-graph/caller-operations-required.test.ts`: every required member of every consumer.
- [x] B3.4 `tests/cli/link-graph-routes.test.ts` and `tests/mcp/link-graph-routes.test.ts`: measured pins for all owned commands and tools.
- [x] B3.5 `docs/modules/core/brain/link-graph.md` in at most 80 lines.

### B4. Records and checks

- [x] B4.1 `bun run boundaries:update`, `bun run boundaries:catalogue`, `bun run scripts/pack-manifest.ts --write`, `bun run catalog:build`, `bun run sync-plugin-mirrors`, and the OpenClaw bundle with the CI pin in a clean copy.
- [x] B4.2 The commands of design Acceptance, the surface checks, the censuses and the whole suite. The figures are in `evidence.md`.
- [x] B4.3 Archive with `openspec archive link-graph-module --yes` after the changes it builds on are archived, then `openspec validate link-graph-module --type spec --strict`. Done: archived with the other merged changes.
