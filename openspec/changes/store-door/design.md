# Design

## Context

Start from the merged tree with `kernel-doors` and these three changes applied in order.

1. `decouple-store-and-diagnostics` separates composition, transport construction, state layout and diagnostic facts in place.
2. `relocate-serving-and-migration` relocates serving, the state migration command and host ACL enforcement, rewrites importers and leaves dormant shims. Automatic settlement stays in storage.
3. `decouple-storage-and-diagnostics` cuts storage imports of features, separates process observations, supplies topic contributions and registers the three diagnostic passes. Preserve its corrected ownership, direct write enforcement, serving door and lazy load points.

Check the active subset of literal dynamic edges from `src/cli/dispatch.ts` to `src/mcp/dream-executor.ts`, `src/mcp/tools.ts` and `src/mcp/server.ts` against the integrated input. Preserve their individual expiry conditions and never restore a retired edge. Earlier paths below identify responsibilities only.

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
- Update the store hypothesis, declaration status, tier table and exceptions account. Keep the hypothesis for unfinished feeds and distinguish their planned owners from the declared engine. Leave the host unit assignment alone.
- Reconcile measured dependencies of undeclared rows against the resulting tree, including `intended`. For declared rows use the declarations. Use the archived measurement aid's `fill` as a comparison for undeclared rows only. A mismatched tier, missing feed or stale dependency must fail `check`, and a different documented row must fail `doc`. Demonstrate those cases on temporary copies of the catalogue inputs. Preserve unrelated decisions and the historical tables.
- Declare `src/core/store-engine/module.json` with `layer` equal to `storage`, `tier` equal to 2 and `allow` exactly the kernel doors used by any edge. Use M1 ordering. Forbid reaching `node:child_process` under M3. No computed load, process discovery, alternate loader, kernel inner import or new import of a shim.
- The new unit has no inherited breaches. In synthetic trees require D3 to reject a foreign re-export, D4 to reject a self-import, M3 to follow a forbidden import through a shim, and C2 to reject an environment read. Use existing gate cases where they already distinguish the violation. No declaration at `src/core/store`, no second door there, no nested declaration, no new package. All outside imports of the engine, including test and compatibility imports, land at its door.
- Examine both graph edge lists and all declarations. A kernel exception into a feeder cannot be converted into a kernel dependency on storage. No kernel path may lead through a feeder or a shim into storage. Resolve such an inversion at the lower contract before accepting the declaration.

**Kernel scope.** Use `core/fs` for identity and stamps and `core/integrity` for canonical encoding and digests. The merged `src/core/paths/index.ts` exposes note and time operations, with neither device validation nor ULID checks. Keep `core/paths`, `core/egress`, `core/graph`, `core/text` and host `src/core/config.ts` outside the engine dependency set. The preceding requirements reader retains its own version comparison through text. Use native code-unit order for engine keys as in `compareRecords` and test parity with `compareCodeUnits`. Do not import `store/compare.ts`.

Define `DEVICE_ID_RE`, `isValidDeviceId`, `isUsableLocalDeviceId`, `isWindowsReservedDeviceId`, `ULID_RE` and `isUlid` inside the engine. Pin the actual envelope dependencies there and test parity with the existing host predicates, including sync-conflict prefixes and reserved names. Configuration remains untouched. Take file identity and stamp helpers through the kernel door. Its exports exclude `fs-lock.ts` and `fs-atomic.ts`, so bind the existing lock attempt explicitly and implement portable file publication inside the engine without new undeclared imports.

### Decision 2. The public contract

The following is the complete named surface. The door holds D2 and D3 re-exports only. Whole type statements carry the type list. Inside the unit use direct relative imports with the extension. The interface below specifies observable types and call shapes, leaving representation and file layout open.

| Values | Contract |
| --- | --- |
| `initStore(location: StoreLocation, options: InitStoreOptions)` | Explicit creation or completion returning `InitStoreResult`. Use the existing partition selection and initial id rules with the explicit source in Decision 3. |
| `inspectStore(location: StoreLocation)` | `StoreInspection` or `null`, with no creation, refresh, binding or ledger write. |
| `createStoreResources()` | Create fresh opaque `StoreResources` with an independent lifetime. |
| `openStore(context: StoreContext)` | Live writable `StoreHandle` for an existing store. |
| `openStoreReadOnly(context: ReadOnlyStoreContext)` | Live `ReadOnlyStoreHandle` for an existing store without a device or write admission. |
| `appendRecord(handle, input)`, `appendRecords(handle, inputs)` | Require a writable handle. Return one `AppendResult` or an array in input order. Only a live writable handle accepts an empty batch. |
| `appendedBeforeFailure(error: unknown)` | `ReadonlyArray<AppendResult \| undefined> \| null` by original input position, valid after close. |
| `listShards(handle, partition, ref)` | `ShardEntry[]` in code-unit order of partition-relative `rel`, with `device` and absolute `path`. Preserve ledger grammar, peer directories, compaction suffixes, conflict exclusions and link reporting in `shard-list.ts`. |
| `readShard(handle, partition, rel, options?)` | `ShardRead` for a validated partition-relative shard, with optional offset and upper byte limit. Use the listed `rel`, never the absolute path. |
| `readStreamRecords(handle, partition, ref, options?)` | `StreamRead` in shard order, with optional device, month, record predicate, checkpoint and upper bounds. |
| `shardRelPath(ref, device, month)` | Validated sync key including ledger name only for the ledger stream. |
| `HLC_MAX_DRIFT_MS`, `HLC_ZERO`, `parseHlc`, `formatHlc`, `compareHlc`, `maxHlc`, `sendHlc`, `receiveHlc`, `receiveRaises` | Existing pure clock constants and operations. |
| `compareRecords`, `prepareRecords`, `isTornObjectPrefix`, `isUlid`, `verifyEnvelope`, `latestRetirements` | Shared pure ordering, preparation, tail, identity, verification and retirement rules. |
| `StoreInitRefusal`, `StoreOpenError`, `NoStoreError`, `StoreIdentityError`, `HeldPartitionLostError`, `LinkedVaultStoreFolderError`, `RelocatedStoreUnavailableError`, `PartitionUnavailableError`, `RecordTooLargeError`, `LockBusyError`, `EnvelopeError`, `StoreUnsafePathError` | Preserve the existing constructors, hierarchy, discriminants and caller-visible information. |
| `StoreClosedError` | Identifies use after close. |

