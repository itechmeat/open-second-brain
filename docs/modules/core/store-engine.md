# Module `core/store-engine`

The portable storage engine of Open Second Brain: the one door through which a caller opens, reads and (from the second part of the change `store-door` on) writes a brain store, given every store, state location, device and time input explicitly. The format it keeps is [FORMAT.md](../../../src/core/store/FORMAT.md); the declaration is `src/core/store-engine/module.json`; what the old directory still holds is listed in [module-store-remainder.md](../../module-store-remainder.md).

## State

- Per handle, in a private field: the store root it opened (after one followed relocation), the store id, the private copy of the held partitions, the stores state directory, the resource object it reads with, its prefix trust mode, its clock, and whether it is closed.
- Per resource object (`createStoreResources()`): the volatile receive floors, keyed by resolved root, store id and stores state directory; the verified-prefix memory, persistent entries apart from `once` entries; the counters of that memory.
- On disk, device-local and only when a caller chose `persistent` trust and flushed: the verified-prefix memory file of each store under the stores state directory. Nothing is kept at module scope but immutable constants.

## Promises

1. **Only initialisation creates identities.** Inspection and the read-only open create, refresh, record and bind nothing, and refuse a relative or unnormalised location before any disk access or working-directory lookup ([refusals](../../../tests/contract/store-door/refusals.test.ts), [held partitions](../../../tests/contract/store-door/held-partitions.test.ts)). Initialisation and the writable open come with Part 2.
2. **Held partitions and target identity constrain access.** A partition this machine held and lost refuses the open for that machine only; one relocation is followed, an unreadable marker, a replaced destination and a second move are refused; a reserved vault folder that is a link is refused; every handle read of a partition the handle does not hold throws `PartitionUnavailableError` before any disk access; a root the open refuses is still read by path, unchanged ([held partitions](../../../tests/contract/store-door/held-partitions.test.ts), [refusals](../../../tests/contract/store-door/refusals.test.ts)).
3. **An append belongs to its device and partition.** Part 2.
4. **Acknowledged sends survive restart and order after admissible reads.** Part 2 for the door; the receive half is held in Part 1: a read raises the floor of its store in its resource object before it hands a record on, and the legacy reader does the same for the legacy writer ([resources](../../../tests/contract/store-door/resources.test.ts)).
5. **Reads distinguish verified data from gaps and converge in preparation.** Torn, damaged, newer and foreign lines, pending tails and blobs, quarantine marks, offsets and limits are reported as such; listing is in code-unit order across peers and compactions; `prepareRecords` gives one result for every delivery order ([reads](../../../tests/contract/store-door/reads.test.ts), [parity](../../../tests/contract/store-door/parity.test.ts)).
6. **Handles isolate state and release resources.** Two stores and a decoy default in one process keep their records, floors and prefix memories apart; trust modes stay apart within one resource object; a read-only handle never writes; close is idempotent and ends every later operation with `StoreClosedError` while a sibling goes on; the legacy files share the legacy default resource object ([resources](../../../tests/contract/store-door/resources.test.ts)).

Every door error class is the one constructor the legacy files re-export ([errors](../../../tests/contract/store-door/errors.test.ts)); the door exports exactly its surface ([surface](../../../tests/contract/store-door/surface.test.ts)); nothing outside imports a private engine file ([reach](../../../tests/contract/store-door/reach.test.ts)).

## Protocol verification

The store append protocol is modelled in [verification/store-append](../../../verification/store-append/): the five invariants `unheldBatch`, `restartStamps`, `concurrentStamps` (under the clock-lock assumption of `decisions.md`), `replyOrder` and `pendingBody`, each with its control and its witness at the same bound, run in `bun run verify:models`; their kept traces re-derive from `traces/manifest.json` ([trace tests](../../../tests/verification/store-append/)). They stand at status `modelled`.

Tier 2 asks for conformance of the code with the model, generated properties and seeded faults. They come with Part 2, together with the write side they check, and raise the invariants to `conformant` and `gated`; until then the T3 exception below holds.

## Time and the racy window

Protocol times come from the context. The verified-prefix memory alone reads the wall clock, because it compares a file's own times with the moment it was read; a frozen test clock there would make the stamp rule unsound.

## Exceptions

- T3 conformance, generated properties and seeded faults of the store append protocol, Part 1 of `store-door`: until Part 2 of `store-door` merges
