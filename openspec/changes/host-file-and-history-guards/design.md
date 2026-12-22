# Design

## Decision 1. The mode belongs to the shared writer, the link to the caller

`atomicWriteFileSync` took mode 0644 when its caller named none, so each of its callers had the fault. Keeping the mode of an existing file there corrects all of them at once and leaves no caller to forget.

Following a link is a choice of the caller (`followLink`). A page of the vault that links out of it must not carry a write there, and the managed blocks of rules files and of the vault's `.gitignore` refuse a link by name. The files of other programs, the machine configuration and the two managed files of an upgrade follow it. The upgrade plan already refuses a managed file that links out of the vault.

## Decision 2. Order of the steps on a temporary file

The temporary file is opened with mode 0600, filled, given the owner and the group of the original, then its mode, flushed and renamed. When the group cannot be kept its rights are dropped, since under another group they would admit other people. A refused step leaves the file narrower than the original, never wider.

An access list, extended attributes and a second hard link of the original are not carried over; they were lost before as well.

## Decision 3. Links

- A chain is followed to its end wherever that is, outside the home folder included, as any program that opens the file does.
- A link to an absent file creates that file, private.
- A link into an absent folder is refused. The folder may be on a disk that is not mounted.

## Decision 4. Windows

A mode there says only "read-only", and a new file takes the access list of its folder, as before. The mode is therefore neither read nor set. A private list on the file alone, narrower than that of its folder, is not kept by a rename. Links are followed on Windows as elsewhere.

## Decision 5. The store says what was read

One watermark cannot describe a partly read range of a history with merges: moved to the last commit read on one branch, it puts the other branch back into the range, and two long branches can alternate for ever. So the watermark moves only when nothing of its range is left, to the head. Until then the next run takes the same range without the commits the store holds. Each run stores at least one more, so the runs end. An interrupted run needs no record of its own.

A run stays bounded by `--max-count`, as its documentation says, and reports the rest in `warning` and `remaining_commits`.

## Decision 6. Commits passed over earlier

Every incremental run lists the names and parents of the whole history, which reads no commit, and takes each commit that is missing from the store although one of its ancestors is there. The part a bounded first run leaves out has no stored ancestor, so it stays out.

One case is not recognised: a branch that forked before the stored part and was merged inside a skipped range has no stored ancestor. A run with an explicit `--max-count` that reaches back far enough reads it: such a run takes the newest N commits that are missing. That also makes the existing advice to repeat a bounded first run with a larger bound true; before, the repeated run was incremental and read nothing.

## Decision 7. Other places that were compared

Writers of files that belong to others: the generic snippet is written in place and keeps mode and link; the bundled plugin, hook and sidecar files are the product's own; backups beside a host file were private already; the configuration writer of the Hermes plugin keeps mode and link already.

Readers with a mark: the search index and the store shards move their mark to the last byte read; a tail over its ceiling is refused with the mark unmoved; the session logs of the board are offered in consecutive ranges; the Telegram offset follows each handled update and the catch-up mark follows a delivered reply; the skill proposals read every record past their mark. The catch-up of the shared log shows its newest lines, moves on and says how many older ones it did not show; the lines stay in the log.