Types exported separately, grouped by purpose below.

| Purpose | Names |
| --- | --- |
| Lifetime | `StoreLocation`, `StoreContext`, `ReadOnlyStoreContext`, `StoreResources`, `StoreHandle`, `ReadOnlyStoreHandle`, `StoreInspection`, `InitStoreOptions`, `InitStoreResult`, `StoreInitRefusalReason`, `RelocationRefused` |
| Services | `StoreReadServices`, `StoreLockServices`, `LockAllowance`, `HolderIdentity`, `PrefixTrustMode`, `WriteAdmission` |
| Layout and order | `StorePartition`, `StoreStream`, `StreamRef`, `Hlc`, `RecordBody`, `StoreRecord`, `EnvelopeCheck`, `PreparedRecords`, `IdConflict` |
| Operations | `AppendInput`, `AppendResult`, `ShardEntry`, `ReadShardOptions`, `ShardRead`, `ReadRecord`, `BodyState`, `ShardDiagnostic`, `ShardDiagnosticKind`, `Compaction`, `StreamReadOptions`, `StreamRead` |

All functions are synchronous. Retain data fields and pure signatures from the corresponding files in `src/core/store/`, including `relocation-target.ts`, `reader.ts`, `fold.ts` and `read/stream-read.ts`. Bind `partition: StorePartition`, `ref: StreamRef`, `rel: string`, `input: AppendInput` and `inputs: readonly AppendInput[]`. Omit `partitionRoot` from `ReadShardOptions` and `tails` from `StreamReadOptions`. Preserve diagnostics, compactions, offsets, pending tails, blob state and counts, unreadable paths and pending kinds. Preparation orders and deduplicates separately. No root override, per-append defaults, raw lock, blob creation, test hook, feature fold or command execution on the door.

Only the two handles and `StoreResources` carry private nominal brands. `StoreLocation` and `InitStoreOptions` are structural inputs. Authenticate the live instance and mode at runtime. A copied descriptor, forged brand or mutated partition collection confers no authority.

```ts
interface StoreLocation {
  readonly root: string
  readonly storesStateDir: string
}
interface InitStoreOptions {
  readonly partitions?: readonly StorePartition[]
  readonly storeId?: string
  readonly newStoreId: () => string
}
declare const resourceBrand: unique symbol
declare const handleBrand: unique symbol
interface StoreResources {
  readonly [resourceBrand]: true
  close(): void
}
interface ReadOnlyStoreHandle extends StoreInspection {
  readonly [handleBrand]: true
  readonly mode: "read-only"
  readonly deviceStateDir: string
  close(): void
}
interface StoreHandle extends StoreInspection {
  readonly [handleBrand]: true
  readonly mode: "read-write"
  readonly device: string
  readonly deviceStateDir: string
  close(): void
}
```

Both handles expose read-only `root`, `storeId` and `partitions: ReadonlySet<StorePartition>` through `StoreInspection`. Both opens check identity, held history, reserved links and one-hop relocation. Only the writable open validates a device, refreshes `FORMAT.md` and calls `recordHeldPartitions`. Read-only open, reads and close work with an unset or empty configured device. Both appends reject a live read-only handle with `TypeError` before even the empty fast path, callbacks or I/O.

Accept either handle for `listShards`, `readShard` and `readStreamRecords`. Check liveness first, then membership against the private held set before selector validation, callbacks or I/O. Each throws `PartitionUnavailableError` for a partition outside `handle.partitions`. An absent stream on a held partition can yield an empty listing. A missing protection partition cannot.

### Decision 3. Explicit inputs and state

Check both `StoreLocation` fields lexically before callbacks, I/O, resolution or any working-directory lookup in init, inspection and both opens. Require normalised absolute native paths without a raw `..` component. On Windows accept a fully qualified drive root or UNC server and share. Reject drive-relative `C:foo`, current-drive `\foo` and incomplete UNC paths even when an absolute-path predicate accepts them. Check components before normalisation with both Windows separators. Composition supplies the selected root and machine stores directory before the store id. No vault is required.

Reject an empty requested partition set first. On the new door validate the supplied id or, if absent, call `newStoreId()` once and validate its candidate as a ULID before any disk access. A held id or the first exclusive-create winner always prevails. The candidate cannot replace it. This deliberately allows an unused candidate on completion because `store-init.ts` discovers completion only by reading `heldPartitions(root)`. Preserve lazy id generation at the old interface by sharing the creation and completion algorithm below candidate selection. Test completion with a supplied id and a throwing source.

The service and context shapes are fixed here. All durations are milliseconds.

```ts
type PrefixTrustMode = "off" | "once" | "persistent"
interface StoreReadServices {
  readonly resources: StoreResources
  readonly now: () => number
  readonly prefixTrust: PrefixTrustMode
  readonly recordSeen?: boolean
  readonly onGcHint?: () => void
}
interface ReadOnlyStoreContext extends StoreLocation, StoreReadServices {
  readonly device?: never
  readonly recordSeen?: false
}
interface LockAllowance {
  readonly remainingMs: () => number | null
  readonly spend: (elapsedMs: number) => void
  readonly note: (budgetMs: number, allowedMs: number) => string | null
}
interface HolderIdentity {
  readonly pid: number
  readonly command: string
}
interface StoreLockServices {
  readonly lockWaitBudgetMs: () => number
  readonly lockAllowance: LockAllowance
  readonly holderIdentity: HolderIdentity
  readonly isProcessAlive: (pid: number) => boolean
  readonly processStartIdentity: (pid: number, timeoutMs: number) => string | null
  readonly monotonicMs: () => number
  readonly tryDirectoryLock: (target: string, staleMs: number, deadlineMs?: number) => () => void
  readonly onLockReleaseFailure: (target: string, error: unknown) => void
}
interface WriteAdmission {
  readonly assertWriteAllowed: (
    target: StoreInspection & Pick<StoreHandle, "device" | "deviceStateDir">,
    inputs: readonly AppendInput[]
  ) => true
}
interface StoreContext extends StoreLocation, StoreReadServices, StoreLockServices, WriteAdmission {
  readonly device: string
  readonly nextRecordId: (physicalMs: number) => string
}
```

