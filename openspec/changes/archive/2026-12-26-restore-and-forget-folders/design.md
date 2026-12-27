# Design

## Decision 1. What counts as an error

Only a retirement by the pass, and only when the brain now holds something the pass had not seen and with which it would not have retired the rule: a use dated not after the retirement or, for a trial, a deadline the owner had moved. The question is answered by the pass itself: its decision is taken again for the time of the retirement, over the uses dated up to then, with the functions it has. When that decision retires the rule again, for whatever reason, the rule stays retired.

| Reason of the retirement | Restored when the decision keeps the rule, and |
|---|---|
| `stale-no-evidence` | a use is dated later than the last one the retirement recorded |
| `expired-unconfirmed` | a use that applied the rule is dated not after the deadline of the trial, or the owner moved the deadline and it now lies after the retirement |

The first row needs the later use because the settings are those of today: a longer window set since would otherwise restore rules the pass judged rightly. The pass sometimes retires without recording a use it counted in the same run, so such a rule can be listed after the window was made longer. The preview names the use, and the owner decides.

Listed as "needs your decision" and never restored here: a rule retired for violations or as outdated, one whose evidence holds a use that says it is outdated, and a trial used only after its deadline. The owner states such a rule again as today. Never listed: a rule the owner retired or rejected, a merged, contradicted or replaced one, and one that was removed.

The uses are read with the reader the pass itself has and are counted for a rule as the pass counts them, private uses included, so both judge the same evidence.

The decision belongs to the pass, so the plan lies in the unit of the pass and only the write in that of the rules, which may not ask the pass.

Rejected: a use after the retirement as a ground. A use of a retired rule says that somebody read an old text, not that the pass was wrong.

## Decision 2. Preview, then the same plan

`o2b brain rules restore [<rule>...]` writes nothing. It prints each rule with its class, the fact that decides it, and a hash over rule, class, retirement and the state that would be written, times of the run left out. `--apply --expect-hash <hash>` computes the plan again and refuses another hash. Without names the plan is every rule of the first class. A named rule that is not in it is refused with its reason.

The rules are written one at a time. Each write looks once more, under the lock of the rule, whether the same retirement still holds, and leaves the rule alone and names it if not; the exit code is then not 0. A run that stopped is finished by a new preview and a new apply. When a part of the store cannot be read, the preview says so and the apply is refused.

On a machine whose memory is not in the brain store the command is refused by name: a retired page there is a moved file, and no record says what it was before.

## Decision 3. What is written

The write holds the state and not the words: the status, the empty fields of the retirement, the tag of a live rule, the start of the confirmation or trial, which is the time of the restore, and the deadline of a trial. A rule that was confirmed returns confirmed. A trial that was used in time returns confirmed as well, because the pass would have confirmed it. A trial whose deadline moved returns to the trial, and its new deadline is the later of the one the owner set and a whole trial from the restore. A rule in quarantine returns to quarantine. The status before comes from the last live record before the first retirement of its present life; when there is none, the rule needs a decision. It goes through the present writer of rule records with these fields only. The owner's authority ends the retirement and is given to that one field, in a record that speaks of the state only, so it is no claim on the rule as a whole: who may remove it later is as before. The other fields of the retirement, the status and the time of the confirmation are written with the authority of the pass, so that a later pass can retire the rule again. Who wrote the words does not change. The partition is that of the rule as it is read, because a record without words does not say that the rule is private. The log gets one event with the id of the rule.

A machine that has not received the restore yet, or runs an older version, can still retire the rule once more. The next preview shows it when the rule was used since.

Rejected: the writer of a whole rule makes the owner the author of words an agent wrote. A mark "do not retire for some time" says what the time of the confirmation already says. The authority of an agent does not end a retirement, by the invariants of the lifecycle.

## Decision 4. The clock of the pass

`planAutoRetires` counts the window from the later of the last use and the confirmation. Before, a use from long ago hid a new confirmation, and the next pass would retire a restored rule after a minute. The same line repairs an owner's repeated confirmation of an old rule. A rule without a new confirmation is judged as before.

