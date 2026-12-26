# Source packet of the rule lifecycle

The sources of rule 2 of [the verification rules](../../docs/verification.md) for the
rule lifecycle model of Open Second Brain. Every invariant of `invariants.md` is
written from the clauses quoted here and the public type declarations named in
S5, never from the implementation or its tests. Each clause is cited by its
document and heading.

## S1. A preference's lifecycle

Document: `docs/how-it-works.md`, heading "A preference's lifecycle".

> A preference moves between five states from first signal to retirement.

> `Confirmed --> Retired_Stale: dream (last_evidence_at older than stale_evidence_days)`

> `Confirmed --> Retired_UserRejected: o2b brain reject`

> `Retired_Expired --> [*]` ... `Retired_UserRejected --> [*]`

> `Quarantine` (added in v0.9.1) is a probation state for confirmed rules whose recent evidence has turned dominantly negative without yet crossing the rebuttal threshold. A quarantined rule is still active ... one further `violated` retires it with `quarantine-violated`, and recovery happens automatically when `applied` events overtake the violated count.

Document: `docs/how-it-works.md`, heading "CLI / MCP surface", the merge row.

> folds `evidenced_by` and counters into `keep`; `drop` retires with reason `merged-into`; surfaced as candidates in the digest

Document: `docs/how-it-works.md`, heading "Vault layout".

> `retired/ # archived rules` ... `ret-<slug>.md # retired_reason: stale-no-evidence | expired-unconfirmed | rebutted | user-rejected | quarantine-violated | superseded-by-context`

## S2. Authority, preferences and removal

Document: `src/core/store/FORMAT.md`, heading "Authority".

> A record of a mutable entity carries its authority in its body, in the field `authority`. ... The values, from the strongest to the weakest: `human`: the user decided ... `agent`: an agent decided on its own. `model`: a decision model decided.

Document: the same document, heading "Preferences".

> Each field of a preference is its own register, resolved by authority, then clock, so a human change to one field (for example `status`) is not undone by a later agent change while an agent may still change a field no human has set. Whether the preference exists is one more register: every `preference-set` proposes that it exists, a `preference-remove` proposes that it does not. Evidence records never change a field or the existence.

> The counters `applied_count`, `violated_count` and `outdated_count` are derived by counting `preference-evidence` records by their `result`.

> A state record and a state copy carry no content: the preference fold reads only their state fields, and neither proposes that the preference exists, so neither creates a rule, brings back one a `preference-remove` removed, or keeps one alive without its words.

The state read as one thing, the same heading:

> A reader takes the state of a preference as one thing, since its fields can be held by records of different authorities. Three rules apply on top of the registers. They change what is read, never what is stored, and a state record or copy counts in them like any other record that offers the field.
>
> - A retirement ends with a later live version of the rule at its authority or above: a `preference-set` that sets `retired_at` to `null`, or one that names an `unconfirmed_until` time and a `created_at` no earlier than the second of the retirement's clock (for a retirement that wrote no `retired_at`). The status is then the one resolved among the records from that version on. A record below the authority of the retirement ends nothing, so an agent never brings back a rule its owner retired, and neither does a record without a status after it.
>
> - A retired preference takes a retire field (`retired_at`, `retired_reason`, `retired_by`, `superseded_by`, `user_rejected_reason`) that a register holds as `null` from the record that decides the status.
>
> - An `unconfirmed` preference has the deadline of the last record that sets the status `unconfirmed` together with an `unconfirmed_until`, at the authority of the record that decides the status or above, unless the register of `unconfirmed_until` was won since the present trial began. The trial began with the first record that sets the status `unconfirmed` after the last one that sets another status, both among the records at the authority of the record that decides the status or above; a later write of `unconfirmed` only repeats it. A state copy that names both the status and the deadline begins a trial of its own, since the records beside it may not show what ended the one before.

Document: the same document, heading "Removal".

> A tombstone takes an entity out of every read at once: `signal-removed` forgets a signal, `preference-remove` removes a preference (the fold then keeps no field of it, so neither the principle nor the prose `text` is read), and `lane-entry-remove` removes a lane entry.

Document: the same document, heading "Record kinds".

> `preference-evidence`: `{ "preference": "<id>", "result": "applied" | "violated" | "outdated", "artifact": ... , "merged_from": "<record id>" (optional), "at": ... }`. ... A merge copies each evidence record of the dropped preference to the kept one with `merged_from` naming the copied record, so a merge retried after a partial run copies each record once.

> `rule-subject`: `{ "authority", "preference": "<pref id>", "about": "person" | "project" | "environment", "facet" (person only: ...), "project" (project only: ...) }` ... One register per preference, resolved by authority, then clock, so the owner's classification (`authority: human`) wins over an agent's.

> `rule-strike`: `{ "authority", "agent", "preference", "reason", "at": "<ISO-8601>" }` ... counted against the agent that wrote it: the identity the server answers for ... never a name the call states ... The strikes of the last 30 days count toward `rules.strike_limit` ... From the limit, an agent's rule about the person needs the owner's sentence in `raw`.

## S3. The strike gate

Document: `docs/brain-store.md`, heading "Whom a rule is about".

> Each confirmed rule carries whom it is about in a `rule-subject` record ... Existing rules start unclassified. An agent classifies them in batches ... you classify with `o2b brain rules classify ...`, which always wins over an agent's classification.