| Subject | Ownership and observable boundary |
| --- | --- |
| Location | Derive the device state directory from the actual store id. Use the supplied base for both held-history reads and writes, quarantine, seen shards and verification. Keep the durable key grammar. A replaced root inherits neither trusted bytes nor write authority. Reject an unusable local device before refresh. Peer ids retain the platform-independent grammar. |
| Placement and binding | Resolve reach, privacy, protection, migration and placement before raw append. Supply the existing attribution, scope, topic, vault association, kind, partition and body. Never fall back to another partition. `assertStoreIdentityForWrite` and the pins in `store-identity.ts` stay at `store-write.ts`, their existing call site. Neither open nor raw append acquires a binding. |
| Admission | Bind `assertWriteAllowed` to the existing storage checks for test isolation, settling freeze lookup and recorded requirements, including direct callers without entry assembly. Require the full batch on every nonempty append before reservation or publication. The adapter returns literal `true` only after all checks succeed. Propagate the original refusal. Reject any other result, including a missing decision or promise. Test the binding on the lowest production append path, including a requirements change between batches. No optional check, cached verdict or permissive default. Keep the preceding storage-owned reader, exemptions, historical file semantics and `StoreRequirementError`. Never import repairs or replace settlement with a peek. Check all effective destinations before the first write and recheck identity under the shard lock. |
| Locking | Bind the existing directory attempt to the engine-selected target, stale interval and optional monotonic deadline. Preserve order, retries, background budget, cap, shared allowance and reserve, charging waits and bounded publication. Use holder pid and command for metadata and the supplied pid for blob and clock temporaries. Init has no holder and uses a fresh exclusive temporary name without consulting the process. Keep process inspection, command discovery, warning output and allowance ownership outside. Bind the existing probes at `store/process-lock.ts` without adding a caller of `core/runtime` or reviving a migration import. Preserve cheap signal-only checks, exact bounded start queries only for live recorded holders and the established unknown and PID reuse rules. Keep sweeps and bounded warning deduplication in the owned resources. A release warning cannot replace success or the primary error. |
| Clock and append evidence | Composition creates and shares one resource object across related legacy and live handles, including sequential opens. It owns the in-memory receive floors, clock durability hints and own-append stamps. Key floors by resolved root, actual store id and state base. Combine both roots only for a validated redirect. Key durable reservations additionally by device and append evidence by exact shard and file identity. Share the monotonic id source across same-millisecond sends. Reads raise only the volatile floor, without locking or writing the clock. The next reservation applies the drift rule and persists the result. |
| Seen shards | Replace process-global `readOnlyDepth` with `recordSeen` scoped to the handle. Default to true for writable handles. Read-only handles force false and reject true. Suppression still reports earlier gaps but never queues, writes or drains pending ledger changes. Scope pending writes and backoff to the resource and ledger. Keep tails, quarantine and read constraints isolated by partition, shard and operation. |
| Prefixes | Resources own the verified-prefix cache and counters. Select trust on each context, never through module flags. Isolate trust modes even within one resource object. `off` verifies every read. `once` begins empty in a command scope such as status or doctor and discards that scope without disk trust. `persistent` lets opted-in hooks use the existing byte proofs and eager flushes. Flush eligible dirty prefixes on handle close. Read-only handles may consult explicitly trusted prefixes but never persist them or flush a sibling's changes. Eviction costs verification only. Never infer equal bytes from length or file id alone. |

Only immutable store-independent data may live at module scope. No engine exit listener, mutable default, global context, handle registry or configuration bag. A creator closes each handle in `finally`, including on downstream refusal. Failed opens unwind partial resources. Borrowers leave handles open. Close completes permitted flushes and releases private descriptors, timers, locks and state. Repeated close is harmless. All other operations check liveness before validation, fast paths, callbacks or I/O. Siblings keep shared facts after one closes. Composition closes resources after the final borrower, dropping volatile state. Closed resources cannot be reused.

Attach a snapshot of completed positions to the thrown error itself under a private non-enumerable symbol. Preserve the error instance and its cause. For a non-extensible or primitive throw after publication use an error with the original cause and the same symbol. `appendedBeforeFailure(error)` needs no live handle or module-level `WeakMap`. Its exact return type is `ReadonlyArray<AppendResult | undefined> | null`. It returns undefined at unwritten positions and null for no completions. A read checkpoint exception escapes unchanged.

### Decision 4. Temporary exceptions

Only direct undeclared dependencies belong in `module.json`. The inventory tracks work left outside the declaration.

**Undeclared dependencies.** The ceiling below is by exact source target, relative to `src/`. Include only live direct imports and write the indicated condition as `until`. Empty means omit the field. M2 waives only the missing declaration. Require portable behaviour on the entire path. Reject any route back to the door or into host code.

| Eligible target | Use and end |
| --- | --- |
| `core/store/constants.ts` | Immutable format vocabulary only, until the format constants are separated from feature keys and owned by the engine. |
| `core/store/format-doc.ts` | Shipped text and version parsing only, until the resource and loader are claimed together. Keep the loader beside `FORMAT.md`. Separate legacy publication so the loader has no ambient atomic writer or path back to storage. |

Remove each entry with the last import or before declaring its target, whichever comes first. If an eligible file reaches machine configuration, an old shim back into the engine or another nonportable dependency, separate that dependency first or omit the edge. Never forward an outside file from the door.

