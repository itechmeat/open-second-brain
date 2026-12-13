# Design

## Context

The input is the tree with `kernel-doors` and `decouple-store-and-diagnostics` applied. The authoring snapshot predates both. Use the kernel doors and the separated checks found on that input. The old imports in this snapshot are evidence of responsibilities, never authority to put a feature import back. Preserve the three listed dynamic edges from `src/cli/dispatch.ts` into `src/mcp/` on that input.

One measurement determines the choice of root. Run from the repository root with the project dependencies available.

```sh
bun -e '
import { buildGraph } from "./scripts/boundaries/graph.ts"
import { unitOf } from "./scripts/boundaries/units.ts"
const g = buildGraph(process.cwd())
const inside = p => p.startsWith("src/core/store/")
const e = [...g.edges, ...g.importerEdges].filter(x => inside(x.to) && inside(x.from) === false)
const units = e.map(x => x.from.startsWith("src/") ? unitOf(x.from) : "core/store")
console.log(g.errors.length, e.length, new Set(units).size)'
```

On 2026-12-13 this prints `0 3647 57` for extraction errors, incoming file pairs and distinct baseline files by the filing rule of `scripts/boundaries/entries.ts`. These are measurements of the mixed directory before declaration. Recompute after the prerequisites. The aim of 70 to 90 changed paths is a planning estimate for the entire change, with generated files, tests and archive counted. Report the actual breakdown. Do not pad the change or cut proof to reach it.

## Decisions

### Decision 1. Fix the working name at declaration

Use the catalogue rule “How to read a row”. Fix the working name `core/store` as `core/store-engine` at the same position, layer and tier. This is one row. A direct declaration over the mixed directory would bind every private feature file to storage and spend much of the change recording deep imports.

- In both catalogue forms add the new unit to that row, retain the old unit and other outstanding feeds, update references to the module in current dependency lists, and keep mentions of historical paths and measurements accurate. Rename no other module. A feed describes eventual ownership. It grants no import right.
- Update the store hypothesis, declaration status, tier table and exceptions account. Distinguish the host bridge, migration work and domain parts of Decision 4 from the layout still destined for storage. Keep the hypothesis for unfinished feeds. Add `core/machine` to its own row's units if the bridge creates that unit.
- Reconcile measured dependencies of undeclared rows against the resulting tree, including `intended`. For declared rows use the declarations. Use the archived measurement aid's `fill` as a comparison for undeclared rows only. A mismatched tier, missing feed or stale dependency must fail `check`, and a different documented row must fail `doc`. Demonstrate those cases on temporary copies of the catalogue inputs. Preserve unrelated decisions and the historical tables.
- Declare `src/core/store-engine/module.json` with `layer` equal to `storage`, `tier` equal to 2 and `allow` exactly the kernel doors used by any edge. Use M1 ordering. Forbid reaching `node:child_process` under M3. No computed load, process discovery, alternate loader, kernel inner import or new import of a shim.
- The new unit has no inherited breaches. In synthetic trees require D3 to reject a foreign re-export, D4 to reject a self-import, M3 to follow a forbidden import through a shim, and C2 to reject an environment read. Use existing gate cases where they already distinguish the violation. No declaration at `src/core/store`, no second door there, no nested declaration, no new package. Outside imports of the engine land at its door except the exact R2 forwarders of Decision 5.
- Examine both graph edge lists and all declarations. A kernel exception into a feeder cannot be converted into a kernel dependency on storage. No kernel path may lead through a new shim into storage. Resolve such an inversion at the lower contract before accepting the declaration.

### Decision 2. The public contract

The following is the complete named surface. The door holds D2 and D3 re-exports only. Whole type statements carry the type list. Inside the unit use direct relative imports with the extension. The interface below specifies observable types and call shapes, leaving representation and file layout open.