> The rule is enforced. A rule an agent records as about you is refused ... when it names a project the store knows ... or holds the shape of a repository, a path, a link, a branch, a command line, a version or a file name.

> Each refusal and each hold-back is a strike against the agent that wrote the record (the identity the server answers for, never a name the call states); from `rules.strike_limit` strikes within 30 days (default 3) that agent's rules about you are accepted only with your own sentence quoted in `raw`, until the strikes age out: a few words of yours that restate the rule, not the rule copied, and, where the host names the session's log, words you wrote in this session; an agent that makes one up is asked to restate it with your exact words. `raw` itself is never checked.

> Your own classification is never checked or counted, and neither are your own words: a rule whose wording you wrote is never held back.

## S4. The rule lifecycle requirements

Document: `openspec/changes/rule-lifecycle-door/specs/rule-lifecycle-module/spec.md`.

Requirement "Retiring keeps the rule and keeps it retired":

> No retirement, merge, supersede, tombstone or expiry the module writes SHALL remove a rule's words or evidence; only a forget or a create over the retired rule SHALL remove them. A retired rule SHALL become non-retired on a device only through a later write of the owner; or, for a rule retired at agent or model authority, through a write issued by a device that had not folded that retirement, or through a create of its slug, which starts a new life with none of the old life's fields.

Requirement "The owner's decision stands":

> On every device that folds the owner's record of a rule's status, subject or words, no write of the module at agent or model authority to the same incarnation of that rule SHALL change what that device folds for that field, in any delivery order.

Requirement "A merge counts each evidence record once on the device that writes it":

> On the device that writes a merge, interrupted and retried there, no two copies that device wrote SHALL name the same `merged_from` record at any point; and while that device folds no merge of the same pair written by another device, each evidence record it folded for the dropped rule when its completing attempt copied the evidence SHALL count exactly once on the kept rule from the point it wrote the retirement. A merge SHALL never retire a pinned rule into an unpinned one.

Requirement "State records and chain walks never revive or misname a rule":

> A state record SHALL carry no words, SHALL never make a rule exist or bring back one a removal ended on any device, whatever partitions it reads, and SHALL lose to the record it comes from wherever both are read. A chain walk SHALL report a resolved live tip only for a rule the walking device folds unsuperseded, `resolvedAll` false for a dangling successor, and `cycle` true with `resolvedAll` true for a cycle or an exhausted depth.

Requirement "The strike gate behaves as before":

> An agent's rule about the person whose words the owner did not write SHALL be refused by the strike gate exactly when its strike identity holds at least `rules.strike_limit` strikes stamped from 30 days before to one day after the write, both ends included, and the write carries no sentence of the owner. A feedback write is refused with `person_rule_gated` and the gate's remedy, followed by the session's owner quote when the write gave raw text and the session holds a quote; a classification is answered `refused` with the gate's remedy alone. The owner's writes, the owner's existing classifications (`owner-holds`) and a classification equal to the one the device folds (`unchanged`, decided before the gate) are never refused or counted.

Requirement "The accepted limits are stated with witnesses":

> Concurrent merges of one pair on two devices, evidence appended to a dropped rule by a device that had not folded the merge, a merge by a device that had not folded an automatic retirement, and a merge whose retirement loses to the owner's status SHALL be stated on the contract page as accepted limits, each with a witness of the model and a committed trace.

## S5. Public declarations

The door types the model reads, as declarations only:
`MoveToRetiredOptions`, `MergeOptions`, `TombstoneInput`, `SupersedeInput` and
`ResolveChainTipResult` with `tip`, `steps`, `cycle` and `resolvedAll`; the
status words `unconfirmed`, `confirmed`, `quarantine` and `retired`; the retire
reasons `stale-no-evidence`, `expired-unconfirmed`, `rebutted`,
`user-rejected`, `quarantine-violated`, `superseded-by-context` and
`merged-into`; the subject states `person`, `project` and `environment`; the
refusal codes `person_rule_misfiled`, `person_rule_gated` and
`keep-not-found`; and the result words `confirmed`,
`unchanged`, `refused` and `owner-holds`.

## S6. The restore of a rule

Document: `openspec/changes/restore-and-forget-folders/specs/rule-restore/spec.md`.

Requirement "Only a retirement made without what the pass had not seen is restored":

> The restore SHALL cover a rule only when the pass retired it and the brain holds a use, dated not after the retirement, or a deadline the owner moved past it, with which the pass would not have retired it. For a rule retired as unused that use SHALL be later than the last one the retirement recorded. For a trial that ended it is a use that applied the rule and is dated not after the deadline, or a deadline that now lies after the retirement.

Requirement "What the owner or another rule ended stays ended":

> The restore SHALL never cover a rule whose rejection or retirement by the owner this machine holds, nor one that was merged, contradicted, replaced or removed.

Requirement "An apply follows its preview":

> Without `--apply` the command SHALL write nothing. With it, it SHALL need the hash of a preview, compute the plan again and refuse another hash. A rule whose retirement changed since SHALL be left alone and named.

Requirement "A rule returns as it was":

> A restored rule SHALL keep its id, words, time of creation, evidence, counters and partition, and SHALL have the status it had before; a trial that was used in time SHALL return confirmed. The restore SHALL not change who the words belong to, nor who may remove the rule. Its confirmation or trial SHALL begin at the time of the restore, and a trial SHALL run for at least one whole trial from there.