**Deferred ownership.** Require a single machine-readable Markdown table in `docs/modules/core/store-remainder.md` with this exact header and separator.

```md
| Path | Kind | Symbols | Owner | Removal predicate | Note |
| --- | --- | --- | --- | --- | --- |
```

One line per row, exactly six trimmed nonempty plain cells, no embedded pipes or markup. Use exact repository-relative source paths and catalogue module names. Sort by path, owner, kind and symbols in code-unit order. Kind is `portable`, `compatibility`, `host` or `domain`. Note explains the remaining subject, including ambient inputs and caches. It has no executable meaning.

Enumerate every TypeScript file left in the old feeds, including `store/read/`, other feeding units and flat-root groups, by first catalogue claim on the merged tree. Exclude the engine, files already claimed elsewhere, the format resource and validated dormant R2 forwarders. Report each forwarder separately and reject any new incoming edge. Require exact coverage. A whole file takes one row with `*` in Symbols. A mixed file takes disjoint rows with comma-separated, sorted, unique exported identifiers covering the complete TypeScript export set, types and re-exports included. No wildcard on a mixed file. Check individual names even when other exports survive.

Use exactly one predicate per row. `file-gone` expires on path disappearance. `symbols-gone` is required for mixed rows and expires when the last named export vanishes. Even one missing name makes its row stale. `unit-declared:<owner>` is for a whole file awaiting its undeclared owner and expires on a valid declaration at that exact unit. The suffix must equal Owner. Reject absent paths, duplicate claims, unrecognised predicates, expired rows and unmatched exports independently. The inventory grants no import right.

The following subjects guide classification only where still present after the prerequisites. Use `core/store-engine` for retained storage responsibilities. Future domain ownership never permits a present feature import.

| Subject in the old feeds | Responsibility and destination |
| --- | --- |
| `fold-preferences.ts`, `fold-signals.ts`, `fold-pinned.ts`, their typed reads, memory ids and the corresponding parts of entity caches, removal tracking and dual-write builders | `core/rules` takes preference and signal lifecycle and `core/delivery` takes pinned context when each consumes generic records and owns its own projections and history tests. |
| `fold-settings.ts`, `fold-setting-lists.ts` and feature keys of `constants.ts` | `core/brain/policy` takes shared setting decisions when keys and validators belong to their subjects. Schema lists go to `core/claims`, board settings to `core/board`, pulse names and order to `core/pulse`. |
| Page entry, path, raw text, standing, moves, page locks, caches and reach checks, including the page record family for entries and removals | `core/brain/notes` takes the page projection and `core/brain/policy` the access verdict when they use generic records and the same move, privacy and refusal tests pass there. |
| `caller-reach.ts`, operation scope and privacy, private content, references, write gates, `store-privacy.ts`, placement in `dual-write.ts` and `store-write.ts` | `core/brain/policy` takes access and placement when the caller supplies a completed verdict. `core/repairs` produces requirements and owns undo policy. Storage retains mandatory enforcement. |
| `read/log-events.ts`, `read/ledger-rows.ts`, specialised row builders in `dual-write-records.ts`, receipts and event projections | `core/audit` takes their semantics once it consumes the generic stream and retains attribution and idempotency. Generic ledger naming remains storage. |
| `read/read-view.ts`, `read/events-mark.ts`, `read/viewed-read.ts` and replay use of `read/shards-from.ts` | `core/dream` takes time-window semantics when it supplies explicit byte boundaries. Generic offsets and prefix verification remain storage. |
| `state-digest.ts`, `state-digest-compare.ts`, `state-digest-check.ts`, `partition-view.ts`, `device-roster.ts`, `partition-leave.ts`, `store-status.ts` and `store-location.ts` | Retain storage facts, generic cuts and publication. Keep topic membership and fingerprints with topics, cleanup with its supplied operations, checks with their registered passes and report assembly in `core/delivery`. |
| `legacy-tree.ts`, `store-only.ts`, `fresh-switch.ts`, `migration-availability.ts` | Storage retains switch facts and liveness decisions. Keep migration orchestration in `core/store-migration` and probes in `core/machine`. |
| `device-retirement.ts` and `gc-hint.ts` | Share `latestRetirements` through the door for seen-shard exemptions. Keep roster projections in the former adapter. Count rows per scan in the engine and invoke the supplied `onGcHint` at `GC_HINT_EVERY`. Keep the threshold at 32,768 rows. The latter adapter retains runtime detection outside the engine. Under Node absence of a collector is a no-op. Classify the remaining roster functions as portable storage and the runtime adapter as host support. |
| `core/vault-adapter`, `core/state` layout, `core/reliability` | Retire per file when storage owns portable binding, locking and layout, `core/brain/notes` owns template content, `core/audit` owns audit rows and `core/brain/doctor` owns probe reports. Configuration, process probes and command execution belong to `core/machine`. |
| Flat files in the row's `core/brain/` groups | `core/audit` takes log and idempotency semantics after stream adoption. `core/brain/policy` takes visibility, namespace and payload access once decisions are explicit. Storage retains generic shard, payload and lock primitives. Exclude `brain/init-store.ts` and `brain/payload-inventory.ts` under `core/upkeep`, `brain/shared-namespace.ts` under `core/rules` and `brain/store-record-visibility.ts` under `core/brain/notes`. |
| `core/derived-store-guard.ts`, `core/migration-gate.ts`, `core/reconciliation-report.ts` | Retire when storage owns safe layout and generic accounting, and `core/store-migration` supplies the migration verdict without a reverse import. |
| Old open, append, reader, path, clock, identity, locking, verification, quarantine and low-level support files | Storage compatibility only until their outside users consume the door and any host inputs are resolved above it. Identify remaining ambient defaults and caches per file. Do not duplicate the engine to keep an old signature. |

For `read/store-entities.ts`, `read/read-context.ts`, `read/protection-store.ts` and `read/memory-ids.ts`, distinguish projections from protection decisions. Keep fail-closed policy with `core/brain/policy` until it consumes an explicit unavailable result. In particular a missing shared partition on a switched machine cannot become a successful empty read. Retain a failing case for that distinction.

