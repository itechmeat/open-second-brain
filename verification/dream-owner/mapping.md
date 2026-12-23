# Mapping of the dream owner model to the door

How the symbols of the dream owner model of Open Second Brain translate into
calls of the declared module. The action names are the model's steps; the
calls are door operations and their function names.

## Translation contract

1. A device symbol is one device with its own home, environment, configuration
   path, store root and device-local state directory. A record symbol is one
   store record in the shared settings stream, carrying its device, clock, id,
   authority, body fields and, for a release, its covered window and admission.
2. The fold of a device is what `readDreamOwner` returns over the records it
   holds in the store's order. A delivery is a longer prefix of a sender's shard, with
   repeats applied once; an unreadable shard refuses reading and is never
   treated as no records.
3. The adapter translates symbols and observations only; it supplies no
   default, reorders nothing and leaves out no mapped field. Environment
   actions act on the devices' own files: the pass lock is planted or removed
   under the device-local state directory, a settings shard is damaged or
   repaired, and a lock is taken over.

## Actions

| Model action                    | Door call and function names                                                                                                                                               | Observation                                                                                                 |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `init`                          | `claimDreamOwnerOnCreate`                                                                                                                                                  | The creating device owns the brain through its claim                                                        |
| `write` (claim)                 | `takeDreamOwner` on a brain without an owner                                                                                                                               | A claim record authored by its device                                                                       |
| `write` (forced claim)          | `takeDreamOwner` with `force` true against the owner it saw                                                                                                                | A forced claim record                                                                                       |
| `write` (request)               | `takeDreamOwner` with `force` false against the owner it saw                                                                                                               | A request record with an id of its own                                                                      |
| `relinquish`                    | `releaseDreamOwner`                                                                                                                                                        | A release with null request and null successor                                                              |
| `release`                       | `maintainDreamOwner`: its first read decides, and it reads again under the pass lock before the append. The steps between the two reads run while the call takes that lock | A release naming the pending request, its successor and the last covered window with its admission, or none |
| `look`                          | `maintainDreamOwner`                                                                                                                                                       | The device the role went to; a noted claim                                                                  |
| `gate`                          | `assertDreamOwner` with `live` true                                                                                                                                        | A pass or a refusal with its reason, and whether the look handed a request over                             |
| `startPass`                     | `dream`: its own gate answers what the step `gate` answered, and it looks again under the pass lock. The steps between the two run while the call takes that lock          | A pass that ran, or a refusal                                                                               |
| `deliver`                       | The next line of a sender's shard is appended to the recipient's copy of it; a repeat appends the last one again                                                           | `readDreamOwner` and `dreamOwnerStatus` of the recipient                                                    |
| `deliverReplay`                 | The sender's replay shard is copied, with the admissions in it or without them                                                                                             | `replayStatus`: the last covered window and whether the replay waits                                        |
| `deliverShard`                  | The shards the last admission names are copied, whole or short of the recorded offset                                                                                      | `replayStatus`, and the wait of the next pass                                                               |
| `runWindow`                     | `dream` at the end of that window's day                                                                                                                                    | The warning that the replay waits for sync, and the coverage held after it                                  |
| `setUnreadable` (gate row)      | A link in the place of the device's settings shard, or the shard back                                                                                                      | `dreamOwnerStatus` names the settings unreadable, and the gate refuses                                      |
| `setUnreadable` (hand-over row) | A cut line at the end of the device's own replay shard, or the shard mended                                                                                                | No release, and the request stays pending                                                                   |
| `setLock`                       | The holder file of the pass lock, naming a live process or one that is gone, or no file                                                                                    | Whether a pending request is released; the lock of a process that is gone is taken over                     |
| `crash`                         | The call ends where it takes the pass lock, and the lock of a process that is gone stays                                                                                   | No release record is appended                                                                               |

A pass runs whole in one call of the door, so the lock it holds in the model
between two steps is not compared. The fold keeps the latest request of each
device, and the replay compares that one.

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

In the gate and quiescence rows the coverage can always be read: `gate` and
`look` of the owner's device release a pending request whenever no pass lock is
held, and `relinquish` is always enabled for the owner. The hand-over row has
the coverage that cannot be read (`setUnreadable`), where `release` appends
nothing and the request stays pending. Unlike a held pass lock, this stops no
pass at the gate: the gate of the owner's device and the start of a pass both
let it through with the request pending, where `gate` would have released and
refused. The device is still the owner in every fold, so the safety properties
of the gate row are not touched. Quiescence holds under the condition that the
coverage can be read. Where the stream read tolerates the line (a last line held
back, a torn or a quarantined one), the pass runs and the next window the device
covers restores that condition. Where it does not (a damaged line in the middle,
a record whose body has not arrived), the replay runs no window, and only the
repair or the sync of the file restores it.

The code differs in two places that are no action of the models:

- While the vault is frozen, a store migration holds the machine or the saved
  clock of the device does not read as a clock, neither the gate nor the look
  appends a release or notes a claim, and a pass is refused. This is a look
  that did not take place.
- After a forced take nothing waits for what the previous owner read. A shard
  that the newest admission names and that is not here is a gap of the next
  window, as on any device: the window is not evaluated until the shard
  arrives or the gap has lasted three days. The replay makes that pass, sees
  the gap and no wait, and delivers the shard before the window the trace runs.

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
`tests/core/brain/dream-owner/release-coverage.test.ts`,
`tests/core/brain/dream-owner/stopped-brain.test.ts` and
`tests/core/store/damaged-clock-reads.test.ts`.

## Reproduction

```sh
bun run verify:models --only dream-owner --json
bun tests/verification/dream-owner/traces.ts --check
bun test tests/verification/dream-owner
bun tests/verification/dream-owner/faults.ts
```
