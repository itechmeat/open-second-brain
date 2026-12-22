# Design

## Decision 1. The mode belongs to the shared writer, the link to the caller

`atomicWriteFileSync` took mode 0644 when its caller named none, so each of its callers had the fault. Keeping the mode of an existing file there corrects all of them at once and leaves no caller to forget.

Following a link is a choice of the caller (`followLink`). A page of the vault that links out of it must not carry a write there, and the managed blocks of rules files and of the vault's `.gitignore` refuse a link by name. The files of other programs and the machine configuration follow it. A managed file of an upgrade follows it while the link stays inside `Brain/`; a link to another place of the vault is replaced by the file, and the plan refuses one that leads out of the vault.

## Decision 2. Order of the steps on a temporary file

The temporary file is opened with mode 0600, filled, given the owner and the group of the original, then its mode, flushed and renamed. When the group cannot be kept its rights are dropped, since under another group they would admit other people. Members of the lost group count as others from then on, so others keep no right that group did not have. A refused step leaves the file narrower than the original, never wider.

An access list, extended attributes and a second hard link of the original are not carried over; they were lost before as well. An access list is not visible to the program: the group bits it reads there are the mask of the list, and the group receives them. This is a known limit.

## Decision 3. Links

- A chain is followed to its end wherever that is, outside the home folder included, as any program that opens the file does.
- A link to an absent file creates that file, private.
- A link into an absent folder is refused. The folder may be on a disk that is not mounted.

## Decision 4. Windows

A mode there says only "read-only", and a new file takes the access list of its folder, as before. The mode is therefore neither read nor set. A private list on the file alone, narrower than that of its folder, is not kept by a rename. Links are followed on Windows as elsewhere.

## Decision 5. The store says what was read

One watermark cannot describe a partly read range of a history with merges: moved to the last commit read on one branch, it puts the other branch back into the range, and two long branches can alternate for ever. So the watermark moves only when nothing of its range is left, to the head. A commit git gives in a form that cannot be parsed is named in the warning and is not counted as left: it would be unread again on every run and hold the watermark for ever. It takes no place in the bound either, on a first run as on a later one. Until then the next run takes the same range without the commits the store holds. Each run stores at least one more, so the runs end. An interrupted run needs no record of its own.

A run stays bounded by `--max-count`, as its documentation says, and reports the rest in `warning` and `remaining_commits`.

## Decision 6. Commits passed over earlier

An incremental run lists the names and parents of the whole history, which reads no commit, and takes each commit that is missing from the store although one of its ancestors is there. The part a bounded first run leaves out has no stored ancestor, so it stays out.

One case is not recognised: a branch that forked before the stored part and was merged inside a skipped range has no stored ancestor. A run with an explicit `--max-count` that reaches back far enough reads it: after such a run the store holds the newest N commits of the history, and only the reads those did not need go to older unread ones. A user who names a bound asks for that many recent commits, so they must not have to wait behind a long backlog; nothing is lost by the order, since the watermark stays while any commit of the range is left. That also makes the existing advice to repeat a bounded first run with a larger bound true; before, the repeated run was incremental and read nothing.

Commits read late are appended after newer ones. The store keeps its order of appends, and the digest shows its recent commits by their time.

## Decision 7. The look at the whole history is skipped when it is proven empty

Listing the whole history costs about 3 ms for each 1000 commits. A run that finds no commit missing above a stored one writes a digest into its state: of the names of all stored commits and of the replacement refs. While that digest still fits, every commit of the head lies below the watermark, where nothing is missing, or in the range after it, so the run lists the range alone. This also holds for merges and for a rewritten history, and a run that leaves a part of its range keeps the proof.

Any other state makes a run look at everything again: records that came by a sync or are gone, a state file of an earlier version, a commit that could not be parsed, a shallow clone, a grafts file, an explicit bound. The look holds one name per commit and parent in memory, about 100 MB for a million commits. It has no limit, because a limit would make the ingest of such a repository fail or lose its promise.

## Decision 8. Other places that were compared

Writers of files that belong to others: the generic snippet is written in place and keeps mode and link; the bundled plugin, hook and sidecar files are the product's own; backups beside a host file were private already; the configuration writer of the Hermes plugin keeps mode and link already.

Readers with a mark: the search index and the store shards move their mark to the last byte read; a tail over its ceiling is refused with the mark unmoved; the session logs of the board are offered in consecutive ranges; the Telegram offset follows each handled update and the catch-up mark follows a delivered reply; the skill proposals read every record past their mark. The catch-up of the shared log shows its newest lines, moves on and says how many older ones it did not show; the lines stay in the log.