**Settlement evidence.** Within `core/state` the prerequisite move plan maps only `src/core/state/migrate.ts` to `src/core/store-migration/state-migrate.ts`. The distinct `src/core/store-migration/migrate.ts` already exists. Keep `layout.ts`, `surfaces.ts`, `machine-state.ts` and `state-moves.ts` under `src/core/state/` in the storage inventory. The sole production caller of `state-moves.ts` is `machine-state.ts`. Moving its adoption and seeding primitives into migration would restore an upward dependency. Preserve ordinary settlement, restoration, retry and owner protection through `core/runtime/owner-acl.ts` and read-only peeks without settlement. Neither the ACL edge nor the process probes of the remaining undeclared callers are engine exceptions. Preserve the previous caller limits and remove access upon injection. Keep dormant shims outside the declaration and its inventory.

### Decision 5. In-place extraction and compatibility

Reject the R1 exception. No whole-file relocation, relocation plan, R2 shim, importer rewrite or shim retirement belongs in this change. Leave `src/core/reliability/command-bridge.ts` and `src/core/store/compare.ts` untouched. Their possible moves to `core/machine` and `core/text` respectively belong to separate R1 changes. D1 and B1 prevent converting a shim allowance into permission to import a private engine file.

1. Extract protocol operations in place. Put canonical clock and torn-line logic in the engine. Keep `src/core/store/hlc.ts` and `torn-line.ts` as named compatibility exports from `../store-engine/index.ts`, without a relocation marker or wildcard. Retain old pure signatures. Share verification, ULID and retirement predicates by the same door.
2. Own symlink-safe directory and regular-file primitives and the three error classes inside the engine. In `src/core/store/local-lock.ts`, `envelope.ts` and `safe-fs.ts` import and re-export respectively `LockBusyError`, `EnvelopeError` and `StoreUnsafePathError` from `../store-engine/index.ts`. Keep remaining legacy raw utilities outside the engine. Check constructor equality, cross-interface `instanceof`, `isLockBusy` recovery and the import-cycle suite. No reverse dependency on an adapter.
3. Keep old descriptors, options, result shapes, injected clocks and existing fault hooks at the current paths. Supply explicit context at the transition and close temporary handles in `finally`. Keep path-only diagnostics of damaged or uninitialised roots available without a writing open. Route eligible readers through the read-only open and translate suppression at the legacy boundary. Do not turn a missing shared partition on a switched store into an empty protection result.
4. Route creation in `src/cli/store.ts`, normal batch writes and stream reads through the same engine. Preserve creation, view claim, ownership and switch ordering. Keep one implementation for identity, clock reservation, publication, envelope verification and gap classification. In a disposable copy require the same seeded missing-publication fault to fail both the legacy writer and door assertions.
5. Pin verification rules and prefix layout at the defining sources in `envelope-rules-pin.test.ts`, including import expectations and escaped failure paths. Read source as data without importing private files. Require the wrong digest to identify the parser, and CRLF and a leading byte order mark to leave digests unchanged. Preserve unchanged declaration digests. For a changed whole-file pin prove only plumbing changed against the same valid and invalid corpus. Never bump a verification or format version to pass.

### Decision 6. Tier 2 proof

Use `docs/modules/core/store-engine.md` for T2. Keep it within 80 lines with owned state and the six numbered promises below. Link each to a test through the door. Keep dependency and exception lists elsewhere.

| Promise | Paired evidence on synthetic stores |
| --- | --- |
| 1. Only initialisation creates identities | Inspect a missing store without writes, then initialise shared and complete private with the same id. Check valid writable open refreshes an older format page only and invalid device input refreshes nothing. Reject a repeat, mixed ids, corrupt identity and data awaiting identity. Check no replacement id. For both location fields test relative paths, raw `..`, drive-relative and current-drive paths in init, inspection and both opens before I/O or working-directory access. Reject `partitions: []` and a non-ULID from `newStoreId` before disk access. |
| 2. Held partitions and target identity constrain access | Remove a formerly held identity. Contrast a machine which recorded it with one which never held it at the very same root. Exercise a valid redirect, an unreadable marker, a second hop, a target swap during lock wait and a linked reserved folder. Compare both roots. On each handle mode require `PartitionUnavailableError` from `listShards`, `readShard` and `readStreamRecords` on an unheld partition, contrasted with an empty held stream. |
| 3. An append belongs to its device and partition | Check UTC month rollover, named ledgers, spill and read-back at the line limit and just over, and refusal of an invalid ledger, unsafe path, absent partition, disallowed kind or failed isolation guard. A batch refused for membership cannot leak its first input. Reject a forged handle, a mutated partition set used as authority and an absolute or parent-relative shard selector. |
| 4. Acknowledged sends survive restart and order after admissible reads | Freeze and reverse time, receive at the drift boundary and just beyond it in separate stores, then reopen. Verify the saved stamp, strict increase and the exact device shard. Exercise competing same-device writers and a second device. An unreadable non-`ENOENT` clock aborts `appendRecord` without reset, replacement, spill or line. |
| 5. Reads distinguish verified data from gaps and converge in preparation | Compare missing then delivered blobs, torn then complete tails, bad middle checksums, newer versions, wrong devices, replaced and lost shards, and matched versus stale quarantine marks. Check `listShards` ordering across peers and compaction suffixes, offsets, diagnostics, gap names and counts. Permute deliveries with duplicates, equal bodies under distinct ids and conflicting content under one id. |
| 6. Handles isolate state and release resources | Use the isolation matrix below and repeat operations after failure. An early failure must leave the next open and lock acquisition possible. Check device-free read-only opens, suppression, all prefix modes, close-time flushes, write refusals and constructor identity. |

