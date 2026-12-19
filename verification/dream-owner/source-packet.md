# Source packet of the dream owner

The sources of rule 2 of [the verification rules](../../docs/verification.md) for the
dream owner model of Open Second Brain. Every invariant of `invariants.md` is
written from the clauses quoted here and the public type declarations named at the
end, never from the implementation or its tests. Each clause is cited by its
document and heading.

## S1. One owner per folded record set

Document: `openspec/changes/agent-neutral-dream/specs/dream-ownership/spec.md`,
requirement "A brain has at most one dream owner".

> A brain whose records live in the brain store SHALL have at most one dream owner at a time. The owner is one agent installation on one device, recorded in the `shared` partition as the device id, the agent name and a revision. Two devices that claim before either claim has synced SHALL resolve to one owner by the same rule on every device.

> When two devices each record a claim before either has seen the other's ... after both have caught up, every device reports the same single owner, and the device that lost reports that it is not the owner.

Document: `openspec/changes/dream-door/design.md`, section "Contract and tier 2 evidence", under "Invariants".

> I1, convergence: two devices whose folded owner-record sets are equal name the same owner, pending request and request outcomes, whatever the order and duplicates.

Document: `src/core/store/FORMAT.md`, heading "Order and folds".

> All machines order records by `hlc`, then `device`, then `id`, each compared as written ... A record that is delivered twice (for example after a file was restored) is applied once, by its `id`.

## S2. The local gate

Document: `openspec/changes/dream-door/design.md`, section "Contract and tier 2 evidence", under "Invariants".

> I2, local gate soundness: a device passes the live gate only if its own fold names it owner and the gate's look did not hand a pending request over; for a role held through its own non-forced claim, only after an earlier look on that device noted that claim; for a role held through a forced claim, through a request recorded while no owner was bound, or through a release that names the pending request, at once; and a pass starts only if the recheck under the pass lock still names the device. An unbound fold passes; unreadable owner records refuse and are never read as unbound.

Document: `openspec/changes/agent-neutral-dream/specs/dream-ownership/spec.md`,
requirement "Only the owner's device runs a live pass".

> A device that holds the role through its own claim SHALL run a live pass only after one further catch-up has confirmed the claim. On any other device these SHALL refuse with a named error that states the owner and how to transfer, before any model is asked and before any record or file is written.

## S3. Quiescent agreement and one grant per period

Document: `openspec/changes/dream-door/design.md`, section "Contract and tier 2 evidence", under "Invariants".

> I3, quiescent agreement: once every record is delivered to every device, every device the fold names owner has looked since, and no request is pending, every device names the same owner or none and the same outcome for each request. An ownership period runs, in the fold's order, from the record that gave a device the role to the record that ends it; within one period at most one request is `granted`, the one a release names as the pending request, and every other request of that period is `lost`, whether a later request superseded it, a relinquishment ended the period or a forced take did; a request ordered after the release that ends a period belongs to the next period; a request ordered while no owner is bound is `granted` at once and starts a period. A look that finds the pass lock held writes no release, and its request stays pending until a later look.

Document: `openspec/changes/agent-neutral-dream/specs/dream-ownership/spec.md`,
requirement "Ownership is transferred by one operation".

> From another device it records a request; the owner's device releases the role the next time it checks ownership, and only then does the requesting device become the owner.

> When two devices ask for the role before the owner releases it ... exactly one of them becomes the owner, the same one on every device, and the other is told its request lost.

## S4. Hand-over continuity

Document: `openspec/changes/dream-replay/specs/dream-ownership/spec.md`,
requirement "A release names the last covered window".

> The release of the dream owner role SHALL name the last window the releasing device covered, or state that it covered none. A device that takes the role by force, without a release, SHALL continue from the newest covered window it holds and SHALL report that the previous owner's last windows may not have arrived.

Document: `openspec/changes/dream-replay/specs/dream-replay/spec.md`,
requirement "Coverage belongs to the brain".

> Coverage, admission, window plans and the ledgers the pass keeps between windows SHALL be records in the brain store, identified by window and not by owner. After a transfer the new owner SHALL continue from the last covered window and SHALL NOT start until it holds the last window the previous owner committed and can read every source that window admitted from; until then it SHALL report that it waits for sync.

Document: `openspec/changes/dream-door/design.md`, section "Contract and tier 2 evidence", under "Invariants".

> I4, hand-over continuity: a device that became owner through a release runs no replay window until it holds the coverage the release names, that window's admission and every shard the admission names up to its recorded offset; after a forced take it continues from the newest coverage it holds.

## S5. Deferred exclusive live pass

Document: `openspec/changes/dream-door/design.md`, section "Contract and tier 2 evidence", under "Deferred".

> "No two devices pass the live gate at the same moment" is `deferred` (rule 11): the protocol allows it by design after a forced take, after a claim race that outlasts one look (the settle look is a look, not a sync), and in a request race where the owner releases to the first request one device has seen while a second is in transit. `invariants.md` keeps the three witness traces. A follow-up change, `dream-owner-exclusive-pass`, changes the protocol model-first (rule 9).

## S6. Conflict recorded as an open question

Document: `openspec/changes/agent-neutral-dream/specs/dream-ownership/spec.md`,
requirement "A brain has at most one dream owner" and `openspec/changes/dream-door/design.md`, heading "Open questions".

> A brain whose records live in the brain store SHALL have at most one dream owner at a time.

Document: `docs/brain-store.md`, heading "The dream owner".

> `--here --force` takes the role at once when the old owner is lost; that machine may keep running passes until its first catch-up after the forced claim reaches it.

The two sentences conflict when a forced claim is in transit: the model takes
"at most one owner" per folded record set (S1) and records the exclusive live
pass as deferred (S5).

## S7. Public declarations

The door types and outcomes the model reads, as declarations only:
`DreamOwnerState` with `owner`, `since`, `via`, `pending` and `requests`;
`DreamOwner` with `device`, `agent` and `revision`; `DreamOwnerPending` with
`id`, `device`, `agent` and `at`; `DreamOwnerRequestOutcome` (`pending`,
`granted`, `lost`); `DreamOwnerVia` (`claim`, `force`, `request`, `release`);
`DreamOwnerGate` (`preview`, `unbound`, `owner`); `DreamNotOwnerError` with its
reasons `elsewhere`, `released`, `unsettled`, `unreadable`,
`partition-unavailable` and `ownership-changed`; `CoveredWindow` with `day`,
`window` and `admission`; and `DreamReplayState` with `coverage`,
`admissions`, `open`, `lastCovered` and `unmergedParts`.