## Decision 5. Doctor

One check counts the rules of the first class and names the command. It runs with doctor only and tells a caller below local reach nothing. Without a rule the pass retired it reads and loads nothing more than before.

## Decision 6. A forget is one write

`deleteBySource` builds its removal records together and appends them in steps: first the archived texts nothing else cites, then the signals and the pages of the other folders, then, after a read back, the rules whose signals went. Each step is one append for each partition, the shared one first. At the end it reads back once more and reports what is still there. The builders of these records exist for rules, signals and the pages of the other folders; one that only writes gets a form that returns its records. The order stays with it: a rule goes only when the signals it rests on went, which nobody knows before the signals are gone. The texts go first because a text without a page is found by no later preview, while a page without its text is. A page whose text could not go stays with it. The recovery point, the audit record, the guard for callers below local reach and every printed field stay. Originals and pages that are files are removed one by one as today, and so is everything on a machine without the brain store.

An append that fails leaves a beginning. A record is one line. An entry with a record in both partitions is gone from the shared one first, so nobody reads it there while the private one still holds it, and a repeated forget removes the rest.

## Decision 7. A folder is a scope

`o2b brain forget-source <folder> --folder`. A source belongs to the folder when its path inside the vault lies under it, whatever spelling, link or heading named it. The comparison is that of one source: real place, letter case and separators as the file system has them. The folder need not exist any more. The vault itself, `Brain/`, a folder above or inside it and a path outside the vault are refused.

The trace asks "does this name a source of the scope" where it asked "does this name the source". Everything else of the trace is the same code, so its protections hold:

1. an entry with one source outside the scope stays;
2. a rule stays while a signal of it stays, or while a page of the inbox has the id of its signal, also behind a link. This holds for a retired rule as well, also in the forget of one source: one that rests on its signals alone goes, or `rules restore` could bring its words back. One the owner rejected stays and is named, because its page keeps the rule from being learned again;
3. a page that only links into the folder stays, and so does an entry of any kind that does not state its source and only mentions a file of the folder. The forget of one source removes such an entry when it mentions nothing else; for a folder that is too much on too little;
4. a page reached through a link that leads outside, or one that does not declare its kind, stays;
5. nothing is removed or written in a closed folder, a folder of version control or a folder of keys;
6. of two files with one id neither is taken for the other, and whether a heading is a note of its own is asked of each file;
7. an original is removed only when a removed entry or a row of the manifest names it as its source, never because it lies in the folder, and a kept one is named with its reason. A row, a `source_path` and a `session_ref` name exactly the file they state. The target of a link is read in full first, then up to each `#`; `.md` is added only where it has no file ending. The first file that is there is the source, and what a page or a row states in full is preferred. A source that is itself a link is kept together with the file it leads to, because its removal would leave the text; the file goes when it is named by its own path too. A source that cannot be read, and one whose entry could not be removed, stays and is named. A link read only up to a `#` takes no file while another one there carries the longer name with an ending: `[[Report #3]]` can be a part of `Report.md` or the file `Report #3.pdf`. Such a name, and one that leads to no file, is given in the answer with the files it can be, and no file is removed on a guess. The forget of one source asks the same function;
8. a rule of the permissions that keeps a source from being removed is asked for each source;
9. a row of the manifest stays when the removal of its own entries failed, and the others go;
10. below local reach the whole call is refused when it would touch what the caller may not see.

What stays is listed with its reason and counted. A bare name in a link never counts for a folder: after a namesake was deleted it can point at the wrong file. A folder whose first part reads like the address of a site is refused, because a source on that site would be taken for a file in it.

## Decision 8. Two steps

