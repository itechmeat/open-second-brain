# Design

## Decision 1: refuse, and name the way out

An append can recover the newest stamp from the shards, or refuse. It refuses, because the shards do not hold everything the clock knew, and an append must not read a whole store. The refusal says what `state-file-safety` says of its files: which file, that nothing was written, and the next step.

Moving the file aside is no safe next step. A missing clock starts from the wall clock, which is the fault itself. So the step is a command.

Observations refuse too. A reader that raises the clock keeps the receive rule, and an observation over a damaged clock would replace the damaged file with a value that hides the loss. The background catch-up of the search index already treats its observation as best effort, and it stays so.

## Decision 2: what the command takes as the floor

`o2b store clock restore` reads every shard of the held partitions and takes the largest of:

1. every stamp of this device's own records, without a bound, because the lost clock had issued them;
2. every stamp of another device's record that the receive rule admits, at most one day ahead of the wall clock;
3. the wall clock;
4. the saved clock, when a process wrote a readable one meanwhile.

A record whose body has not arrived counts, since its stamp is in the line. The scan runs before the lock. Under the lock the file is read again, the damaged one is copied to `<device>.json.damaged-<time>`, and the new one replaces it as every clock is replaced. It is copied, so a stop in between leaves the refusal and never a missing clock. A file that is missing is set as well, for an owner who moved it aside. A file that reads is left as it is, and the command says so.

A clock file that cannot be read, a folder in its place included, is not replaced: the command says to make it readable or to move it aside, and to run again.

The command refuses while a shard, a stream folder or a line cannot be read, or while a shard seen before is gone, because a later stamp may be in it. It names them. `--force` goes on and names them as not counted.

## Decision 3: what the floor cannot cover

The command prints these limits, and the documents repeat them:

1. a record of this device that is on no shard here: in a partition this machine does not hold, or in a shard that was lost;
2. a stamp taken over from another device whose record is no longer here.

After such a loss, a new record can order before the missing one when that one comes back. A stamp that was reserved and never written needs no cover, since no record carries it.

A clock file that is missing, or that reads but is older than it was, for example after a restore of the machine, is not detected. The command can be run after such a restore of the state folder once the file is moved aside.

## Decision 4: errors of callers

`checkpoint` was carried out of a scan by a wrapper; `keep` and the collection hint ran inside the same `try` without one. All functions of the caller now go through the wrapper, in the engine's stream read, in `read/stream-read.ts`, in `read/shards-from.ts` and in `read/viewed-read.ts`, above and below the window's boundary. Failures of a file stay gaps. The best-effort recording of seen shards still catches a failing lock service: it is no function of the read's caller.

A filter that throws on data now stops a read that skipped a shard before, so the filters were read one by one. Two could throw on a verified record: the event type was turned into text, which fails for an object without a usable conversion, and the time of an application was formatted from a stamp that no date can hold. Both now judge the value.

## Decision 5: the model

The append model covers valid stamps. A damaged file is outside it, and the contract tests hold the refusal: no blob, no line and no change of the clock. The transitions and invariants of the model do not change.

## Alternatives not taken

- **Recover inside the append.** It reads the store in a hook's path and hides the loss.
- **Let the owner delete the file.** It is the fault with a manual step before it.
- **Refuse a readable clock that is older than the shards.** It needs a full scan on every append.