| Values | Contract |
| --- | --- |
| `initStore(location, options)` | Explicit creation or completion returning `InitStoreResult`. Use the existing partition selection and initial id rules with the explicit source in Decision 3. |
| `inspectStore(location)` | `StoreInspection` or `null`, with no creation, refresh, binding or ledger write. |
| `openStore(context)` | Returns a live `StoreHandle` for an existing store or throws. |
| `appendRecord(handle, input)`, `appendRecords(handle, inputs)` | One `AppendResult` or an array in input order. Inputs are already placed and attributed. An empty batch on a live handle returns an empty array. |
| `appendedBeforeFailure(handle, error)` | Results by input index with absent positions undefined, or null if none. No process-wide table of failures. |
| `readShard(handle, partition, rel, options?)` | `ShardRead` for a validated partition-relative shard, with optional offset and upper byte limit. |
| `readStreamRecords(handle, partition, ref, options?)` | `StreamRead` in shard order, with optional device, month, record predicate, checkpoint and upper bounds. |
| `shardRelPath(ref, device, month)` | Validated sync key including ledger name only for the ledger stream. |
| `parseHlc`, `formatHlc`, `compareHlc`, `compareRecords`, `prepareRecords` | Existing pure clock parsing, formatting and ordering, record order and generic preparation. |
| `StoreInitRefusal`, `StoreOpenError`, `NoStoreError`, `StoreIdentityError`, `HeldPartitionLostError`, `LinkedVaultStoreFolderError`, `RelocatedStoreUnavailableError`, `PartitionUnavailableError`, `RecordTooLargeError` | Preserve the existing error hierarchy, discriminants and information used by callers. |
| `StoreClosedError` | Identifies every use after close. |

Types exported separately, grouped by purpose below.

| Purpose | Names |
| --- | --- |
| Lifetime | `StoreLocation`, `StoreContext`, `StoreHandle`, `StoreInspection`, `InitStoreOptions`, `InitStoreResult` |
| Layout and order | `StorePartition`, `StoreStream`, `StreamRef`, `Hlc`, `RecordBody`, `StoreRecord`, `PreparedRecords` |
| Operations | `AppendInput`, `AppendResult`, `ReadShardOptions`, `ShardRead`, `StreamReadOptions`, `StreamRead` |

The functions are synchronous. Use the pre-change public shapes in `store-init.ts`, `store-open.ts`, `constants.ts`, `store-paths.ts`, `hlc.ts`, `envelope.ts`, `fold.ts`, `appender.ts`, `reader.ts` and `read/stream-read.ts` under `src/core/store/` for the named data and results. The following differences apply at the new door only.

1. The location replaces the old init option `root`. Read options cannot override the partition root, pass mutable tails across stores or change the current store. No per-append ambient defaults, direct filesystem path as a shard selector, test callback or cache switch.
2. A handle offers the read-only facts `root`, `storeId`, `device`, `deviceStateDir`, `partitions` and `close(): void`. A plain object with the old facts does not confer a live handle. Changing a returned collection cannot grant access to a partition.
3. A shard read exposes offsets, pending tails, verification diagnostics, compactions and blob status. A stream read exposes records, unreadable paths, skipped pending state, blob names and counts by kind. A stream scan does not silently become a sorted fold. Preparation orders and deduplicates a supplied set separately.
4. Keep raw locks, local paths, blob creation, trust switches, configuration resolution, routing, concrete folds, migrations and diagnostic registration private or outside the engine. No bypass that accepts a replacement root or a process command.

### Decision 3. Explicit inputs and state

`StoreLocation` requires read-only `root` and `storesStateDir`, both resolved absolute native paths. The latter names the existing machine-local stores directory, before the store id. Reject relative inputs without resolving against the working directory. No vault is required. Composition resolves configuration, default or reserved placement, allowed vault binding and the machine directories before handing over the location.

The new `InitStoreOptions` requires a read-only `newStoreId: () => string` in addition to the optional `partitions` and `storeId`. Call it only for first creation with no supplied id. Validate the resulting ULID. Test completion with a source that throws if called, and creation with an invalid supplied id. Inspection needs only the location.

`StoreContext` extends `StoreLocation` with read-only `device: string`, `now: () => number` in milliseconds, `nextRecordId: (physicalMs: number) => string` and the narrow inputs below. The local device must pass the existing platform-specific check. An invalid device fails before open can refresh a file. Peer records retain the platform-independent format grammar. Capture the final subject-specific service signatures in the checked type contract. No configuration bag, environment object, mutable default, singleton setter or general callback for running code.

