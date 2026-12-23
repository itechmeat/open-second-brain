# Design

All figures are measured on the tree that holds the doors of the host group. The callers are the list of the compiler.

## Decision 1. Which imports are cut

The owners of `forwarder-removal` were recorded on a scratch copy, and the cycle test and the cycle report were run. The set below makes the test pass, and each import put back makes it fail. With it the cycle keeps its four members: policy, secrets, runtime and the store engine. No module joins.

| Import | What the callers do | Callers |
| --- | --- | --- |
| `audit/event-trace` to `owner-scope-view` | Hand over the visibility rule | the command `src/cli/brain/verbs/event-trace.ts`, the tool `src/mcp/brain/pack-receipt-tools.ts`, one test file with 12 calls and a new one |
| `policy/write-binding` to `next-step` | Nothing; policy reads the next command from its own registry `DIAGNOSTIC_SIGNALS` | the file itself |
| `artifact-ref-view` to `sources/provenance/reach-read`, a type | Nothing; the type of the cached page is declared beside the view, and `reach-read` takes it from there | the two files |
| `record-name` to `config` | Hand over a reader of the device id | Decision 3 |
| `upkeep/hygiene/apply` to `recompile` | Hand over `planRecompile`, `executeRecompile` and `archivePage` | `src/cli/brain/verbs/hygiene.ts`, `src/mcp/brain/hygiene-tools.ts`, ten test files |
| `upkeep/hygiene/members-at-reach` to `recompile` | Hand over `planRecompile` | the same two entry files |
| `maintenance/upgrade` to `config-template` | Hand over the settings file of a new vault | Decision 7 |

Imports that show against the order but close no cycle stay and are reported: `dedup-index-cache` to `platform-dirs`, `report-snapshot` to `config`, `review-candidates` to `config`.

`doctor/git-tracked-state-check` to `gitignore-guard` closes no cycle either and needs no cut. Its exception in the declaration of the doctor ends when the import is removed, and the boundary check refuses such an entry only in a change that also adds the declaration. Measured on the scratch copy: with a base that lacks the declaration of the doctor the check refuses the entry, with a base that holds it the entry passes. So the owner of that file is recorded in a change whose base holds the declaration.

**The snapshot gate keeps its home.** `src/core/snapshots/snapshot-gate.ts` goes on giving the default gate, and its 28 importers do not change. Its import of the configuration closes a cycle only if the facade `sdk.ts` is owned by the row of the configuration, because that facade reaches every module. The facade is owned by `core/serving` instead, and the cuts of the gate, of the snapshot folders and of the dedup cache are not needed.

## Decision 2. The event trace says "unfiltered" by name

The selector loses `ownerScope`, and `view` becomes a required input.

- The command passes `UNFILTERED_ARTIFACT_REFS`. It reads unfiltered today: it hands over neither a scope nor a view. Before the cut, a test pins its complete output for a day whose event names a page that an owner scope hides.
- The tool passes `everyArtifactRefView(ownerScopeView(...), reachView(...))`, the two rules the operation combines today.

Whether the command ought to filter is another question. This change makes the present state visible and does not alter it.

## Decision 3. The device id arrives as a reader

`deviceMintTag` returns `null` on a machine without an id, and the record then has the untagged name. So the absence is a normal answer and must differ from a forgotten argument.

- Type: `readDeviceId: () => string | null`, required.
- A missing reader is refused with a `TypeError` that names the input, at the entry of the operation and before any write, also for a vault that keeps records as files. Otherwise the fault would show only on migrated vaults.
- `null` means "this machine has no device id". An empty string is refused.
- The reader is called only where the id is read today: the store-only branches of `signal.ts`, and a write session only when its pages lie in the store.
- Two functions read an id today and are not the same: `readDeviceId` answers `null` for a machine that opted out, `resolveDeviceId` may mint an id. Each caller hands over the reading that `record-name.ts` makes today, never the minting one.

The type and the refusal lie beside the folders of the process in `core/paths/platform-dirs.ts`, so no file of another module reaches into `record-name.ts` for them and no point loads more. An operation that collects the failures of its items, or counts a refused write, checks the reader at its own entry; otherwise the refusal would become one failed item.

The reader travels where the folders of the process already travel. Source files: `record-name.ts`, `signal.ts`, the write session (`store.ts`, `engine.ts`, `panel.ts` and their entry callers), `extract-signals.ts`, `fact-extract.ts`, `inline-scan.ts`, `shared-namespace.ts`, `session-checkpoint.ts`, `session-lifecycle.ts`, `sessions/import.ts`, `dead-letter-recovery.ts`, and the commands, the tools and the capture hook that call them. 229 files of tests hold the argument.

## Decision 4. The recompile operations

`upkeep/hygiene/types.ts` declares the type of a recompile entry, and `recompile.ts`, which is host code, takes it from there. The command and the tool hand over the operations as they do for the snapshot gate. The port lies beside the type of the entry, because `types.ts` reads `ports.ts` and the way back would close a cycle of types. A missing operation is refused by name before the first member is read.

## Decision 5. The write binding keeps its check at load

`next-step` fails at load when a diagnostic code is missing from the registry. The write binding reads the same registry itself and keeps the check, at the same moment and with the same text.

## Decision 6. `manifest.ts` holds two subjects

The inventory of the files of a snapshot goes to `src/core/snapshots/snapshot-transient.ts`, the file that holds the rule for transient names which the inventory applies. A new file was the first plan. It would be one more file at every load point that reads the manual and the inventory, and no load point may gain a file; `snapshot-transient.ts` is loaded already wherever `manifest.ts` is.

`rollback`, `snapshot-render`, `snapshot.ts` and 14 files of tests change their import. The managed manual, whose template lies in `brain/notes/templates`, and `vaultDisplayName` stay in `manifest.ts`, which the notes row will own. `BRAIN_MANIFEST_SIDECAR_SINCE_VERSION` stays too: the substitutions of the manual state it, so moving it would send the notes back to the snapshots. No forward is left behind.

The inventory also takes the predicate for a path under a prefix, which the policy module declared. An import of it from the new place would be a new deep import. The predicate reads no file and knows no setting, so it moves to the path facts of the kernel; the policy module keeps the name for its own readers.

## Decision 7. The settings file of a new vault arrives with the reads of an upgrade

`config-template.ts` belongs to the install module, and the upgrade of a vault read it directly. With the owners recorded, that import joins sessions, delivery, temporal, upkeep, install and maintenance in one cycle.

- `UpgradeReads` gains the required text `DEFAULT_BRAIN_CONFIG_YAML` beside `loadBrainConfig`. A plan, an upgrade without a plan and the automatic upgrade refuse its absence by name before anything is read or written.
- The install door gets a group `configTemplate` with that text alone, so the command and the migration host take it without the rest of the module.
- A refresh in the foreground upgrades through `runUpgrade` of the migration host, which it is given already, and needs no new input. The result of that operation states the files written and the failure as well as the outcome.

## Risks

- **Many tests change.** The review compares each changed test with its base: only the argument may differ. A helper of the tests that builds the options keeps the difference small.
- **Loads.** The cuts were judged by the graph, not by loads. An entry file that now reads the device id or the recompile operations may load more. A point that gains a file takes the input at the place where it is demanded.
