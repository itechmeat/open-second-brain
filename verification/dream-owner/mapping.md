# Mapping of the dream owner model to the door

How the symbols of the dream owner model of Open Second Brain translate into
calls of the declared module. The action names are the model's steps; the
calls are door operations and their function names.

## Translation contract

1. A device symbol is one device with its own home, environment, configuration
   path, store root and device-local state directory. A record symbol is one
   store record in the shared settings stream, carrying its device, clock, id,
   authority, body fields and, for a release, its covered window and admission.
2. The fold of a device is `foldDreamOwner` over the records it holds in the
   store's order. A delivery is a longer prefix of a sender's shard, with
   repeats applied once; an unreadable shard refuses reading and is never
   treated as no records.
3. The adapter translates symbols and observations only; it supplies no
   default, reorders nothing and leaves out no mapped field. Environment
   actions act on the devices' own files: the pass lock is planted or removed
   under the device-local state directory, a settings shard is damaged or
   repaired, and a lock is taken over.

## Actions

| Model action | Door call and function names | Observation |
| --- | --- | --- |
| `init` | `claimDreamOwnerOnCreate` on creation; `readDreamOwner` for the initial fold | The creating device owns the brain through its claim |
| `write` (claim) | `takeDreamOwner` with `force` false, or `claimDreamOwnerOnCreate` | A claim record authored by its device |
| `write` (request) | `takeDreamOwner` and `requestDreamOwner` | A request record with a distinct id |
| `relinquish` | `releaseDreamOwner` under `withDreamPassLock` | A release with null request and null successor |
| `release` | `releaseIfRequested` under `withDreamPassLock`: the second read of the owner and the pending request, then the append | A release naming the pending request, its successor and the last covered window with its admission |
| `look` | `assertDreamOwner` or `dreamOwnerStatus` with `look: true`, and `maintainDreamOwner` for the background look | A release for the pending request, a noted claim, or a cleared changed flag |
| `gate` | `assertDreamOwner`, `lookAtDreamOwner`, `releaseIfRequested` and `claimSettled` | A gate pass or refusal with reason, ticket mode and whether the look handed a request over |
| `startPass` | `assertDreamOwnerOn` with the recheck `recheckDreamOwner` or `recheckUnboundDreamOwner` under `withDreamPassLock` | A started pass only for the device the recheck still names |
| `deliver` | Copying a sender's record prefix into another device's store, or repeating a prefix | The recipient's held record set and its arrival hint |
| `deliverReplay` | `replayStatus`, `readConfiguredReplay` and `foldDreamReplay` over the delivered replay records | Coverage and admission records held by the recipient |
| `deliverShard` | Advancing the source shard offset held by the recipient | The recorded offset of the shard the admission names |
| `runWindow` | The replay pass and `replayWaitsForSync` or `waitForSync`, through `replayStatus` when refused | Whether a window ran, was blocked, or violated the wait |
| `setUnreadable` | Damage or repair of a device's settings shard before `readDreamOwner` | The unreadable flag that refuses the live gate |
| `setLock` | Planting or removing the pass lock file consumed by `withDreamPassLock` | The lock flag that keeps a pending request from being released, including a dead holder a live process may take over |
| `crash` | Loss of a device process between its read and its append of a release | A cleared local gate ticket and a dead lock holder; no release record is appended |

## Fold and observations

The fold orders owner records in the store's order, takes the first claim or
request in fold order when no owner is known, changes the owner's agent on a
claim by the owner's device, takes the role at once on a forced claim, keeps
one pending request with a newer request losing the older one, and applies a
release only when the owner's device wrote it and it names the pending request
or null. The acceptance of a claim by its own device passes its gate only after
a look noted it; a forced claim, a request on an ownerless brain and a release
that names the request pass at once. A release names the last covered window
and its admission; the next owner waits for that coverage, that admission and
the shard offset the admission records.

The models read coverage as a number that is always known: `gate` and `look`
of the owner's device release a pending request whenever no pass lock is held,
`relinquish` is always enabled for the owner, and `release` always writes
`releaseCovered = coverage0`. The code differs in two places that are no action
of the models:

- While a line that may hold a coverage record cannot be read, the owner's
  device appends no release and the request stays pending. Unlike a held pass
  lock, this stops no pass at the gate: the gate of the owner's device and the
  start of a pass both let it through with the request pending, where `gate`
  would have released and refused. The device is still the owner in every fold, so the
  safety properties of the gate rows are not touched. Quiescence holds under the
  condition that the coverage can be read. Where the stream read tolerates the
  line (a last line held back, a torn or a quarantined one), the pass runs and
  the next window the device covers restores that condition. Where it does not
  (a damaged line in the middle, a record whose body has not arrived), the
  replay runs no window, and only the repair or the sync of the file restores it.
- While the vault is frozen or a store migration holds the machine, neither the
  gate nor the look appends a release or notes a claim, and a pass is refused.
  This is a look that did not take place.

A release to nobody is `relinquish` in the quiescence rows, which state who
owns the role after it and nothing about coverage. `handoverContinuity` has the
release to a successor only. After a release to nobody the code runs the same
wait on the same window: the device that takes the role is in the place of
device 1 of that row, with a claim or a request in the place of L2. This is
held by `tests/core/brain/dream-replay/transfer.test.ts`, not by a row.

A forced claim by the device that already is the owner changes nothing in the
models' folds, and the code keeps the owner, its period and its claim as well.
It ends the wait of that device, as the forced take of `handoverContinuity`
starts from the newest coverage held.

A release never names less than the release before it named, unless the role was
taken by force in between; the handover rows have one release and do not state
it. The reads and refusals are held by
`tests/core/brain/dream-owner/release-coverage.test.ts` and
`tests/core/brain/dream-owner/stopped-brain.test.ts`.

## Reproduction

```sh
bun run verify:models --only dream-owner --json
bun tests/verification/dream-owner/traces.ts --check
```