| Input or state | Ownership and observable boundary |
| --- | --- |
| Local identity and directories | Derive the device state directory from the actual store id. Use this base for held-partition history, quarantine, seen shards, bindings and verification. In the old code `recordHeldPartitions` accepts directories while `lostHeldPartitions` consults defaults. A new open cannot split the two. |
| Attribution and visibility | The writer supplies attribution, scope, topic, vault association, kind, partition and body at the existing granularity. Resolve caller reach, operation privacy, content protections and placement before entering the raw append. A context never widens reach. No fallback to another partition. |
| Admission | Preserve the fail-closed test preload guard and the required-kind check on every nonempty append before mutation. Supply the current decision or a required narrow check for the target and inputs. An unavailable decision cannot permit writing. Retain freeze, binding and migration gates at their existing product boundaries. |
| Locking and relocation | Supply wait allowances, holder identity, liveness answers and warning sink where needed. Keep process inspection and exit handling outside. Preserve the lock targets, order, stale-holder rules, retries, release and refusal behaviour. Hold no lock across an unrelated operation. |
| Issued and observed clocks | Keep durable state per store and device. Scope received floors to the relevant store, including both ends of a validated move. An observation by one caller must constrain the next reply on the same machine, including a reply through another handle. Carry it across a handle boundary explicitly or durably. |
| Read state | Scope prefix trust, counters, own-append evidence, tails, quarantine data, seen sets, pending ledger writes and read-only depth to the correct lifetime. Cache eviction must be indistinguishable from a fresh verified read. Never infer identical bytes from length or file id alone. |
| Other mutable state | Scope id sequencing, clock durability hints, lock budgets, release warnings, identity pins and partial results. Share the existing monotonic id source where the same process issues ids in the same millisecond. Only immutable store-independent data may be shared at module scope. |

A creator closes its handle on success, throw or refusal downstream. Failure during creation releases partial resources. A borrowed handle remains open. Close finishes promised flushes, releases descriptors, locks and timers, drops private state, and is safe twice. No engine exit listener. Check liveness before validation, fast paths, callbacks and I/O. Closing one handle leaves siblings usable. Shared resources end with their explicit owner.

State local to one copy must distinguish the resolved root, store identity and state base, plus device, partition and read constraints where relevant. Preserve the existing durable key grammar. A replaced root cannot inherit trusted prefixes or a previous handle's authority. A copy with a distinct state base cannot inherit a floor merely because its id matches. Composition owns any long-lived registry.

One implementation must own each decision on identity, clock reservation, shard publication, decoding and gap classification. Verify the call paths as well as the outputs. On an isolated copy, seed a publication fault and require both the legacy writer case and the door case to detect the same missing record. A parallel engine reached only by new tests fails this proof.

For the old signatures, capture any completed positions before closing a temporary handle. An exception from a caller checkpoint still escapes unchanged. Keep inspection paths free of format refreshes, even when they use the same reader as a writing handle.

Adapt the established entry points at their current paths where signatures differ. They can continue accepting old descriptors and options. Keep their result shapes, error identity, failure accounting, injected clocks and existing fault hooks. They may bind legacy inputs outside the declaration. No new ambient registry or active store below composition. Remaining implicit store inputs are confined to the inventory in Decision 4 and is never an input discovered by the engine.

Exercise real product paths. Route the creation in `src/cli/store.ts` and ordinary product batch writes and stream reads through the shared engine. Preserve the ordering of creation, view claim, ownership and switch recording. Do not turn read-only probes or legacy raw scans into writing opens. Callers that hold only a path must still be able to inspect damaged or uninitialised stores as before.

### Decision 4. Temporary exceptions

There are three different records. Only the first goes into `module.json`.

**Undeclared dependencies.** The ceiling below is by exact source target, relative to `src/`. Include only live direct imports and write the indicated condition as `until`. Empty means omit the field. M2 waives only the missing declaration. Require portable behaviour on the entire path. Reject any route back to the door or into host code.

| Eligible target | Use and end |
| --- | --- |
| `core/store/constants.ts` | Immutable format vocabulary only, until the format constants are separated from feature keys and owned by the engine. |
| `core/store/format-doc.ts` | The shipped format resource and refresh rule, until the resource and its path-sensitive loader are claimed together. Keep the loader beside `FORMAT.md`. |
| `core/store/safe-fs.ts` | Safe directory and regular file primitives only, until the kernel door or the engine owns those primitives. |

Remove each entry with the last import or before declaring its target, whichever comes first. If an eligible file reaches machine configuration, an old shim back into the engine or another nonportable dependency, separate that dependency first or omit the edge. Never forward an outside file from the door.

**Deferred ownership.** Keep a closed inventory in `docs/modules/core/store-remainder.md`. Use one exact repository path per outstanding file, its subject, catalogue owner and a testable end. For a mixed file list the symbols or responsibility left for each owner. Record the actual remaining location after the prerequisites. Remove a row when its last listed responsibility leaves. This inventory grants no permission to import anything.

Cover the old store unit including `read/`, the other units and flat-root groups feeding the row, excluding R2 shims and the format document. Use the catalogue's first-claim rule. Classify the resulting files by the table. Record portable support and compatibility code separately from domain exceptions. A location already claimed by its final owner needs no exception. A missing classification fails acceptance.