**Isolation matrix.** In one process use two temporary vaults, independent roots, explicit state bases, the same device and identical relative shard names. Configure a third decoy with conflicting defaults. Interleave append, read, refusal, retry, close and reopen. Change defaults between operations. Verify exact records, marker and clock locations, shard and blob bytes and the untouched decoy. Repeat with a copied id, different devices on one root and sibling handles on the same device. Read a fast peer through a read-only handle, close it, then reply through a sibling and through a later open sharing its resources. Verify no clock write or lock on read and that the unrelated clock stays low. Repeat across a validated move and with separate state bases at one root. Check a read-only pass leaves the format, held markers, seen ledger and persistent cache unchanged even alongside a dirty writer. Close one twice, use every handle operation on it and check the sibling can still append. Close all remaining handles and finally their resources even on a thrown assertion. Verify double close and refusal to open against closed resources.

**Failure boundaries.** Use real temporary files and established hooks or isolated copies to stop a multi-shard batch after the first shard. Interleave inputs to the same shard around another. Close the handle in an inner `finally`. In the outer catch check `appendedBeforeFailure(error)` by original position, class identity, non-enumerability, null for an unrelated error and exact stored lines after reopen. A retry of only the unwritten inputs completes the set. Separately reproduce `appender-release.test.ts`. A durable append whose lock cleanup fails still returns the written result and reports the release failure. A torn suffix is never accepted as a record. Preserve blob-before-reference and clock-before-acknowledgement order. Exercise an expired lock separately from takeover of a live shard holder. Do not assert cross-shard atomicity.

**Model.** Establish `verification/store-append/` under all rules of `docs/verification.md` before protocol extraction. Add the store check list to the existing verification command. The source packet cites this delta, the public types and `src/core/store/FORMAT.md` sections Layout, Record envelope, Blobs, Clock rules, Order and folds, and Reading. Keep production bodies and tests out of the invariant sources.

- Model the transition from admission to durable clock reservation, publication of a blob when needed, shard append, acknowledgement and a later read or restart. Include delivery of observations, retries and rejection. Identity formation, sync transport and feature interpretation are environment. State precisely where atomicity is assumed. In particular delivery can be partial.
- State an exact finite bound in `decisions.md` and match it in `checks.json`. It must reach two devices, competing writers for one device, both partition outcomes, repeated equal payloads with distinct occurrences, a delayed observation and a crash followed by another send. Separate bounded projections are valid when their shared observations agree. Give the bound for each. Witnesses must reach the situation each assertion constrains within that bound.
- Retain durable and volatile facts separately. Record action and choices, including time, holder, partition, occurrence, durable stamp, line and blob state, acknowledged results, delivered observations and visible outcomes. Allow duplicate, late and reordered deliveries, takeover of a wrongly suspected live shard holder and a crash between every pair of non-atomic writes. No transition may assume the invariant.
- **Clock-lock assumption.** State in `decisions.md` that for the uniqueness properties each live clock critical section from acquisition through read, replacement and release lasts strictly less than `STORE_LOCK_STALE_MS` (60,000 ms) as measured by contenders, including pauses and clock skew. Assume exclusive directory creation and no external lock removal. Allow takeover after a crash. In `clock-store.ts` the read and replacement share that lock, while directory flush follows release. Model these steps separately. Without this bound a stale takeover can let both writers read the same predecessor. Show the repeated stamp in a separate out-of-assumption example. Do not assert unconditional uniqueness or impose the clock bound on shard locks. Reach a live shard takeover and resume the original holder.
- For each row below supply a sourced sentence in `invariants.md`, status, hand-derived pair differing in one fact, model, single-rule control in `controls.qnt`, same-bound witness, mapping, reach counter and seeded patch. Use the actual cases, with equivalent discriminating mutations permitted.

| Property | Pair and witness | Control and corresponding code fault |
| --- | --- | --- |
| A rejected unheld batch publishes no line or blob | Change only membership of the final destination. Reach rejection after a valid spill candidate. | Delay the partition check until after the first publication. Catch the stray first record or blob. |
| A device never reissues an acknowledged stamp after restart | Compare a send after restart with the same send without restart, with wall time fixed. Both exceed the earlier stamp. Reach a restart after acknowledgement. | Forget the durable reservation on recovery. Catch the repeated stamp. |
| Concurrent writers on one device never acknowledge the same stamp under clock exclusion | At fixed wall time vary only the second writer's start, sequential or during the first reservation. Both yield distinct stamps. Witness the second writer waiting for the clock, then racing for the same shard with both acknowledged. | Move the clock read before acquisition. Force both to read the same predecessor and detect the duplicate stamp by occurrence. |
| A reply orders after the accepted remote observation | Compare the same remote time just inside and outside the drift allowance by changing only wall time. Reach a local clock behind an admitted peer. | Drop the received floor. Catch the reply ordered before the peer. |
| A reference with unavailable content never yields a complete body | Deliver the same verified line with and without its blob. Reach a line before delivery of its content. | Treat a pending reference as a complete body. Catch the extra visible record. |

For the concurrency case use two independently scheduled writers sharing a device clock and shard. Force the interleaving with barriers, observe contention at both locks and count both occurrences even for equal payloads. Check persisted clock and acknowledged stamps independently of line order. Run the single-rule control, same-bound witness, threshold and corresponding seeded patch for this property too.

Use Quint `init` and a single named-action choice in `step`. Keep model-derived traces under `traces/` and map actions and deterministic observations in `mapping.md`. Replay against the real door after every step including the initial state. Observe durable facts independently on disk. Use reproducible inputs for ids and time. No sorting, filling gaps, dropping fields or correcting model results in the adapter. Drive intermediate crash states with isolated fault cases where public calls span several actions. Never infer conformance from the final state alone. Keep a separate observation for every distinct request, even when two bodies compare equal.

