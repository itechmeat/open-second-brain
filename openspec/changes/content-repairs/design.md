# Design: content repairs on a conveyor

## D1. A reconciler of invariants, not once-only steps

A repair rule (`src/core/repairs/types.ts`) declares `id`, `since`, `scope` (`shared-store`, `private-store`, `both-stores`, `device-local`, `settings`), `kind` (`mechanical-safe`, `mechanical-hiding`, `semantic`, `owner-decision`), `cost` (`instant`, `background`, `agent`), `writes` (record kinds and device-local paths), `after`, `reads`, `olderReaders`, `summary`, optionally `requires`, and the functions `detect(state)` and `plan(violations, context)`. The runner (`runner.ts`) reads every stream the rules declare once, from every partition the machine holds, and gives each rule the same state; a rule never writes by itself. A plan that names a tombstone kind, an undeclared kind or path, or a record of the owner's authority fails its rule with a contract error; the other rules go on.

## D2. Done is derived; the fingerprint only saves work

No record says a rule is done. The device-local fingerprint (`fingerprint.ts`) holds the product version, a hash of the registry and a hash of the names, sizes and modification times of the watched shards (every stream a store rule reads, plus `settings`) and of the device-local paths the local rules watch. A start whose fingerprint equals the stored one does nothing; changed shards alone start a pass at most once an hour (every agent write changes a shard); a new release or registry starts one at once; a pass that ended owing work (budget, back-off) is retried when its back-off ends.

## D3. Where it runs

`ensureVaultCurrent` (session start and server start, in the background mode) calls `repairsAtStart`: the environment kill switch `all` returns before any read; otherwise the fingerprint, the requirements file, the instant rules in place, and a detached worker (`o2b brain repair run --worker`) when a store rule is on and no worker holds the per-store process lock. The worker refuses to run while a migration gate holds the vault, renders the view first on the writer's machine (which ingests the owner's page edits), runs the background and agent rules under a 10 s budget, records this device's release, publishes requirements, refreshes the requirements file, writes the summary and the fingerprint, and renders again when a repair changed what a page shows. The worker reuses the product's detached spawn and process lock, with a lock of its own beside the migration's: the migration's lock carries migration state a repair must not touch.

## D4. Authority and the older reader

The format's authorities are `human`, `agent`, `model`. Repair records carry `product`, which a reader that knows a fold kind but not `product` rejects as malformed and applies nothing (`store/fold.ts`, `recordAuthority`), and a reader that does not know a kind keeps the record and leaves its body alone (FORMAT.md, "Record kinds"). The subject fold reads `product` as its weakest authority. The global authority list is unchanged: widening it would let every fold accept product records of any kind.

## D5. Deterministic keys, not deterministic record ids

Every repair record carries `repair: { rule, version, run, key, target }`, `key` the sha256 of the rule id and the target. Two machines that repair one target before they see each other's record write two records with one key and the same effect, which every fold reads as one repair (one register per target). A record id derived from the key was rejected: the envelope names the writing device, so two machines would write one id under two envelopes, which the doctor reports as `store-record-id-conflict`.

## D6. The quarantine

`content-quarantine` hides a target (`record:<id>` or `lane:<lane>/<entry>`) without deleting it; one register per target (human, agent, model, product, then clock). The human view drops hidden records from the shared read before any page is built; the lane fold carries the quarantined targets beside its entries (a write still sees the entry), and the task board's projection leaves a hidden obligation out. A quarantine record lives in its target's partition.

## D7. Undo and exemption

`repair-undo` (human authority, in the target's partition) names the repair records it voids and exempts `(rule, target)`. A voided record is read as never written by the repair-aware folds, so the fold returns to what it held; only records with repair provenance can be voided, so the owner's own later edit stands. The exemption keeps the rule, and the agents' batch queue, off the target from then on.

## D8. Semantic work in batches

`rules-without-subject` pre-filters with the person check's own shapes: exactly one known project named gives `project`; no project and machine text gives `environment`; never `person`; never a rule whose principle the owner wrote. The rest are offered by `brain_rules` `batch` (at most 20, oldest first, uncertain answers set aside for a week) and answered by `classify` with `batch`. The validator rejects a whole batch whose ids do not match, whose decided answers (at least six) are all one label (subject, facet and project), or that answers `person` for words the person check refuses (never for words the owner wrote); two rejected batches hold the breaker for a day. A rule whose principle the owner wrote gets no product verdict, so the batches offer it (the worker and the batches use one pre-filter test). An accepted batch is closed only once its subjects are written. Accepted subjects carry the agent's authority and the rule's provenance (run: the batch id).

## D9. Store requirements and device releases

`store-requirement` (settings, shared) names a rule, record kinds, `min_version`, the `release` that wrote it and a line; the worker of a release that carries a rule declaring `requires` publishes it once, with product authority under the repair agent's name. The owner withdraws a rule's requirement with `o2b brain repair withdraw <rule>` (the same kind, human authority, `withdrawn: true`; denied to an agent's shell): the withdrawal ends the rule's requirements in any order and the release never publishes them again. The fold ignores, and the doctor reports (`store-requirement-ignored`), a record of another authority or writer, one whose `min_version` or `release` does not parse, one whose `min_version` lies above its `release`, and one whose kinds are not record kinds; such a record gates nothing (a review found that the first version read an unparseable version as "gate every version", which one bad record turns into a lock). Records of the `settings` stream, `repair-undo`, a topic `undo` and `compacted` are never gated, at the fold and again at the append gate. One requirement per rule: the last valid record of the rule in record order, the same on every machine. The append path checks a device-local file holding the folded requirements (not a verdict for one version, so a downgrade keeps the gate), which a start refreshes whenever the `settings` shards changed (inside the recheck window and with every repair switched off too) and the worker after each pass, so it never reads the store; a kind a requirement reserves for a newer version is refused with `StoreRequirementError`. `device-release` records the version each device last ran; the worker derives the devices that wrote to `shared` within 30 days and run an older version (or reported none); the session start says it once per device and version, the doctor every time. No rule of this change declares a requirement yet: the mechanism ships, and the tests drive it with a requirement record.

## D10. What the user sees

The journal (`repairs/journal.jsonl`), one doctor line (`content-repairs`) and warnings for a failing rule, a reserved kind and an older device; once per release, when a repair changed what a page shows, a session-start line asking the agent to raise one pulse notice in the board language. The product writes no board text itself: board text is in the owner's language, and the product hard-wires none but English.

## D11. The test suite's kill switch

The suite's preload sets `O2B_REPAIRS_OFF=all`, so no start a test drives spawns a worker; the repair tests turn them on for themselves. This is the product's real switch, not a test seam.