| Subject in the old feeds | Destination and condition for removal |
| --- | --- |
| `fold-preferences.ts`, `fold-signals.ts`, `fold-pinned.ts`, their typed reads, memory ids and the corresponding parts of entity caches, removal tracking and dual-write builders | `core/rules` takes preference and signal lifecycle and `core/delivery` takes pinned context when each consumes generic records and owns its own projections and history tests. |
| `fold-settings.ts`, `fold-setting-lists.ts` and feature keys of `constants.ts` | `core/brain/policy` takes shared setting decisions when keys and validators belong to their subjects. Schema lists go to `core/claims`, board settings to `core/board`, pulse names and order to `core/pulse`. |
| Page entry, path, raw text, standing, moves, page locks, caches and reach checks, including the page record family for entries and removals | `core/brain/notes` takes the page projection and `core/brain/policy` the access verdict when they use generic records and the same move, privacy and refusal tests pass there. |
| `caller-reach.ts`, operation scope and privacy, private content, references, write gates, `store-privacy.ts`, placement in `dual-write.ts` and `store-write.ts` | `core/brain/policy` takes access and placement when the caller supplies a completed verdict. `core/repairs` owns reservation and undo policy once writes carry the corresponding admission. |
| `read/log-events.ts`, `read/ledger-rows.ts`, specialised row builders in `dual-write-records.ts`, receipts and event projections | `core/audit` takes their semantics once it consumes the generic stream and retains attribution and idempotency. Generic ledger naming remains storage. |
| `read/read-view.ts`, `read/events-mark.ts`, `read/viewed-read.ts` and replay use of `read/shards-from.ts` | `core/dream` takes time-window semantics when it supplies explicit byte boundaries. Generic offsets and prefix verification remain storage. |
| `state-digest.ts`, `state-digest-compare.ts`, `state-digest-check.ts`, `partition-view.ts`, `device-roster.ts`, `partition-leave.ts`, `store-status.ts` and `store-location.ts` | Each contributing domain owns its digest contribution. `core/board` and `core/view` take output cleanup, `core/brain/doctor` takes reports when the registered checks consume storage observations. Keep generic cuts and device facts in storage. |
| `legacy-tree.ts`, `store-only.ts`, `fresh-switch.ts`, `migration-availability.ts`, conversion and state moves | `core/store-migration` takes conversion once it depends only downwards. Keep the recorded switch facts and portable liveness rule for storage, process inspection for `core/machine`. |
| `core/vault-adapter`, `core/state` layout, `core/reliability` | Retire per file when storage owns portable binding, locking and layout, `core/brain/notes` owns template content, `core/audit` owns audit rows and `core/brain/doctor` owns probe reports. Configuration, process probes and command execution belong to `core/machine`. |
| Flat files in the row's `core/brain/` groups | `core/audit` takes log and idempotency semantics after stream adoption. `core/brain/policy` takes visibility, namespace and payload access once decisions are explicit. `core/store-migration` takes legacy seeding, composition takes init orchestration, storage retains shard, payload and lock primitives once independent of these subjects. |
| `core/derived-store-guard.ts`, `core/migration-gate.ts`, `core/reconciliation-report.ts` | Retire when storage owns safe layout and generic accounting, and `core/store-migration` supplies the migration verdict without a reverse import. |
| Old open, append, reader, path, clock, identity, locking, verification, quarantine and low-level support files | Storage compatibility only until their outside users consume the door and any host inputs are resolved above it. Identify remaining ambient defaults and caches per file. Do not duplicate the engine to keep an old signature. |

For `read/store-entities.ts`, `read/read-context.ts`, `read/protection-store.ts` and `read/memory-ids.ts`, distinguish projections from protection decisions. Keep fail-closed policy with `core/brain/policy` until it consumes an explicit unavailable result. In particular a missing shared partition on a switched machine cannot become a successful empty read. Retain a failing case for that distinction.

The state conversion files `core/state/migrate.ts` and `core/state/state-moves.ts` stay outside the declaration pending their own mechanical move to `core/store-migration`. Keep `machine-state.ts` and `surfaces.ts` distinct from conversion. Do not absorb the whole of any feeder.

**Historical edges.** B1 records eligible imports to shims under R4. This is independent of both lists above. No exception for the remaining dispatch edges belongs in storage.

### Decision 5. Mechanical cut and compatibility

R1 is a Review rule. State this one exception in the change description with its end condition. To keep one pull request, the mechanically verified first step below may accompany the additive door and context conversion. The exception ends when this change lands. It permits no behaviour edit to a relocated body, no importer migration, no skipped regeneration and no waiver of a Static rule. Keep the mechanical result independently comparable with the input before extracting any context-dependent code. The first step leaves every existing declaration valid. The engine declaration and catalogue transition take effect together.