Use `tests/verification/store-append/` for conformance and fast-check properties. Assert nonzero thresholds for the situations above with reproducible seeds, and show a generator missing each situation fails its threshold. Keep each patch under `faults/`, apply with a strict portable TypeScript unified-diff applier to a fresh disposable tree and require the named discrepancy from the same check that passes on clean code. Copy the complete transitive source and resource closure at its repository-relative paths, including `src/core/` siblings, kernel doors, `src/core/store/FORMAT.md` and package resolution. Require imports to land in that copy, reject traversal, absolute targets and unmatched hunks, and clean up on every outcome. Use no system patch executable. A patch that does not apply, an unrelated exception or a failure to load proves nothing. A synthetic trace with one wrong intermediate field must fail at that step even when the final state agrees.

**Trace reproducibility.** In `verification/store-append/traces/manifest.json` keep a sorted array of objects with exact keys `file` (relative ITF filename), `model` (repository path), `main` (entry module), `seed` (decimal string), `maxSteps` (integer) and `args` (ordered extra options including sample count and backend). Require one entry per trace and no duplicates, missing files, conflicting switches or extras. Pin the same deterministic backend on both platforms. In the normal suite re-derive each trace with the pinned local `quint run <model> --main=<main> --seed=<seed> --max-steps=<maxSteps>` plus the recorded options and a temporary ITF output, without a checker download. The Linux model job alone does not replay traces.

Parse ITF as structured data on Linux and Windows. Normalise document line endings and ignore only non-semantic ITF `#meta` annotations such as timestamps and source locations. Preserve initial state, variable names, every value, action, choice and step order, including payload line endings. Compare before replay. A changed exercised action in a temporary model copy must invalidate the trace even when recorded observations still match the code.

Measure combined elapsed time for the serial full `bun run verify:models` and `bun run verify:models --self-test`, including sample, all store triples and self-test. Require both to finish well within the ten-minute CI verification job, recording setup time and remaining margin on the job. Use small bounded projections with the required witnesses if needed. Split slow suite tests by case into files sharing fixtures per `CLAUDE.md` so one file cannot stall a Windows shard.

Require invariant PASS and control and witness FAIL for their exact definitions. Keep counterexamples for failures and report bounds, assumptions and versions. INCONCLUSIVE fails. Do not retry for a better word. Record counterexamples and classify them under verification rule 8. Run all fault checks in the normal suite. No dependency on a live service. Do not weaken existing gates, bounds, timeouts or examples.

### Decision 7. Acceptance beyond the protocol

Use `tests/helpers/temp-dir.ts`, isolated configuration, home, state, data, cache and working directories. Use only synthetic records and disposable copies of the committed synthetic fixtures. Restore streams, time, environment, mocks and working directory on every outcome. Use `makeTreeWritable` and the scratch removal helpers after children and handles have closed. No fault or probe edits a tracked file or depends on real settings.

Use native absolute paths for I/O and file URLs for absolute imports. Convert scanned repository paths to forward slashes before exact, case-sensitive comparison and code-unit sorting. Reject backslashes in manifests and persisted repository keys. Do not case-fold sync keys. For physical root equality and containment retain the product's platform-specific resolved-path and link rules. Include mixed separators from a Windows scan, wrong-case repository spelling, drive-letter case variants of one Windows root, sibling prefix paths, reserved device names, spaces, CRLF reports and distinct case-sensitive roots where supported. A wrong-case source fails, a valid scanned path matches and equivalent physical spellings cannot bypass a guard. No line-ending normalisation of durable bytes.

**Refusal matrix.** Use instrumentation that fails on an unexpected call and compare before and after bytes. Include positive controls that actually reach each instrumented operation.

- For `initStore`, `inspectStore`, `openStore` and `openStoreReadOnly`, vary `root` and `storesStateDir` separately. Reject relative paths, unnormalised `..` segments, Windows `C:foo`, `\foo` and incomplete UNC paths before any I/O or `process.cwd()`. Test valid fully qualified drive and UNC forms on Windows.
- With valid paths reject `partitions: []` before id generation and an invalid supplied id or non-ULID from `newStoreId` before any disk operation. Check callback counts and the existing identity on completion.
- Force a non-`ENOENT` read error on `clock/<device>.json` during `appendRecord`. Propagate the error, retain the saved clock and publish nothing. Contrast missing and unparsable files, which keep the existing zero fallback. Remove the fault and verify retry acquires the lock and advances the saved stamp.
- For each handle mode call all three of `listShards`, `readShard` and `readStreamRecords` against an unheld partition. Require `PartitionUnavailableError` before enumeration, callbacks or ledger activity. Verify a valid list-to-read round trip. Reject both append calls through a read-only handle, including an empty batch.

| Check | What must distinguish a bad result |
| --- | --- |
| Door | Compare runtime names and TypeScript exports, type-only statements and signatures to independent exact expectations. Use `typescript` with `ts.createProgram` and `ts.getPreEmitDiagnostics` under project options on synthetic temporary consumers and mutated copies. Require a clean positive program and the expected diagnostic at the intended assertion for each removed type, extra value, optional location field, missing service, legacy descriptor or read-only append. Use exact key and signature equality in both directions. A loader error or type stripping by `bun test` proves nothing. |
| Reachability | Walk both graph lists including type, dynamic and forwarding edges. Check closure and incoming pairs. Reject synthetic inner imports, a host path behind a shim and unused M2 entries. Compare OpenClaw source reach and bundle separately against the integrated input. No serving, `bun:ffi`, additional child-process source, path or caller. No engine reach to `node:child_process`. The bundle already includes ACL and process identity imports. `tests/openclaw/bundle-node.test.ts` loads it under Node with the external SDK entry stub and exercises status under contention. Require that case to run after rebuilding. |
| Inventory | In `bun test` parse the exact `Path \| Kind \| Symbols \| Owner \| Removal predicate \| Note` schema of Decision 4. Resolve AST exports with the TypeScript checker and compare the first-claim file set and declarations. Exercise `file-gone`, `symbols-gone` and `unit-declared:<owner>` on copies. Fail on a new file, stale path, removed symbol in a surviving mixed file, duplicate, blank, unknown owner or predicate, and a newly satisfied declaration. |
| Product integration | Use `runCli` in process for a store creation and a real write. Set each temporary store root explicitly and clear any inherited override when testing configuration selection. Read its unique content through the door. Write a valid distinct record back and assert its exact content through a product read. Use `mcpHarness` on separate temporary configurations to read distinct known data, including a negative lookup of the other store's marker. A successful status alone proves no routing. Compare an unavailable switched store with a genuinely empty one. Preserve the protection refusal on the former. Do not overlap a CLI run with a tool call. |
| Compatibility | Run existing CLI, MCP and plugin snapshots, including their synthetic difference cases. Run start-up smoke with its independent inventory and failing fixture trees. A missing required import, throw, premature exit, extra output or failed registry remains a failure. No additions to the exclusion list. |
| Stored bytes | Run the golden scenario twice through its existing tests, including every stream, blob and rendered view. Preserve its id and digest replacement rules. A changed byte or missing file fails. Include the existing synthetic comparison failures. |
| Released upgrades | Use the complete `RELEASED_VERSIONS` inventory in `tests/contract/released-stores.ts`, including 2.0.1, 2.2.0, 2.6.1 and 2.6.4. For each copied vault require both real command passes, repairs enabled and successful, clean doctor, original rule, signal and topic, original shard prefixes and other bytes except the allowed format refresh, then byte-identical second pass. A missing fixture, disabled repair, failed exit with valid output or rewritten prefix must still fail. No fixture rebuilding or release downloads. |