The preview writes nothing. It prints the counts for each kind, what stays and why, and a hash over the folder, the kind and id of each entry to remove with its records or its bytes, the rows of the manifest, the originals with the hashes of their contents, the archived texts that go, and the choice of `--include-originals`. Times and the order of a list are not part of it. `--confirm` needs `--expect-hash`. It traces again right before the write and refuses another hash, so an entry that arrived in between is never removed unseen. Between that trace and the write only the listed ids are removed. The archived text of a source goes when no page cites it once the entries are gone, in an append of its own before the pages, so that a stop in between leaves a page the next preview names and no text it cannot name; whether another page cites it is asked again as the records are built. Where pages are files it goes right before the last page that cites it. One that another page cites stays and is named with that page, one that may be cited by a part of the brain that could not be read stays with that reason, and command and tool name both. The confirmed forget of one source, by command and by tool, does the same. After the write the trace runs once more; what it finds is reported and the exit code is not 0.

The scope of a folder is confirmed only when every part of the store could be read. The output says that the words stay in the files of the store until they are compacted, that the recovery point holds no store records, and that entries which arrive later from another machine are found by the next preview.

There is no job, no progress and no lock on the folder. The removal is a few appends within a second or two, a crash leaves whole entries, and the next preview shows exactly the rest. A lock would not be seen by another machine.

## Decision 9. Whose commands

`brain rules restore` is the owner's with `--apply`, `brain forget-source` with `--folder` and `--confirm` together. Their previews, and the forget of one source, stay open to agents. The folder is an operand and `--folder` a flag without a value, because the table reads such a flag. For the restore the flag `--apply` is listed with its row alone, since other commands give a flag of that name a value. Every flag of both commands that takes no value joins the list the table knows, so that no order of the words hides a command from it. The tool `brain_delete_by_source` takes one source as before.

## Decision 10. The administrator writes for the owner

When the administrator runs a command on another user's brain, a file or folder the store creates is given to the owner of the store, or of the store's folder on this machine. This covers what the store itself makes, its folders for this machine included; a view or a page another part writes is not covered. The folder it lies in does not decide, since an earlier version may have left that to the administrator. A new file is given through its open handle; a file of the log is first tried as a new one, so an existing one is never given. New folders are made and given one level at a time. A new folder is opened without following a link and given through that handle, and only when it is the folder just made: the administrator's, empty, and born since the folder above it last changed, both by the clock of the file system. Where the file system keeps no time of birth, the other conditions decide. When one of them does not hold, the folder stays as it is. Before every gift the real place of the open file or folder is asked for, and it is given only inside the real folder served, so nothing a link that stands on the way carries out of it changes hands; it is written there as before and stays the administrator's. The place is asked by the path, whose folders are the owner's, so for the administrator many asks in a row must give the same answer. An owner who swaps a folder for a link in step with every one of them would still pass and get a new file made elsewhere under a name the store chose; that is a limit. Linux alone can name the place of an open file in one step, through a list of the process's open files. It is not used: the scanner of a plugin host counts any read of that list as high risk, so the documented install would ask every user to confirm it. Making the files as their owner in the first place would close the gap and need no such question. A blob, which is made under another name, is given once it stands at its own. The bytes of a damaged clock are kept beside the new one and stay the administrator's, because the name they are read from can be a link the owner made; a store that is moved is read without following one. Nothing that existed is given to anybody. The folders above the marker of the freeze stay the administrator's as before, so that only the administrator lifts such a freeze. An ordinary user's write changes nothing. Windows has no such owner and is left alone.

A refusal during a freeze names the freeze also when the record of the refusal cannot be written.

Rejected: acting under the owner's identity for the time of the write changes the state of the whole process.

## Decision 11. Deletion and links at a remote reader's reach

Below local reach a note that holds a private part is not deleted, neither in the plan nor in the write, as its text cannot be replaced there. A derived page with such a part is left out of the pages deleted with a note. The removal by source refuses in the same way when an original or a derived page holds such a part. A hidden note and a missing one keep their one answer.

A page is judged by its own path and by the path of the file it leads to. This holds for the compiled digests, the lists over the vault, the log and the records of the store, for a reader and for text sent to a model on another machine. The readers that ask the store for the entry behind a path ask for both paths as well, so a private entry is not judged by what a leftover file says. Where `Brain` is itself a link to another folder of the vault, a file there is judged by its path under `Brain/`. The real path is asked for only when the reach or the receiver makes it matter.

## Privacy and reach

