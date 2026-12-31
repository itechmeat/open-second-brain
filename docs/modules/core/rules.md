# Module `core/rules`

The domain module of Open Second Brain that owns the rule lifecycle: signals, preferences and their evidence, retirement, merge, supersession, expiry, rule subjects, holds and strikes, standing and scoped rules, the preference audit trail and the vault edit history. It is used through its door, `src/core/rules/index.ts`. The door exports `openRules()` and the types; every operation is a member of one group of the rules handle, loaded with its own files at the point of use, and the groups with their files are pinned in `tests/contract/rules-door.test.ts`. The promises below are tested through that door in `tests/contract/rules-promises.test.ts` and the two-vault case in `tests/contract/rules-two-vaults.test.ts`. The lifecycle protocol is model-checked in `verification/rule-lifecycle/` and replayed through the door in `tests/verification/rule-lifecycle/`. The deterministic session codec the signal writer and the memory pages use is a fact of the text kernel: they take it from the `core/text` door, no group of the rules handle carries it, and this door does not export it.

The pure page axes of a memory page's frontmatter (the lifecycle and tier values and the merge pointer readers) are lowered into `core/paths`, whose door exports them; no group of the rules handle holds them.

The managed-block marker spellings and block ids of the agent rules files are lowered into `core/paths`, whose door exports them; no group of the rules handle holds them.

The refusal vocabulary of a write with its error `WriteRefusedError` and the key of the owner write gate are lowered into `core/paths`, whose door exports them. `write-disposition.ts` and `trust/owner-write-gate.ts` forward them to the files that import them there; no group of the rules handle holds them.

The note mirror, its outcome table and the report composer of a mirror live in `src/core/brain/log.ts`, the appender the mirror writes through; the `mirror` group of the rules handle holds the signal mirror and the namespace resolver only, and the door exports no type `MirrorOutcome`.

The group `vaultMap` holds the vault map readers a note walk takes, and the group `pageRecords` the parsed records of the store beside the page views of the group `pages`; each loads its one file. The groups `documentDeny`, `evidenceFigures` and `editHistory` repeat a member of `gates`, of `checks` and of `lifecycle` for the caller that needs nothing else of them.

The group `personRules` repeats three members of `subjects` over the one file that declares them, for a page about the person. The names of the view's pages and the checks of a page path are facts of `core/paths`, whose door exports them; no group of the rules handle holds them.

The group `choice` chooses the rules one receiver gets, a main session, a subagent or a declared child session, from the digests that hold the rules of every project. It leaves a rule out only for a certain reason, that it is about another known project or that the receiver has no use for it, and says how many it left out. A rule in doubt is delivered, and so is every rule while a record the choice rests on cannot be read. The choice is never written. `tests/core/rules/rule-choice.test.ts` and `tests/core/rules/entry-borders.test.ts` hold it.

Two read groups serve the dream pass, which plans with rules it does not own and takes every operation from its caller: `dreamScan` holds the parsers and folds of one scan of the memory pages, `dreamPass` what a pass plans and writes rules with, among it the read of every preference in one look (`storePreferenceEntries`), so the plan of a pass looks at the store once whatever the number of rules. Each repeats members of other groups over the files a pass needs, so a pass loads nothing it does not run.

The read group `preferenceText` holds `preferencePageBody` and `withPreferenceProse` of `preference-body.ts` and loads that file alone. The store migration takes both from its caller, for the preference pages it imports and writes back.

The groups `upkeepScan`, `upkeepRecords`, `upkeepWork`, `upkeepRecovery`, `diagnosticReads` and `diagnosticWork` are read groups for `core/upkeep` and the checks of a brain: they repeat members, with the policy member list of the merge beside them, over the files those runs load anyway. `upkeepScan` and `upkeepRecords` load neither the merge nor the extraction.

## State

The module writes the preference, preference-evidence and preference-remove records, signal states and removals, rule subjects, rule strikes and the setting `rules.strike_limit` that a vault holds. It owns the signals and their states, the preference records and their evidence, rule subjects, holds and strikes, the standing and scoped rules, the per-preference audit trail and the edit history of a vault; the folds of storage read them. Every door function that touches a vault, a store or an identity receives it as a parameter or a context field; no module-level value depends on a vault. The claims operations the module uses arrive from the caller with the policy operations, typed `RuleCallerPort`, so loading the door loads no claims code. A signal writer also takes `readDeviceId`, the reader of the device id: it is asked only where the record goes to the store, `null` states that the machine has no id, and a missing reader is refused by name in every vault.

## Promises

1. Retiring keeps the rule and keeps it retired: no retirement, merge, supersede, tombstone or expiry removes its words or evidence; only a forget or a create over the retired rule does, and a retired rule becomes non-retired only through a later write of the owner (`o2b brain rules restore` is one), a write issued by a device that had not folded an agent or model retirement, or a create of its slug. A restore brings a rule back only while the retirement that was previewed holds, and never one the owner retired or rejected, and the words stay their author's; it is planned with `core/dream`, tested in `tests/core/brain/rule-restore.test.ts` and holds the row `restoreMatches` of the model.
2. The owner's decision stands: on every device that folds the owner's record of a rule's status, subject or words, no write at agent or model authority to the same incarnation changes that field, in any delivery order.
3. A merge counts each evidence record of the dropped rule once on the device that writes it, interrupted and retried there, never retires a pinned rule into an unpinned one, and never leaves a number, a date in digits or a name of two or more capitalised words of the dropped rule out of the kept one unless its caller accepts that; the first word of a sentence is not compared.
4. A chain walk names a live tip only when it is one: a dangling successor reports `resolvedAll` false, and a cycle or exhausted depth reports `cycle` true.
5. A state record carries no words, never makes a rule exist or brings back one a removal ended on any device, and loses to the record it comes from wherever both are read.
6. The strike gate refuses an agent's rule about the person whose words the owner did not write exactly at the documented strike window and limit, never refuses the owner's writes, classifications or an equal classification, and counts the authenticated strike identity.
7. Vaults do not affect each other: signals, rules, evidence, subjects, strikes and standing rules of one vault stay invisible to and unchanged by operations on another.

## Known limits

- A rejection the owner wrote before a restore and that arrives after it does not end the restored rule; its reason stays on the rule. Witness `retiredStays-restore-late-reject`.
- Two devices that merge the same pair before either folds the other's merge each copy the evidence under new record identities, so the kept rule counts each record twice; witness `mergeOnce-limitA`.
- Evidence a device appends to the dropped rule before it folds the merge stays on the retired dropped rule and is not counted on the kept rule; witness `mergeOnce-limitB`.
- A merge issued by a device that had not folded an automatic retirement brings the rule back at a later clock; witness `retiredStays-limitC`.
- A merge at agent authority whose retirement loses to a status the owner set still copies the evidence, so it counts on both rules and reports the dropped rule retired while it stays live; witness `mergeOnce-limitD`.