For each still outstanding whole file use this plan, with paths relative to the repository root. A predecessor may already have carried out the bridge move. In that case verify the host destination and preserve the existing shim and removal condition. Never move a shim.

```json
{
  "until": "all source, test and open pull request imports of this old path are gone",
  "moves": [
    { "from": "src/core/reliability/command-bridge.ts", "to": "src/core/machine/command-bridge.ts" },
    { "from": "src/core/store/compare.ts", "to": "src/core/store-engine/compare.ts" },
    { "from": "src/core/store/hlc.ts", "to": "src/core/store-engine/hlc.ts" },
    { "from": "src/core/store/torn-line.ts", "to": "src/core/store-engine/torn-line.ts" }
  ]
}
```

1. Keep the plan in a temporary directory. Run `bun scripts/relocate.ts check --plan <plan> --json` then `bun scripts/relocate.ts move --plan <plan> --json`. Supply `--other <plan>` for concurrent moves. Resolve overlapping endpoints or references on the combined base and preview again. A refusal, occupied destination with different contents or unknown previous move is not permission for a manual move.
2. Compare destinations with the originals allowing only relocation-tool adjustments. Verify exact R2 bytes and final targets, including any older forwarding sites. Compare old importer pairs before and after the mechanical step. Inspect notes and search for unresolved references, including escaped test patterns. The computed mocks in `tests/core/pulse/board-write-store.test.ts` target pulse outcomes and its snapshot on the authoring tree.
3. Keep R5 path references current in the first step. The envelope pin includes an escaped path in its failure assertion. Check that its synthetic wrong digest still identifies the actual parser. Verify CRLF and a leading byte order mark leave the declaration digest unchanged. Keep every pinned verdict and prefix-layout dependency protected at its defining source. A path-only change leaves declaration digests intact. For changed whole-file pins require evidence that only plumbing changed and the same valid and invalid corpus receives identical verdicts. Never bump a verification or format version to pass.
4. Leave outside imports of the old paths alone. New engine code uses its local bodies. An extraction may eliminate a use when its responsibility disappears. No surviving use is redirected as part of this change. Verify `check` on the applied plan shows no pending move. A new old-path caller, an altered destination byte or a chained shim fails comparison.
5. `rewrite` and `remove` belong to later separate changes in that order. Outside users must first have valid door equivalents. Inspect all fallback inner edges, including tests and dynamic imports. Remove only with the marker condition true. The tool alone cannot inspect open pull requests.
6. All other changes are in-place refactoring of responsibilities and signatures. Existing compatibility functions are ordinary code, never marked as shims. No unlisted wholesale moves, path-sensitive resource moves, test moves, entry moves or changes to the storage format page.

### Decision 6. Tier 2 proof

Use `docs/modules/core/store-engine.md` for T2. Keep it within 80 lines with owned state and the six numbered promises below. Link each to a test through the door. Keep dependency and exception lists elsewhere.

| Promise | Paired evidence on synthetic stores |
| --- | --- |
| 1. Only initialisation creates identities | Inspect a missing store without writes, then initialise shared and complete private with the same id. Check valid open refreshes an older format page only and invalid device input refreshes nothing. Reject a repeat, mixed ids, corrupt identity and data awaiting identity. Check no replacement id. |
| 2. Held partitions and target identity constrain access | Remove a formerly held identity. Contrast a machine which recorded it with one which never held it at the very same root. Exercise a valid redirect, an unreadable marker, a second hop, a target swap during lock wait and a linked reserved folder. Compare both roots. |
| 3. An append belongs to its device and partition | Check UTC month rollover, named ledgers, spill and read-back at the line limit and just over, and refusal of an invalid ledger, unsafe path, absent partition, disallowed kind or failed isolation guard. A batch refused for membership cannot leak its first input. Reject a forged handle, a mutated partition set used as authority and an absolute or parent-relative shard selector. |
| 4. Acknowledged sends survive restart and order after admissible reads | Freeze and reverse time, receive at the drift boundary and just beyond it in separate stores, then reopen. Verify the saved stamp, strict increase and the exact device shard. Exercise competing same-device writers and a second device. |
| 5. Reads distinguish verified data from gaps and converge in preparation | Compare missing then delivered blobs, torn then complete tails, bad middle checksums, newer versions, wrong devices, replaced and lost shards, and matched versus stale quarantine marks. Check offsets, diagnostics, gap names and counts. Permute deliveries with duplicates, equal bodies under distinct ids and conflicting content under one id. |
| 6. Handles isolate state and release resources | Use the isolation matrix below and repeat operations after failure. An early failure must leave the next open and lock acquisition possible. |

