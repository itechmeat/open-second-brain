# Proposal: content repairs on a conveyor

## Why

Releases keep changing what correct content of a brain is, and each time the brains already in use hold content of the old shape. In one day: `about-me.md` held 282 rules of which a third were about projects, because rules had no subject; `decisions.md` showed two samples a test run had leaked into a real store, with review obligations that would have become task board cards; a retired setting stayed in stores; a device-local file an earlier version kept was never read again. Each case was handled by hand or not at all. The owner asked for the correction of a brain's content to be put on a conveyor whenever the product changes, and for the dependencies on product versions to be written down.

The store is an append-only log synced between machines that may run different versions for weeks, so a once-per-store versioned migration would miss what an older machine writes after it ran, and two machines would race on any "done" marker.

## What Changes

1. A registry of repair rules. A rule is an invariant over the folded content plus the way to restore it, with declared fields: an immutable id, the version that introduced it, scope, kind, cost, what it may write, the rules that must converge first, a pure and bounded detection, a deterministic plan, and why what it emits is safe for an older reader.
2. "Done" is derived: a rule is converged where its detection finds nothing. A device-local fingerprint (product version, registry hash, the watched shards' names, sizes and times) makes the idle check of a start cost well under a millisecond on ten thousand records.
3. Where it runs: nothing at install; at a session start and a server start only the fingerprint check; instant device-local rules in place; store rules in a detached worker, one per store per machine, with a pass budget and a per-rule back-off of one hour doubling to twenty-four.
4. What the product may do by itself: reclassify, annotate, hide (a general, reversible quarantine the readers honour), move rebuildable device-local files aside. Never a tombstone; never a record that overrides the current effect of a record of the owner's authority. Repair records carry the authority `product` (an agent's when an agent did the semantic work) and provenance naming the rule, its version, the run and a deterministic key.
5. Undo: `o2b brain repair undo` writes the owner's `repair-undo` records that void what the named repairs wrote and exempt their targets.
6. A kill switch per rule and for all (`repairs.off`, `O2B_REPAIRS_OFF`) and a dry run that writes no byte.
7. Semantic work goes to agents in bounded batches through `brain_rules` (`batch`, `classify` with `batch`), with a deterministic pre-filter first, a closed answer set with `uncertain`, a whole-batch validator and a breaker.
8. Store requirements and device releases: a record names the minimum product version for writing a record kind; an older release from this one on stops writing it and tells its user; each device's version is recorded so the owner is told once which device runs an older one.
9. The first rules: `leaked-test-samples`, `rules-without-subject`, `obsolete-local-files`; the retired language setting needs no write and is covered by a test that a store holding it folds without an error.
10. A conformance suite that runs over every registered rule, a golden fixture per rule, and a checklist for the next repair.

Not in this change: demoting rules confirmed without evidence (it would change which rules agents follow), merging duplicates, contradictions, expiry, a format version bump.

## Impact

New module `src/core/repairs/`, CLI verb `o2b brain repair`, `brain_rules` actions, setting `repairs.off`, four record kinds (`content-quarantine`, `repair-undo`, `store-requirement`, `device-release`); the readers of the human view and of the task board's projection honour the quarantine; the append path refuses a reserved kind; the doctor and the session start say what happened.