1. The names, counts and hashes of both previews are those of the owner's machine. Below local reach the guard of the cleanup answers, and a hash is not given.
2. The audit record of a purge holds the folder, the counts and the hash, and no word of what was removed. It is private when a removed entry was private: one of the private partition or, where pages are files, a page marked private. Originals and rows of the manifest do not decide this.
3. The event of a restored private rule is private.
4. No secret is read or written.

## Load and cost

| Place | Change |
|---|---|
| Session start and hooks | no file added. The guard of the owner's commands reads two more rows of a table it loads already |
| Doctor | reads the uses of retired rules only when there is one the pass retired |
| Nightly pass | one comparison |
| The other subcommands of `rules` | nothing: the restore is loaded by its own subcommand only |
| `forget-source` | at most three appends for each partition instead of one for each entry |
| Remote reads | one look at the real path of a page |

The pins of loaded files stay.

## Modules

| Change | Unit | Door | Load points |
|---|---|---|---|
| `src/core/dream/restore-plan.ts` (new: classes, plan, hash) | `core/dream` | its door, on demand | `rules restore`, doctor when the pass retired a rule |
| `src/core/rules/restore.ts` (new: the write) | `core/rules` | its group in `src/core/rules/open.ts`, on demand | `rules restore` |
| `src/core/dream/dream-plan-retires.ts` | `core/dream` | none | the pass |
| `src/core/sources/source-scope.ts` (new) | `core/sources` | none, used by the cleanup | the cleanup |
| `src/core/sources/source-cleanup.ts`, `source-cleanup-reach.ts` | `core/sources` | unchanged | `forget-source`, its tool, the note deletion |
| a check in `src/core/brain/doctor/` | `core/brain/doctor` | unchanged | doctor |
| the file writers of the store | `core/store`, `core/store-engine` | unchanged | every write |

New writers of records at the owner's authority get their row in the census of that authority, new removals of files theirs in the census of destructive places. Regenerated: the command line snapshots, the feature index, the package list, the boundary lists, the OpenClaw bundle, the pages of the modules.

## Verification

| Sentence | Level | Pair | Fault | Check |
|---|---|---|---|---|
| A restore brings a rule back only while the retirement that was previewed holds, and never one the owner retired | protocol, model first | restore against another writer that retires, rejects or uses the rule | an old hash is accepted | `verification/rule-lifecycle`, row `restoreMatches`, control, witness, traces, replay; the restore is an owner's write in `retiredStays`, `ownerWins`, `stateAsOne` |
| The pass does not retire a restored rule before a whole window without use | law | restore against the pass | the clock counts from the old use | a property over uses, confirmations, trials and pass times that runs the whole decision of the pass |
| Nothing is removed before a confirmation, nothing the confirmed preview did not hold, and after a crash a new preview holds exactly the rest | protocol, model first | confirm against a write into the scope | the second trace is left out | `verification/source-purge`, row `purgeMatches`, control, witness, traces, replay |
| An entry is removed exactly when it states its sources and all of them lie in the scope | law | none | one source in the scope is enough | a property over generated entries, folders and spellings against a plain model |
| A restored rule is one the pass would have kept with the uses it holds now | law | none | the later use is not asked for | a property that compares the class with a run of the pass at the time of the retirement |
| The batch removes and reports what the single removals did | law | none | one partition is skipped | a property that compares both on generated stores |
| Files the administrator creates are the owner's | example | the owner swaps the folder for a link | the gift by path | a unit test with a stand-in for the calls on the handle, and a run on a scratch brain with real rights |
| The rest: classes of retirement, refusals, whose commands, who the words belong to | example | none | a red run before the change | the tests named in the tasks |

## Platforms

Case and separators of a folder are compared as one source is compared today, on Windows and macOS as well. The gift of files is for POSIX systems and its tests are skipped on Windows. No test needs the administrator; the real run is done by hand on a scratch brain.

## Left out

1. A purge by project, topic, session or agent: notes, topics, sessions and board cards have no removal record, and new kinds change the format of the store.
2. "Never take this folder again".
3. Erasing the bytes from the store's files and from backups.
4. Restoring signals and log records.