**Isolation matrix.** In one process use two temporary vaults, independent roots, explicit state bases, the same device and identical relative shard names. Configure a third decoy with conflicting defaults. Interleave append, read, refusal, retry, close and reopen. Change defaults between operations. Verify exact records, marker and clock locations, shard and blob bytes and the untouched decoy. Repeat with a copied id, different devices on one root and sibling handles on the same device. Read a fast peer through one handle, reply through another and check the unrelated clock stays low. Close one twice, use every handle operation on it and check the sibling can still append. Close all remaining handles even on a thrown assertion.

**Failure boundaries.** Use real temporary files and established hooks or isolated copies to stop a multi-shard batch after the first shard. Interleave inputs to the same shard around another. Check the exact sparse result by input position and exact stored lines after reopen. A retry of only the unwritten inputs completes the set. Separately reproduce `appender-release.test.ts`. A durable append whose lock cleanup fails still returns the written result and reports the release failure. A torn suffix is never accepted as a record. Preserve blob-before-reference and clock-before-acknowledgement order. Make an expired lock and a misjudged live holder distinct cases. Do not assert cross-shard atomicity.

**Model.** Establish `verification/store-append/` under all rules of `docs/verification.md` before protocol extraction. Give the existing runner its own store check list. The source packet cites this delta, the public types and `src/core/store/FORMAT.md` sections Layout, Record envelope, Blobs, Clock rules, Order and folds, and Reading. Keep production bodies and tests out of the invariant sources.

- Model the transition from admission to durable clock reservation, publication of a blob when needed, shard append, acknowledgement and a later read or restart. Include delivery of observations, retries and rejection. Identity formation, sync transport and feature interpretation are environment. State precisely where atomicity is assumed. In particular delivery can be partial.
- State an exact finite bound in `decisions.md` and match it in `checks.json`. It must reach two devices, competing writers for one device, both partition outcomes, repeated equal payloads with distinct occurrences, a delayed observation and a crash followed by another send. Separate bounded projections are valid when their shared observations agree. Give the bound for each. Witnesses must reach the situation each assertion constrains within that bound.
- Retain durable and volatile facts separately. Record action and choices, including time, holder, partition, occurrence, durable stamp, line and blob state, acknowledged results, delivered observations and visible outcomes. Allow duplicate, late and reordered deliveries, a wrongly suspected holder and a crash between every pair of non-atomic writes. No transition may assume the invariant.
- For each row below supply a sourced sentence in `invariants.md`, status, hand-derived pair differing in one fact, model, single-rule control in `controls.qnt`, same-bound witness, mapping, reach counter and seeded patch. Use the actual cases, with equivalent discriminating mutations permitted.

| Property | Pair and witness | Control and corresponding code fault |
| --- | --- | --- |
| A rejected unheld batch publishes no line or blob | Change only membership of the final destination. Reach rejection after a valid spill candidate. | Delay the partition check until after the first publication. Catch the stray first record or blob. |
| A device never reissues an acknowledged stamp after restart | Compare a send after restart with the same send without restart, with wall time fixed. Both exceed the earlier stamp. Reach a restart after acknowledgement. | Forget the durable reservation on recovery. Catch the repeated stamp. |
| A reply orders after the accepted remote observation | Compare the same remote time just inside and outside the drift allowance by changing only wall time. Reach a local clock behind an admitted peer. | Drop the received floor. Catch the reply ordered before the peer. |
| A reference with unavailable content never yields a complete body | Deliver the same verified line with and without its blob. Reach a line before delivery of its content. | Treat a pending reference as a complete body. Catch the extra visible record. |

Use Quint `init` and a single named-action choice in `step`. Keep model-derived traces under `traces/` and map actions and deterministic observations in `mapping.md`. Replay against the real door after every step including the initial state. Observe durable facts independently on disk. Use reproducible inputs for ids and time. No sorting, filling gaps, dropping fields or correcting model results in the adapter. Drive intermediate crash states with isolated fault cases where public calls span several actions. Never infer conformance from the final state alone. Keep a separate observation for every distinct request, even when two bodies compare equal.

Use `tests/verification/store-append/` for conformance and fast-check properties. Assert nonzero thresholds for the situations above with reproducible seeds, and show a generator missing each situation fails its threshold. Keep each patch under `faults/`, apply only in a disposable source copy and require the named discrepancy from the same check that passes on clean code. A patch that does not apply, an unrelated exception or a failure to load proves nothing. A synthetic trace with one wrong intermediate field must fail at that step even when the final state agrees.