### Decision 8. Implementation deliverables and shared files

This is the complete implementation allowlist. A grouped list of basenames denotes individual files. Paths of existing files are relative to the repository root on the input tree. If a prerequisite already owns a named responsibility at a different path, identify its exact successor from the declaration, shim or separation change before editing. Keep one owner. Record the resolved path list with the evidence. No relocation endpoints, new shims, R4 recordings or unrelated unit edits qualify.

| Paths | Permitted edits and reconciliation on a parallel change |
| --- | --- |
| `src/core/store-engine/` | New declaration, door and private TypeScript implementation only. Reconcile any concurrent claim against the one public surface, then recheck all consumers and declaration edges. |
| `src/core/store/` with the basenames below | Only split protocol from legacy defaults, retain contract adapters and provide explicit inputs. Preserve concurrent checks, error types, fault hooks and protocol fixes. Repeat the affected comparison and compatibility cases. |
| `src/cli/store.ts`, `src/core/view/writer.ts` | Context binding and lifetime only. `writer.ts` accepts both legacy `StoreHandle` descriptors and live writable engine `StoreHandle` values. Preserve `options.now`, view claims and output. Keep callers in `src/core/store-migration/migrate.ts`, `src/cli/view.ts`, `src/core/topics/planning.ts`, `src/core/view/render.ts`, `src/core/board/dream-step.ts` and `src/core/brain/init-store.ts` compiling unchanged. Never close borrowed handles or require legacy descriptors to implement close. |
| `docs/module-catalogue.json`, `docs/module-catalogue.md` | Reapply the row transition to the latest order, preserving parallel rows and groups. Recompute affected lists and run both catalogue checks. |
| `docs/modules/core/store-engine.md`, `docs/modules/core/store-remainder.md` | New contract and inventory. Reconcile by promise and actual remaining owner. |
| `docs/architecture.md`, `docs/catalog/store.json`, `docs/catalog/INDEX.md` | Contract references and coverage of the engine directory. Keep parallel prose and feature entries, rebuild the index from merged area files. |
| `tests/core/store/envelope-rules-pin.test.ts`, `tests/core/architecture/write-site-census.test.ts`, `tests/mcp/lane-private-partition-reach-census.tsv` | Path pins and affected site rows only. Reconcile by defining source, function and operation on the merged tree. Preserve independent additions and classifications. Recount actual sites including header counts. No scan exclusion or blanket increase. |
| `tests/core/store/relocation-redirect.test.ts`, `tests/core/store/appender-release.test.ts`, `tests/core/store/store-init.test.ts`, `tests/core/store/appender.test.ts`, `tests/core/store/stream-read-tails.test.ts`, `tests/core/store/store-write.test.ts` | Replace bypassed spies only. Use real filesystem setups, `node:fs` spies or explicit context callbacks. Prove each fault or observation fired and preserve the original result assertions. Never import a private engine file. |
| `tests/contract/store-door/`, `tests/verification/store-append/`, `verification/store-append/` | New tests, local helpers and Decision 6 materials. Combine distinct cases, reject duplicate check ids and re-derive traces from the merged model. |
| `boundaries/recorded.txt`, `boundaries/cycle-cuts.jsonl` and `boundaries/baseline/core/store.jsonl` for actual reductions only | Record the new declaration in `boundaries/recorded.txt`. Preserve both sides' distinct lines, remove conflict markers, refresh from the combined graph against its base and run the gate. Never accept a new caller just because the recording is new. |
| `package-files.txt`, `openclaw/index.js` | Regenerate from combined sources. Use `bun run scripts/pack-manifest.ts --write` and the CI-pinned `bunx bun@1.4.4 run build:openclaw` for the affected bundle. No hand merges. |

The eligible existing store files under `src/core/store/` are the following, each with extension `.ts`. Include only files needed for the listed responsibilities.

- `appender`, `blobs`, `clock-floor`, `clock-store`, `constants`, `device-retirement`, `envelope`, `fold`, `format-doc`, `gc-hint`, `held-ledger`, `hlc`, `local-lock`, `own-appends`, `process-lock`, `reader`, `read/stream-read`.
- `relocation-marker`, `relocation-target`, `safe-fs`, `seen-shards`, `shard-list`, `shard-quarantine`, `store-identity`, `store-init`, `store-open`, `store-paths`, `test-isolation`, `torn-line`, `ulid`, `verified-prefixes`, `dual-write`, `store-write`.

Keep the partition reach scanner unchanged. Require a synthetic missing row and changed call count to fail. Record only the declaration and actual reductions in breaches and cuts. Preserve any unrelated changes on the integrated base. No new D1 debt or R4 baseline files.
