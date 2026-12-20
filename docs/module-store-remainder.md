# Store remainder inventory

This page records the work left in the old feeds of the catalogue row `core/store-engine` once the engine is declared: every TypeScript file of `core/store`, `core/vault-adapter`, `core/reliability`, `core/state` and the row's flat-root groups that its first catalogue claim gives to the row, outside `src/core/store-engine/`. It is an inventory, not a contract page, and it grants no import right. The format text leaf `src/core/store/format-doc-text.ts` and the dormant relocation forwarders are not listed. `tests/contract/store-door/inventory.test.ts` checks the table against the tree.

Each row names one path, the kind of what it holds (`portable`, `compatibility`, `host` or `domain`), the exported symbols it covers (`*` for a whole file), the catalogue module that takes it, and the predicate that ends the row:

1. `file-gone`: the path no longer exists. A whole file whose owner is already declared uses it.
2. `symbols-gone`: every named export has left the file. Each row of a file with more than one row uses it, and each departing name narrows its row.
3. `unit-declared:<owner>`: the owner is declared at exactly that unit. A whole file whose owner is not yet declared uses it.

The Note says what the remaining subject is, including the ambient inputs and caches it still holds, and has no executable meaning.

## Inventory

| Path | Kind | Symbols | Owner | Removal predicate | Note |
| --- | --- | --- | --- | --- | --- |
| src/core/brain/freeze-marker.ts | portable | * | core/store-engine | file-gone | Policy face of the freeze marker re-exported from storage; writer helpers kept with its storage row |
| src/core/brain/idempotency-ledger.ts | domain | * | core/audit | unit-declared:core/audit | Idempotency key receipts of keyed calls; audit takes their semantics after stream adoption |
| src/core/brain/idempotency-reach.ts | domain | * | core/brain/policy | unit-declared:core/brain/policy | Receipt matching below local reach, a visibility decision of the access verdict |
| src/core/brain/ledger-shards.ts | portable | * | core/store-engine | file-gone | Generic per-device shard grammar of vault ledgers that storage retains; reads the configured device id |
| src/core/brain/log-append-io.ts | portable | * | core/store-engine | file-gone | Generic append and tail scan primitives of log shards that storage retains |
| src/core/brain/log-chain.ts | domain | * | core/audit | unit-declared:core/audit | Log chain hashing and verification, attribution semantics of the audit log |
| src/core/brain/log-days.ts | domain | * | core/audit | unit-declared:core/audit | Log days on both sides of the switch; keeps a read cache per pass |
| src/core/brain/log-events-at-reach.ts | domain | * | core/brain/policy | unit-declared:core/brain/policy | Visibility of log events below local reach |
| src/core/brain/log-jsonl.ts | domain | * | core/audit | unit-declared:core/audit | Reader of log day shards and their sync conflicts |
| src/core/brain/log.ts | domain | * | core/audit | unit-declared:core/audit | Log parser and appender; reads the configured device and the log lock wait |
| src/core/brain/no-vault.ts | portable | * | core/store-engine | file-gone | No-vault rule of the memory writers and readers; legacy branches run only with a vault |
| src/core/brain/paths.ts | portable | * | core/store-engine | file-gone | Path builders and slug allocation of the Brain layer; guarded by the vault write identity |
| src/core/brain/payload-json.ts | portable | * | core/text | file-gone | Strip and note JSON parsing of model answers, a text utility with no storage subject |
| src/core/brain/payload-registry.ts | portable | * | core/store-engine | file-gone | Generic externalized payload store and its lock that storage retains |
| src/core/brain/sync-lockfile.ts | host | * | core/runtime | unit-declared:core/runtime | Lockfile primitive below the host-side locking; reads the wait budget from the environment, probes processes and remembers held locks |
| src/core/brain/vault-identity.ts | portable | * | core/store-engine | file-gone | Vault identity marker and write guard; reads the freeze, migration and identity facts below it |
| src/core/brain/vault-seed.ts | portable | * | core/paths | file-gone | The legacy log datum a vault identity is minted from; joins vault identity |
| src/core/derived-store-guard.ts | portable | * | core/store-engine | file-gone | No-follow reads of derived state inside a vault, safe layout that storage retains |
| src/core/migration-gate.ts | domain | * | core/store-migration | unit-declared:core/store-migration | Device-local migration gate; the migration supplies the verdict storage enforces on writers; caches the gate file and probes its holder |
| src/core/reconciliation-report.ts | portable | * | core/store-engine | file-gone | Generic accounting of attempted and written items that storage retains |
| src/core/reliability/audit.ts | domain | * | core/audit | unit-declared:core/audit | Weekly audit rows; reads the configured device |
| src/core/reliability/command-bridge.ts | host | * | core/runtime | unit-declared:core/runtime | Runs external commands and reads the environment; its move is a separate relocation |
| src/core/reliability/lock.ts | portable | * | core/store-engine | file-gone | Generic directory file lock that storage retains with locking |
| src/core/reliability/probe.ts | domain | * | core/brain/doctor | unit-declared:core/brain/doctor | Probe report shape the doctor owns |
| src/core/state/layout-names.ts | portable | * | core/store-engine | file-gone | Directory and journal names of the state layout that storage owns |
| src/core/state/layout.ts | portable | * | core/store-engine | file-gone | State layout decided without settling; reads configuration and the state base and keeps a layout cache |
| src/core/state/machine-state-paths.ts | portable | * | core/store-engine | file-gone | Path builders of machine-local Brain state that storage resolves through machine-state.ts |
| src/core/state/machine-state.ts | portable | * | core/store-engine | file-gone | Settles machine state locations with owner protection through the runtime; keeps a location cache |
| src/core/state/state-moves.ts | portable | * | core/store-engine | file-gone | Adoption and seeding moves whose only production caller is machine-state.ts |
| src/core/state/surfaces.ts | portable | * | core/store-engine | file-gone | Inventory of durable state surfaces inside a vault, measured on request |
| src/core/store/appender.ts | compatibility | * | core/store-engine | file-gone | Adapter over the door append; also the one production admission factory (storeWriteAdmission) and the door error re-exports |
| src/core/store/blobs.ts | compatibility | * | core/store-engine | file-gone | Legacy blob read and publication; uses the process id in temporary names |
| src/core/store/caller-reach.ts | domain | * | core/brain/policy | unit-declared:core/brain/policy | Ambient caller reach scope of the access verdict |
| src/core/store/catch-up.ts | portable | * | core/store-engine | file-gone | Shared catch-up reads of the held partitions moved below the view, topic and board |
| src/core/store/clock-floor.ts | compatibility | * | core/store-engine | file-gone | Legacy receive floor over the default resource object |
| src/core/store/clock-store.ts | compatibility | * | core/store-engine | file-gone | Legacy clock reservation; caches durability hints and uses the process id |
| src/core/store/compare.ts | portable | * | core/text | file-gone | Code unit comparison; its move to text is a separate relocation |
| src/core/store/constants.ts | domain | LEDGER_ROW_KIND, LOG_EVENT_KIND | core/audit | symbols-gone | Log event and ledger row record kinds |
| src/core/store/constants.ts | domain | SETTING_BOARD_CAPTURE, SETTING_BOARD_DONE_WINDOW_DAYS, SETTING_BOARD_DUE_SOON_DAYS, SETTING_BOARD_INBOX_EXPIRY_DAYS, SETTING_BOARD_OBLIGATION_LEAD_DAYS, SETTING_BOARD_QUIET_DAYS, SETTING_BOARD_SESSION_CARDS, SETTING_BOARD_TRIGGER_DAILY_CAP, SETTING_BOARD_VAULT_BOARD, SETTING_BOARD_VAULT_CAP, SETTING_BOARD_VAULT_NOTES | core/board | symbols-gone | Board setting keys |
| src/core/store/constants.ts | domain | OWNER_SETTINGS, SETTING_ENTRY_KIND, SETTING_KEYS, SETTING_SET_KIND, SETTING_UNSET_KIND, SettingKey | core/brain/policy | symbols-gone | Shared setting record kinds and the setting key list |
| src/core/store/constants.ts | domain | PINNED_CLEAR_KIND, PINNED_SET_KIND | core/delivery | symbols-gone | Pinned context record kinds |
| src/core/store/constants.ts | domain | SETTING_DREAM_APPLY_DRAFTS, SETTING_DREAM_AUTO | core/dream | symbols-gone | Daily pass setting keys |
| src/core/store/constants.ts | domain | PULSE_OWNER_SETTINGS, SETTING_PULSE_PROJECT_NAMES, SETTING_PULSE_PROJECT_ORDER, SETTING_PULSE_TURN_REMINDER | core/pulse | symbols-gone | Pulse setting keys, project names and order |
| src/core/store/constants.ts | domain | SETTING_REPAIRS_OFF | core/repairs | symbols-gone | Repairs setting key |
| src/core/store/constants.ts | domain | EVIDENCE_RESULTS, EvidenceResult, PREFERENCE_COUNTER_FIELDS, PREFERENCE_EVIDENCE_KIND, PREFERENCE_REMOVE_KIND, PREFERENCE_SET_KIND, SETTING_RULES_STRIKE_LIMIT, SIGNAL_KIND | core/rules | symbols-gone | Preference and signal record kinds and the rules setting key |
| src/core/store/constants.ts | host | STORE_DUAL_WRITE_CONFIG_KEY, STORE_DUAL_WRITE_ENV, STORE_ROOT_CONFIG_KEY, STORE_ROOT_ENV | core/runtime | symbols-gone | Configuration keys and environment names the host reads |
| src/core/store/constants.ts | portable | AUTHORITIES, AUTHORITY_FIELD, Authority, BLOB_REF_BYTES_KEY, BLOB_REF_KEY, BLOB_TEMP_PREFIX, COMPACTED_KIND, DAY_MS, DEVICE_RETIRE_KIND, DIGEST_COMPARE_WINDOW_DAYS, DIGEST_ROSTER_WINDOW_DAYS, DIGEST_SILENCE_DAYS, DUAL_WRITE_RECORD_KINDS, DUAL_WRITE_STATUS_FILE, ENVELOPE_FIELDS, EXPIRATION_DATE_FIELD, EnvelopeField, FOLD_RECORD_KINDS, GC_HINT_EVERY, LEDGER_STREAM, MOVE_INTO_VAULT_COMMAND, SEEN_SHARDS_FILE, SETTING_SILENT_DEVICE_DAYS, STATE_DIGEST_FOLDS, STATE_DIGEST_KIND, STATE_DIGEST_REQUIRED_FOLDS, STORE_BLOBS_DIR, STORE_BLOB_MAX_BYTES, STORE_BODY_MAX_DEPTH, STORE_CLOCK_DIR, STORE_DEFAULT_DIR, STORE_FORMAT_FILE, STORE_FORMAT_VERSION, STORE_IDENTITY_FILE, STORE_LINE_CAP_BYTES, STORE_LOCKS_DIR, STORE_PARTITIONS, STORE_RECORD_KINDS, STORE_RELOCATED_FILE, STORE_RELOCATING_FILE, STORE_SHARD_EXT, STORE_STATE_DIR, STORE_STREAMS, STORE_TMP_DIR, STORE_VAULT_DIR, StateDigestFold, StorePartition, StoreStream, VAULT_ID_FIELD | core/store-engine | symbols-gone | Format vocabulary and storage facts the engine takes once they are separated from feature keys |
| src/core/store/constants.ts | domain | SETTING_TOPIC_MIN_NOTES, SETTING_TOPIC_MIN_NOTE_DAYS, SETTING_TOPIC_MIN_NOTE_SESSIONS, SETTING_TOPIC_MIN_RECORDS, SETTING_TOPIC_MIN_SESSIONS, SETTING_TOPIC_QUIET_DAYS | core/topics | symbols-gone | Topic setting keys |
| src/core/store/constants.ts | domain | SETTING_VIEW_ABOUT_ME_LIMIT | core/view | symbols-gone | View setting key |
| src/core/store/content-write-gates.ts | domain | * | core/brain/policy | unit-declared:core/brain/policy | Content write gate of a store-only write |
| src/core/store/device-retirement.ts | compatibility | latestRetirements | core/store-engine | symbols-gone | Shared through the door for seen-shard exemptions |
| src/core/store/device-retirement.ts | portable | lastRecords, returnedAfterRetirement, wroteAfter | core/store-engine | symbols-gone | Roster projections kept in the former adapter; device id predicate from host configuration |
| src/core/store/device-roster.ts | portable | * | core/store-engine | file-gone | Roster functions over retirement records; reads the configured device |
| src/core/store/device-state-files.ts | portable | * | core/store-engine | file-gone | Device-local repairs file names and JSON reads the append requirement gate shares |
| src/core/store/device-state-scan.ts | portable | * | core/store-engine | file-gone | Foreign device entries of the device-local state directory; reads the configured device |
| src/core/store/digest-streams.ts | portable | * | core/store-engine | file-gone | Stream refs of a partition and the digest cut entry type; ledger names read from the partition folder |
| src/core/store/dual-write-records.ts | domain | DUAL_WRITE_LEDGERS, auditRowRecord, ledgerRowRecord, logEventRecord | core/audit | symbols-gone | Log, audit and ledger row builders |
| src/core/store/dual-write-records.ts | domain | RowPartition, isPrivateFrontmatter, isPrivatePageFile, isPrivatePreference | core/brain/policy | symbols-gone | Row placement and private content decisions |
| src/core/store/dual-write-records.ts | domain | truthClaimRowRecord | core/claims | symbols-gone | Truth claim row builder |
| src/core/store/dual-write-records.ts | domain | pinnedRecord | core/delivery | symbols-gone | Pinned context dual-write builder |
| src/core/store/dual-write-records.ts | domain | MERGED_FROM_FIELD, SIGNAL_RAW_SHAPE_FIELD, SignalRawShape, preferenceEvidenceRecord, preferenceFields, preferenceSetRecord, signalRawShape, signalRecord | core/rules | symbols-gone | Preference and signal dual-write builders |
| src/core/store/dual-write.ts | domain | authorityFromOrigin | core/audit | symbols-gone | Attribution from the origin channel |
| src/core/store/dual-write.ts | domain | Located, failedOnlyInShared | core/brain/policy | symbols-gone | Placement of a record and the privacy of a failure report |
| src/core/store/dual-write.ts | portable | DualWriteBuild, DualWriteContext, DualWriteRecord, DualWriteStatus, StoreIdentity, appendStoreRecords, builtRecords, dualWrite, isDualWriteEnabled, isSameStore, readDualWriteStatus, storeFor | core/store-engine | symbols-gone | Dual write of store records; reads the configuration flag and caches open handles |
| src/core/store/envelope.ts | compatibility | * | core/store-engine | file-gone | Legacy record building, the shared envelope check and its error re-export; device id predicate from host configuration |
| src/core/store/fold-pinned.ts | domain | * | core/delivery | unit-declared:core/delivery | Pinned context fold |
| src/core/store/fold-preferences.ts | domain | * | core/rules | unit-declared:core/rules | Preference fold; keeps a fold cache |
| src/core/store/fold-setting-lists.ts | domain | * | core/brain/policy | unit-declared:core/brain/policy | List setting fold of the shared setting decisions |
| src/core/store/fold-settings.ts | domain | SETTING_KEY_RE, SETTING_RULES, SettingsFold, foldSettings, settingSeeded, settingValue, settingsFingerprint | core/brain/policy | symbols-gone | Setting fold and validators of the shared setting decisions |
| src/core/store/fold-settings.ts | domain | PULSE_PROJECT_ORDER_MAX, isPulseOrderId | core/pulse | symbols-gone | Pulse project order validation |
| src/core/store/fold-settings.ts | portable | SILENT_DEVICE_DAYS_MAX | core/store-engine | symbols-gone | Bound of the silent device setting of the roster |
| src/core/store/fold-signals.ts | domain | * | core/rules | unit-declared:core/rules | Signal fold and lifecycle |
| src/core/store/fold.ts | compatibility | * | core/store-engine | file-gone | Record preparation shared with the door and the register machinery folds use |
| src/core/store/format-doc.ts | compatibility | * | core/store-engine | file-gone | Re-exports the format text leaf beside writeFormatDoc, which writes through the kernel file helper |
| src/core/store/freeze-gate.ts | portable | * | core/store-engine | file-gone | Freeze marker lookup of the mandatory write checks; caches the marker |
| src/core/store/fresh-switch.ts | portable | * | core/store-engine | file-gone | Switch record of a fresh install; reads configuration |
| src/core/store/gc-hint.ts | host | * | core/runtime | unit-declared:core/runtime | Runtime collector detection and its module-level row counter |
| src/core/store/held-ledger.ts | compatibility | * | core/store-engine | file-gone | Legacy held partition ledger |
| src/core/store/hlc.ts | compatibility | * | core/store-engine | file-gone | Named clock re-exports from the door |
| src/core/store/holder-liveness.ts | host | * | core/runtime | unit-declared:core/runtime | Holder liveness by process probes |
| src/core/store/lane-authority.ts | domain | * | core/brain/notes | unit-declared:core/brain/notes | Page projection of lane entries |
| src/core/store/lane-dual-moves.ts | domain | * | core/brain/notes | unit-declared:core/brain/notes | Page projection of lane entries |
| src/core/store/lane-entry-store.ts | domain | * | core/brain/notes | unit-declared:core/brain/notes | Page projection of lane entries |
| src/core/store/lane-fold-cache.ts | domain | * | core/brain/notes | unit-declared:core/brain/notes | Page projection of lane entries; keeps a fold cache |
| src/core/store/lane-pages.ts | domain | * | core/brain/notes | unit-declared:core/brain/notes | Page projection of lane entries with page locks |
| src/core/store/lane-paths.ts | domain | * | core/brain/notes | unit-declared:core/brain/notes | Page projection of lane entries |
| src/core/store/lane-raw.ts | domain | * | core/brain/notes | unit-declared:core/brain/notes | Page projection of lane entries |
| src/core/store/lane-reach-guard.ts | domain | * | core/brain/policy | unit-declared:core/brain/policy | Access verdict of lane entries below local reach |
| src/core/store/lane-records.ts | domain | * | core/brain/notes | unit-declared:core/brain/notes | Page projection of lane entries |
| src/core/store/lane-standing.ts | domain | * | core/brain/notes | unit-declared:core/brain/notes | Page projection of lane entries |
| src/core/store/legacy-kept.ts | compatibility | * | core/store-engine | file-gone | Re-export of the archive path of a kept legacy file, so its existing callers keep their path |
| src/core/store/legacy-tree.ts | portable | * | core/store-engine | file-gone | Switch fact of a vault that keeps a legacy brain |
| src/core/store/local-lock.ts | host | BACKGROUND_LOCK_WAIT_MS, BackgroundLockWait, DirLockOptions, LOCK_HOLDER_SUFFIX, STORE_LOCK_STALE_MS, acquireDirLock, describeLockHolder, isLockBusy, isLockContention, pidRuns, refusedByBusyLock, storeLockWaitMs, withBackgroundLockWait, withLocalLock, withLockWaitCap | core/runtime | symbols-gone | Host-side locking bound into the engine through the lock services; reads the wait budget and probes processes |
| src/core/store/local-lock.ts | compatibility | LockBusyError | core/store-engine | symbols-gone | Re-exported door error |
| src/core/store/migration-availability.ts | portable | * | core/store-engine | file-gone | Liveness decision whether a migration is due; reads configuration |
| src/core/store/newest-records.ts | portable | * | core/store-engine | file-gone | Newest record of each device in the held partitions |
| src/core/store/operation-privacy.ts | domain | * | core/brain/policy | unit-declared:core/brain/policy | Operation privacy of a write |
| src/core/store/operation-scope.ts | domain | * | core/brain/policy | unit-declared:core/brain/policy | Ambient operation privacy scope |
| src/core/store/own-appends.ts | compatibility | * | core/store-engine | file-gone | Legacy own-append evidence over the default resource object; the engine records its own appends |
| src/core/store/partition-leave.ts | domain | BOARD_HTML_LOCK_MARK, BoardDeparture, BoardIndexHome, boardHtmlLockTarget, clearStaleBoardLockMark, purgeLostBoardHtml, removeBoardHtml, takeBoardHtmlLock | core/board | symbols-gone | Board page cleanup a partition leave runs |
| src/core/store/partition-leave.ts | portable | LeavePartitionResult, PartitionDepartureMissingError, PartitionLeaveRefusal, leavePartition | core/store-engine | symbols-gone | Partition leave with its supplied cleanup operations |
| src/core/store/partition-view.ts | portable | * | core/store-engine | file-gone | Record by record view of one held partition for the store checks |
| src/core/store/preference-fields.ts | domain | * | core/rules | unit-declared:core/rules | Record representation of a preference that storage readers use today |
| src/core/store/private-page.ts | domain | * | core/brain/policy | unit-declared:core/brain/policy | Private page rule |
| src/core/store/private-region.ts | domain | * | core/brain/policy | unit-declared:core/brain/policy | Private region test of dual writes |
| src/core/store/process-lock.ts | host | * | core/runtime | unit-declared:core/runtime | Process locks with holder metadata and process probes |
| src/core/store/read/events-mark.ts | domain | * | core/dream | unit-declared:core/dream | Time-window mark of events |
| src/core/store/read/ledger-rows.ts | domain | * | core/audit | unit-declared:core/audit | Ledger row projection |
| src/core/store/read/log-events.ts | domain | * | core/audit | unit-declared:core/audit | Log event projection |
| src/core/store/read/memory-ids.ts | domain | memoryFoldGap | core/brain/policy | symbols-gone | Fail-closed decision on an incomplete memory fold |
| src/core/store/read/memory-ids.ts | domain | SIGNAL_FOLDER, memoryEntities, memoryFromStore, memoryRelOf, memorySource, preferencePageRel, signalPageRel, storeMemoryRel | core/rules | symbols-gone | Memory ids and page paths of preferences and signals |
| src/core/store/read/pinned.ts | domain | * | core/delivery | unit-declared:core/delivery | Typed read of pinned context |
| src/core/store/read/preferences.ts | domain | * | core/rules | unit-declared:core/rules | Typed read of preferences |
| src/core/store/read/protection-store.ts | domain | * | core/brain/policy | unit-declared:core/brain/policy | Fail-closed protection read; an unavailable shared partition is never an empty result |
| src/core/store/read/read-context.ts | domain | * | core/brain/policy | unit-declared:core/brain/policy | Source decision of a facade read |
| src/core/store/read/read-view.ts | domain | * | core/dream | unit-declared:core/dream | Time-window read view; keeps an ambient view |
| src/core/store/read/shards-from.ts | portable | * | core/store-engine | file-gone | Generic offsets and prefix digests; replay supplies its byte boundaries |
| src/core/store/read/signals.ts | domain | * | core/rules | unit-declared:core/rules | Typed read of signals |
| src/core/store/read/store-entities.ts | domain | countersAtReach, countersForShared | core/brain/policy | symbols-gone | Counters at the caller reach |
| src/core/store/read/store-entities.ts | domain | HeldEntities, StoreEntities, StoreEntitiesOptions, StorePreference, StoreReadLimit, StoreSignal, holdStoreEntities, readEntitiesOf, readStoreEntities | core/rules | symbols-gone | Entity cache of preferences and signals |
| src/core/store/read/store-entities.ts | host | configuredStore | core/runtime | symbols-gone | Configured store lookup |
| src/core/store/read/stream-read.ts | compatibility | * | core/store-engine | file-gone | Legacy stream reader; records seen shards and own-append evidence |
| src/core/store/read/viewed-read.ts | domain | * | core/dream | unit-declared:core/dream | Stream read under a time-window view; keeps a cache |
| src/core/store/reader.ts | compatibility | * | core/store-engine | file-gone | Legacy shard reader over the path reads; raises the floor of the default resource object |
| src/core/store/reference-privacy.ts | domain | * | core/brain/policy | unit-declared:core/brain/policy | Privacy of references; keeps a batch cache |
| src/core/store/relocation-marker.ts | host | relocationRunning, waitForRelocation | core/runtime | symbols-gone | Bounded relocation wait bound into the engine through the lock services |
| src/core/store/relocation-marker.ts | compatibility | FollowedRelocation, RelocatedMarker, RelocationMarkerRead, RelocationOf, RelocationRefused, followRelocation, readRelocatedMarker, readRelocationMarker, relocatedRootOf, relocationLockTarget, relocationOf, relocationUnavailableReason | core/store-engine | symbols-gone | Relocation marker reads re-exported beside the lock target |
| src/core/store/relocation-target.ts | compatibility | * | core/store-engine | file-gone | Legacy one-hop relocation reads |
| src/core/store/removal-backlog.ts | domain | * | core/rules | unit-declared:core/rules | Removal tracking of tombstoned entities |
| src/core/store/removal-marker.ts | portable | * | core/store-engine | file-gone | Device-local marker of a legacy-tree removal and the archive path of a kept legacy file, computed from the device state directory |
| src/core/store/repair-records.ts | domain | * | core/repairs | unit-declared:core/repairs | Repair undo and quarantine folds |
| src/core/store/requirement-gate.ts | portable | * | core/store-engine | file-gone | Append refusal of record kinds a store requirement reserves for a newer version |
| src/core/store/safe-fs.ts | compatibility | * | core/store-engine | file-gone | Legacy safe file primitives and the door error re-export |
| src/core/store/seen-shards.ts | compatibility | * | core/store-engine | file-gone | Legacy seen shard ledger; keeps pending writes per process |
| src/core/store/session-paths-clear.ts | portable | * | core/store-engine | file-gone | Device-local transcript path index names and the clear of its file when the private partition leaves |
| src/core/store/setting-grammar.ts | domain | normalizeSchemaToken, splitCompoundSchemaKey | core/claims | symbols-gone | Schema key grammar |
| src/core/store/setting-grammar.ts | domain | PULSE_LINE_BREAK_CHARS, PULSE_NAMES_MAX, PULSE_NAME_MARKS_MAX, PULSE_NAME_MAX, PULSE_NAME_SEPARATOR, PulseNameEntry, isPulseGroupKey, pulseNameEntryProblem, pulseNameProblem, pulseNamesValueProblem, pulseTrimName, splitPulseNameEntry | core/pulse | symbols-gone | Pulse project name grammar |
| src/core/store/setting-grammar.ts | domain | SCOPED_RULE_KEY_MAX_CHARS, scopedRuleKey | core/rules | symbols-gone | Scoped rule key grammar |
| src/core/store/shard-list.ts | compatibility | * | core/store-engine | file-gone | Legacy shard listing over the path reads |
| src/core/store/shard-quarantine-write.ts | compatibility | * | core/store-engine | file-gone | Legacy quarantine ledger writes |
| src/core/store/shard-quarantine.ts | compatibility | * | core/store-engine | file-gone | Legacy quarantine ledger reads; caches loaded ledgers |
| src/core/store/state-digest-check.ts | domain | * | core/brain/doctor | unit-declared:core/brain/doctor | State digest check run by its registered pass |
| src/core/store/state-digest-compare.ts | portable | * | core/store-engine | file-gone | Generic comparison of published digests |
| src/core/store/state-digest.ts | portable | * | core/store-engine | file-gone | Generic cuts and digest publication; topics supply their contribution |
| src/core/store/store-handle.ts | compatibility | * | core/store-engine | file-gone | The legacy descriptor type of an opened store |
| src/core/store/store-identity.ts | compatibility | * | core/store-engine | file-gone | Identity binding used at store-write.ts; caches bindings |
| src/core/store/store-init.ts | compatibility | * | core/store-engine | file-gone | Adapter over the door init, keeping the legacy refusal order; the door error re-export |
| src/core/store/store-inspect.ts | compatibility | * | core/store-engine | file-gone | Identity and held-partition reads and the legacy inspection wrapper, apart from the writable open |
| src/core/store/store-location.ts | portable | * | core/store-engine | file-gone | Storage facts of where the store lives; reads configuration and the environment |
| src/core/store/store-only.ts | portable | * | core/store-engine | file-gone | Switch facts and the store-only decision; reads configuration and caches answers |
| src/core/store/store-open.ts | compatibility | * | core/store-engine | file-gone | Adapter over the door writable open and inspection; the door error re-exports |
| src/core/store/store-paths.ts | domain | BOARD_HTML_LOCK_REL, BOARD_HTML_REL, BOARD_HTML_STAGE_REL, BOARD_HTML_STAMP_REL | core/board | symbols-gone | Board page paths in the device-local state |
| src/core/store/store-paths.ts | host | resolveConfiguredStoreRoot | core/runtime | symbols-gone | Store root from configuration, the environment and the home directory |
| src/core/store/store-paths.ts | compatibility | LEDGER_NAME_RE, ResolvedStoreRoot, SHARD_MONTH_RE, StoreRootInsideVaultError, StoreRootOrigin, StoreRootPlacement, StoreRootSource, StreamRef, blobPath, blobStamp, defaultStoreRoot, deviceStateDirFor, dualWriteStatusPath, externalStoreState, isPathInside, isPathInsideResolved, isVaultStoreRoot, nativeStorePath, partitionDir, pendingBlobStampLines, reservedFolderLeadsIntoVault, resolveStoreRoot, shardLockTarget, shardMonth, shardPath, shardRelPath, storeRootForbiddenInVault, storesStateDir, vaultStoreRoot | core/store-engine | symbols-gone | Legacy layout and root resolution from an explicit source; the working-directory resolution of legacy paths for the adapters |
| src/core/store/store-privacy.ts | domain | * | core/brain/policy | unit-declared:core/brain/policy | Privacy of preferences and signals in the store |
| src/core/store/store-relocation.ts | portable | * | core/store-engine | file-gone | Store relocation into the vault; reads configuration and the environment |
| src/core/store/store-status.ts | portable | * | core/store-engine | file-gone | Storage facts of the status block; reads configuration |
| src/core/store/store-write.ts | domain | RouteWriteSpec, RoutedWrite, routeWrite | core/brain/policy | symbols-gone | Placement of a write between the legacy tree and the store |
| src/core/store/store-write.ts | portable | StoreWriteError, StoreWriteFailure, StoreWriteStatus, readStoreWriteStatus, recordSkippedWrite, storeWrite, storeWriteStatusPath | core/store-engine | symbols-gone | Store-only write and its fail-open counters; reads configuration |
| src/core/store/switch-facts.ts | portable | * | core/store-engine | file-gone | Recorded switch and device facts |
| src/core/store/test-isolation.ts | compatibility | * | core/store-engine | file-gone | Test isolation check of the mandatory write checks; reads the environment |
| src/core/store/torn-line.ts | compatibility | * | core/store-engine | file-gone | Named torn-line re-export from the door |
| src/core/store/ulid.ts | compatibility | * | core/store-engine | file-gone | Identifier generation and the shared identifier predicate |
| src/core/store/vault-of-store.ts | portable | * | core/store-engine | file-gone | Vault association of a store write, and whether a path is the machine's no-vault root; reads the home directory for that root through the host platform directories under the recorded storage exception, also for its caller src/core/brain/no-vault.ts |
| src/core/store/verified-prefixes.ts | compatibility | * | core/store-engine | file-gone | Legacy verified-prefix memory over the default resource object with its process mode flags |
| src/core/vault-adapter/bases.ts | domain | * | core/brain/notes | unit-declared:core/brain/notes | Bundled Bases view templates, template content of notes |
| src/core/vault-adapter/codes.ts | portable | * | core/store-engine | file-gone | Wire code of the vault adapter refusal shared with the tool contract |
| src/core/vault-adapter/index.ts | domain | WIKILINK_AUDIT, WikilinkAudit | core/brain/link-graph | symbols-gone | Re-exported names of the wikilink audits that need a vault |
| src/core/vault-adapter/index.ts | domain | BASES_TEMPLATE_DIR, BASE_TEMPLATES, BaseStampResult, BaseTemplate, basesFor, stampBaseTemplates | core/brain/notes | symbols-gone | Re-exported Bases templates of notes |
| src/core/vault-adapter/index.ts | portable | VAULT_ADAPTER_REQUIRED_CODE, VAULT_BINDING_MISMATCH_CODE, VaultAdapterRequiredError, VaultBinding, VaultBindingMismatchError, VaultBindingStatus, VaultBindingsUnreadableError, assertNoteVaultForWrite, assertVaultBindingForWrite, bindVaultToStore, requireVaultAdapter, vaultAdapterActive, vaultBindingStatus | core/store-engine | symbols-gone | Vault adapter requirement and vault binding that storage retains |
| src/core/vault-adapter/vault-binding.ts | portable | * | core/store-engine | file-gone | Vault binding of a store-only vault, portable binding that storage retains; reads configuration |
| src/core/vault-adapter/wikilink-audits.ts | domain | * | core/brain/link-graph | unit-declared:core/brain/link-graph | Names of the wikilink audits that need a vault |