The Linux verification job already discovers lists. It checks invariants and classifies results. It does not derive or replay the committed traces. Require a suite test which derives them from the pinned local Quint model without a checker download, compares them, then runs the replay. Change an action exercised by a trace in a temporary model copy. The old trace must then fail even if its recorded observations still agree with the code.

Require invariant PASS and control and witness FAIL for their exact definitions. Keep counterexamples for failures and report bounds, assumptions and versions. INCONCLUSIVE fails. Do not retry for a better word. Record counterexamples and classify them under verification rule 8. Run all fault checks in the normal suite. No dependency on a live service. Do not weaken existing gates, bounds, timeouts or examples.

### Decision 7. Acceptance beyond the protocol

Use `tests/helpers/temp-dir.ts`, isolated configuration, home, state, data, cache and working directories. Use only synthetic records and disposable copies of the committed synthetic fixtures. Restore streams, time, environment, mocks and working directory on every outcome. Use `makeTreeWritable` and the scratch removal helpers after children and handles have closed. No fault or probe edits a tracked file or depends on real settings.

Use native absolute paths for I/O and file URLs for absolute imports. Convert scanned repository paths to forward slashes before exact, case-sensitive comparison and code-unit sorting. Reject backslashes in plans and persisted repository keys. Do not case-fold sync keys. For physical root equality and containment retain the product's platform-specific resolved-path and link rules. Include mixed separators from a Windows scan, wrong-case repository spelling, drive-letter case variants of one Windows root, sibling prefix paths, reserved device names, spaces, CRLF reports and distinct case-sensitive roots where supported. A wrong-case source fails, a valid scanned path matches and equivalent physical spellings cannot bypass a guard. No line-ending normalisation of durable bytes.

| Check | What must distinguish a bad result |
| --- | --- |
| Door | Compare named run-time exports and the type-only surface and call signatures to independent expectations. Check required inputs and closed-handle behaviour. Missing type, extra value, optional location and plain old descriptor each fail. |
| Reachability | Walk the boundary graph including type, dynamic and forwarding edges. Check the engine closure, incoming pairs and Decision 4 inventory. Exercise with synthetic trees containing an inner import, a host path behind a shim, unknown or stale rows, a missing owner, blank condition and an unused M2 entry. A removed responsibility still listed fails even if the file survives. |
| Product integration | Use `runCli` in process for a store creation and a real write. Set each temporary store root explicitly and clear any inherited override when testing configuration selection. Read its unique content through the door. Write a valid distinct record back and assert its exact content through a product read. Use `mcpHarness` on separate temporary configurations to read distinct known data, including a negative lookup of the other store's marker. A successful status alone proves no routing. Compare an unavailable switched store with a genuinely empty one. Preserve the protection refusal on the former. Do not overlap a CLI run with a tool call. |
| Compatibility | Run existing CLI, MCP and plugin snapshots, including their synthetic difference cases. Run start-up smoke with its independent inventory and failing fixture trees. A missing required import, throw, premature exit, extra output or failed registry remains a failure. No additions to the exclusion list. |
| Stored bytes | Run the golden scenario twice through its existing tests, including every stream, blob and rendered view. Preserve its id and digest replacement rules. A changed byte or missing file fails. Include the existing synthetic comparison failures. |
| Released upgrades | Use the complete `RELEASED_VERSIONS` inventory in `tests/contract/released-stores.ts`, including 2.0.1, 2.2.0, 2.6.1 and 2.6.4. For each copied vault require both real command passes, repairs enabled and successful, clean doctor, original rule, signal and topic, original shard prefixes and other bytes except the allowed format refresh, then byte-identical second pass. A missing fixture, disabled repair, failed exit with valid output or rewritten prefix must still fail. No fixture rebuilding or release downloads. |

### Decision 8. Implementation deliverables and shared files

This is the complete implementation allowlist. A grouped list of basenames denotes individual files. Paths of existing files are relative to the repository root on the input tree. If a prerequisite already owns a named responsibility at a different path, identify its exact successor from the declaration, shim or separation change before editing. Keep one owner. Record the resolved path list with the evidence. A move preview naming a new shared path requires reconciling the list before applying it.

