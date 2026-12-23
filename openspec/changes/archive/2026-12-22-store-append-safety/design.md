# Design

## Decision 1: refuse, and name the way out

An append can recover the newest stamp from the shards, or refuse. It refuses, because the shards do not hold everything the clock knew, and an append must not read a whole store. The refusal says what `state-file-safety` says of its files: which file, that nothing was written, and the next step.

Moving the file aside is no safe next step. A missing clock starts from the wall clock, which is the fault itself. So the step is a command.

A read is no reason to refuse. Raising the clock from a read is best effort over a damaged file, in the one function every reader calls: it saves nothing, so the loss is not hidden, and it says once per process what is damaged. No order is lost by it, because nothing is stamped before the clock is restored from the records themselves. A clock file that cannot be read at all stays an error for a read as well, as before.

Two kinds of code depended on a refusal of the read without naming it, and ask for the clock themselves now:

1. A read that writes on the way. The look at the dream owner role hands a pending request over. Over a damaged clock it leaves the request pending, and the status names the cause. A live pass is refused by the gate itself.
2. A pass that writes a file before its record. The view writes a page and then the record of it, and a page without its record would be taken for an edit by a person. The render and topic planning are refused before they begin.

## Decision 2: what the command takes as the floor

`o2b store clock restore` reads every shard of the held partitions and takes the largest of:

1. every stamp of this device's own records that it can have issued, however far ahead of the wall clock: a writer puts a record into the shard of its stamp's month, so a stamp of another month is a damaged one;
2. every stamp of another device's record that the receive rule admits, at most one day ahead of the wall clock, under the same rule of the month;
3. the wall clock;
4. the saved clock, when a process wrote a readable one meanwhile.

A record whose body has not arrived counts, since its stamp is in the line. The scan runs before the lock. Under the lock the file is read again, the damaged one is copied to `<device>.json.damaged-<time>`, and the new one replaces it as every clock is replaced. It is copied, so a stop in between leaves the refusal and never a missing clock. A file that is missing is set as well, for an owner who moved it aside. A file that reads is left as it is, and the command says so.

A clock file that cannot be read, a folder in its place included, is not replaced: the command says to make it readable or to move it aside, and to run again.

A stamp of this device that belongs to another month is treated as a line that cannot be read: the true stamp is not known, so the command refuses, names the shard, the number of records and the month, and `--force` goes on without them. Records of other devices that are left out need no refusal, since the receive rule leaves them out of every append too; they are named with their number and the reason. When the result stands more than a day ahead of the wall clock, the answer says so in days, in text and as `ahead_ms` and `warning`: every new record will carry that date.

The command refuses while a shard, a stream folder or a line cannot be read, or while a shard seen before is gone, because a later stamp may be in it. It names them. `--force` goes on and names them as not counted.

## Decision 3: what the floor cannot cover

The command prints these limits, and the documents repeat them:

1. a record of this device that is on no shard here: in a partition this machine does not hold, or in a shard that was lost;
2. a stamp taken over from another device whose record is no longer here.

After such a loss, a new record can order before the missing one when that one comes back. A stamp that was reserved and never written needs no cover, since no record carries it.

A clock file that is missing, or that reads but is older than it was, for example after a restore of the machine, is not detected. The command can be run after such a restore of the state folder once the file is moved aside.

## Decision 3a: the end of the counter

The text of a stamp takes ten digits of counter. The send rule went past them: the next line and the saved clock carried a stamp no reader accepts, the acknowledged record was invisible, and the clock file counted as damaged from then on. One stamp of another device at the largest counter, within the day the receive rule admits, is enough to bring a device there.

The rule now goes to the next millisecond with counter 0, which orders after every stamp before it. The grammar of the format is not widened, because an earlier release would then refuse the lines of this one. As a last check, the reservation refuses to save or hand out a stamp that does not read back or whose month names no shard. The text of the format in a store is not changed: a reader sees no difference.

A device that already holds such a line has a way out. When the stamp is the only fault of a line, its millisecond is known, and the command takes the next one, without `--force` and without a change of any line. The line stays unreadable, is named by the command, and is found by the doctor as before.

## Decision 4: errors of callers

`checkpoint` was carried out of a scan by a wrapper; `keep` and the collection hint ran inside the same `try` without one. All functions of the caller now go through the wrapper, in the engine's stream read, in `read/stream-read.ts`, in `read/shards-from.ts` and in `read/viewed-read.ts`, above and below the window's boundary. Failures of a file stay gaps. The best-effort recording of seen shards still catches a failing lock service: it is no function of the read's caller.

A filter that throws on data now stops a read that skipped a shard before, so the filters were read one by one. Two could throw on a verified record: the event type was turned into text, which fails for an object without a usable conversion, and the time of an application was formatted from a stamp that no date can hold. Both now judge the value.

## Decision 4a: a freeze whose log entry fails

The marker is written before the log entry, and that order is right: a stop must take hold where the log cannot be written. The command reported the failed entry as a failed freeze, although every write was refused from then on, and the lifting had the same fault in reverse. Both now return the reason beside the result. The commands exit 0, say on the error stream that the entry is missing and why, and carry it as `log_error` under `--json`. The entry is not added later.

## Decision 5: the model

The append model covers valid stamps and has no largest counter. A damaged file is outside it, and the contract tests hold the refusal: no blob, no line and no change of the clock. The transitions and invariants of the model do not change.

## Alternatives not taken

- **Refuse reads too, until the clock is restored.** A status and a search would fail over a file they do not need.
- **Take over a stamp of this device from a shard of another month.** One damaged digit would set the clock a century ahead without a word.
- **Recover inside the append.** It reads the store in a hook's path and hides the loss.
- **Let the owner delete the file.** It is the fault with a manual step before it.
- **Refuse a readable clock that is older than the shards.** It needs a full scan on every append.