| Paths | Permitted edits and reconciliation on a parallel change |
| --- | --- |
| `src/core/store-engine/` | New declaration, door, moved leaves and private TypeScript implementation only. Reconcile any concurrent claim against the one public surface, then recheck all consumers and declaration edges. |
| Decision 5 plan endpoints | Only the stated move, final targets and shims. Rerun the preview on the new base using the latest bodies. Never hand-merge a generated shim. |
| `src/core/store/` with the basenames below | Only split protocol from legacy defaults, retain contract adapters and provide explicit inputs. Preserve concurrent checks, error types, fault hooks and protocol fixes. Repeat the affected comparison and compatibility cases. |
| `src/cli/store.ts`, `src/core/view/writer.ts` | Context binding and lifetime only. Preserve concurrent command handling, view claims and output. Recheck both interfaces. |
| `docs/module-catalogue.json`, `docs/module-catalogue.md` | Reapply the row transition to the latest order, preserving parallel rows and groups. Recompute affected lists and run both catalogue checks. |
| `docs/modules/core/store-engine.md`, `docs/modules/core/store-remainder.md` | New contract and inventory. Reconcile by promise and actual remaining owner. |
| `docs/architecture.md`, `docs/catalog/consolidation.json`, `docs/catalog/store.json`, `docs/catalog/INDEX.md` | R5 references and coverage of the engine directory. Keep parallel prose and feature entries, rebuild the index from merged area files. |
| `tests/core/store/envelope-rules-pin.test.ts`, `tests/mcp/shared/context-census.test.ts`, `tests/core/architecture/write-site-census.test.ts`, the unique `tests/mcp/*-partition-reach-census.tsv` | Path pins and affected site rows only. Reconcile by defining source, function and operation on the merged tree. Preserve independent additions and classifications. Recount actual sites including header counts. No scan exclusion or blanket increase. |
| `tests/core/store/relocation-redirect.test.ts`, `tests/core/store/appender-release.test.ts` | Only retarget existing fault observations if the split moves their seam. Preserve both the proof that the fault fired and the original result assertions. |
| `tests/contract/store-door/`, `tests/verification/store-append/`, `verification/store-append/` | New tests, local helpers and Decision 6 materials. Combine distinct cases, reject duplicate check ids and re-derive traces from the merged model. |
| `boundaries/recorded.txt`, `boundaries/cycle-cuts.jsonl` and the per-unit files identified below | Preserve both sides' distinct lines, remove conflict markers, refresh from the combined graph against its base and run the gate. Never accept a new caller just because the recording is new. |
| `package-files.txt`, `openclaw/index.js` | Regenerate from combined sources. Use `bun run scripts/pack-manifest.ts --write` and the CI-pinned `bunx bun@1.4.4 run build:openclaw` for the affected bundle. No hand merges. |

The eligible existing store files under `src/core/store/` are the following, each with extension `.ts`. Include only files needed for the listed responsibilities.

- `appender`, `blobs`, `clock-floor`, `clock-store`, `constants`, `envelope`, `fold`, `format-doc`, `held-ledger`, `local-lock`, `own-appends`, `process-lock`, `reader`, `read/stream-read`.
- `relocation-marker`, `relocation-target`, `safe-fs`, `seen-shards`, `shard-list`, `shard-quarantine`, `store-identity`, `store-init`, `store-open`, `store-paths`, `test-isolation`, `ulid`, `verified-prefixes`, `dual-write`, `store-write`.

For the census path, `git ls-files 'tests/mcp/*-partition-reach-census.tsv'` names the single tracked table. Keep its scanner unchanged. A synthetic missing row and changed call count must still be rejected. Compare the context census against the actual new host path, never against the forwarding file.

The baseline filenames are a function of the actual callers. Name them before the move with this command. Include `boundaries/baseline/core/reliability.jsonl` for the bridge's former process uses and `boundaries/baseline/core/store.jsonl` for removed breaches. A disappearing last entry deletes its file.

```sh
bun -e '
import { buildGraph } from "./scripts/boundaries/graph.ts"
import { entryUnit, baselinePathOfUnit } from "./scripts/boundaries/entries.ts"
const g = buildGraph(process.cwd())
const plan = await Bun.file(process.argv.at(-1)).json()
const paths = new Set(plan.moves.map(m => m.from))
const files = [...g.edges, ...g.importerEdges].filter(e => paths.has(e.to))
  .map(e => baselinePathOfUnit(entryUnit({form:"edge",file:e.from,target:e.to,external:false})))
console.log([...new Set(files)].sort().join("\n"))' <plan>
```

On 2026-12-13 the full plan gives 18 files under `boundaries/baseline/core/` with extension `.jsonl`. The stems are `bench`, `board`, `brain`, `brain/doctor`, `brain/dream-owner`, `brain/dream-queue`, `brain/dream-trigger`, `brain/hygiene`, `brain/maintenance`, `pulse`, `reliability`, `repairs`, `search`, `store`, `store-migration`, `topics`, `view` and the single `*-context` stem printed by the command. The measured list changes with importers. Only the actual affected files qualify.
