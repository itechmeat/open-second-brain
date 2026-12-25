# Design

## Decision 1. Import it below, do not leave it out

An item that is left out has to be judged again at every import, stays outside the store when the old files leave the vault, and a check of the import counts it as missing. Imported with its mark, it is taken in once like every other item, a later machine skips it, and its text is kept.

The weakest authority puts it below. Every release reads that order, so a machine of an earlier release shows the same page. A new field that says "an earlier version" would have to be read by every fold, and an earlier release would ignore it. The own authority of the item stands beside it in `acted_by`.

## Decision 2. What counts as later

A record has the time it was written, a file its modification time.

- What stands in the store was itself imported: its time is that of an import and says nothing of the text, so a file of the same standing is imported as the current text.
- A text of a page the store never took from a file stands, whatever the time of the file. The file is no edit of that page, and some sync tools give a file the time of its arrival.
- A text of a page the store took from a file before stands unless the file was edited after it.
- A text of a page or the pinned context that a person wrote, in the store or in a file that was imported, stands over a file that does not say a person wrote it, whatever the time of the file: the file would lose to it in every reader. Judged so, the file is named, kept aside by a rollback, and its privacy counts. Words of a rule that a person wrote stand the same way, field by field, and the file is named.
- A removal by a person stands. A removal by an agent stands unless the file was written after it.
- After a rollback the files hold what the store held, so from there on the times decide again between two texts. A removal is not affected by a rollback: the removed page was in no file it wrote.

The time of a record is the one of the machine that wrote it. Its clock stamp can be later: a record is stamped after every record its machine holds, and one machine with a wrong clock lifts the stamps of all others by up to 24 hours. A later edit of the file would then lose. The id of a record carries a time too, and every release writes there the time of the stamp and none reads it, so it now carries the machine's own time where the stamp is ahead of it. No field is new, earlier releases read the same record, and the smaller of the two times is the right one in the records of both. A machine whose clock is behind would by the same rule write too early: its text still counts as later than what it replaced, so an old file does not win over it.

A text counts from the record that brought it. A later record that repeats it says nothing new. A file that was itself kept as an earlier version is not where the page comes from, so it changes nothing for the next file.

A removal that a machine recorded beside its files does not count: there the files say what exists. That has to be certain. A machine knows its own switch. Of another machine the record of its switch may still be on its way, so only a switch recorded after the removal proves that it worked beside its files then. In every other case the removal stands: a page that stays removed is still in its file and in the store, and a page that comes back undoes what a person did.

A page that was born in the store, and whose file a person edits later on a machine that still works from files, keeps the text of the store. The newest text would be the better answer, and it cannot be told without a guess. The time of a file can be the time of its arrival, and `origin_channel: cli` in it says that a person decided the page once, not that this edit is later or theirs. An editor writes no such mark. The report names the file, so its text is not lost without a word.

## Decision 3. Where it is judged

At the batch that writes the items, from the records of the keys of that batch only, so an import still never holds the store. Before each batch the lines that arrived since the last one are read, from where the last read of the shard ended, so a page written while a long import runs is found.

## Decision 4. A rule is judged by its fields

What a field of a rule stands at is judged like the text of a page: whether the rule comes from a file is asked once for the whole rule, so a field an agent or a person added in the store does not make the rule one that was born there.

- The store holds later words: the file is an earlier version. It brings no field the store does not have of the rule, because such a field would have no rival there and would take effect, an old date of expiry for one.
- The store holds the same or older words and a later state (confirmed, retired, in quarantine): the words of the file are imported and its state is left out, all fields of it, because they make sense only together. The file is named.
- Only counts and dates are later in the store: they stay, and nothing is named.

Both leave fields out and add none, so an earlier release reads the same rule.

## Decision 5. A text that has not arrived

A large text lies in a file of its own beside the line that names it, and sync can bring the line first. The line then tells that a page, a rule or the pinned context was written, not which one. An import that went on would put the file over a text nobody can see yet. What happens depends on what the store knows of the item:

- A page the store holds nothing of is imported at once, at the weakest authority. It can be read, and nothing is at risk: if the missing text is of this page, it wins as soon as it is here. The next import then names the file, or, when the missing text was of another page, ends the matter. A later edit of the file is imported like any other. While a private text is missing, nothing an import takes in is judged to be open, as before, so such a page goes into the private part.
- Every other page, every rule and the pinned context stay out of the store. `waiting_for_store` and the report name the files, and the next import decides.

One lost text would hold all of these up for ever. So the report names the shard and the place of each line, and the command that gives the record up on this machine, `o2b store shard quarantine`, which takes a line seven days old or more. A line that was given up holds back no import of a machine that works from the store. The removal of the old files still needs `--force` beside it, and a rollback stays refused, because both count the text as one this machine has not seen. A machine that still works from files does not migrate at all while a text of the store is missing, given up or not: it could not prove its import complete.

A shard that cannot be read, or a folder of shards that cannot be listed, says nothing of what it holds, so it holds up all three kinds until it can be read.

The last line of a shard can itself be cut off while sync still writes the shard of another machine. Not even its kind is known, so it holds up all three kinds. Only for an hour after the shard last changed on this machine, by its own clock: a line that stays cut off is damage, which doctor reports. The removal of the old files from the vault waits too: also when the files are in the archive by the time such a line arrives, in which case they go back into the vault. A forced removal archives them and names them. A removal that is refused says so without their names or number, because its reason is also shown at the start of a session; the command a person runs prints the names beside it. A machine that has such files does not change to the store meanwhile: its migration waits and names them, as one that waits for the records of the first machine does. One that runs by itself tries again at the next start and records no failure. What it could import is in the store by then. While a text is still missing, a further run says so before it takes its backups, because it could do no more than the one before.

## Decision 6. Private stays private

Where the store holds the page as private, or held it so until it was removed for good, its file is imported as private, whatever the file says of itself. The report names an open file whose text became the current one of a private page (`kept_private`), since its owner may have taken the mark away on purpose. A page an agent removed and a later file brings back is a new page, which its own marks decide.

The other way round the file decides too. When a file whose own mark or private region makes it private is set aside, the open page of the store moves into the private part: the same text, now with the mark, and its removal in the shared part, as a write that makes a page private records it. The mark is needed for a rollback, which writes the page into a file. The file is named as older. Privacy wins over the question which text is later, so this holds also for a file that was made private before the text of the store was written: whoever wrote that text did not know of the mark. It holds for pages. The words of a rule are not moved. While a text of the store is missing, every file counts as private; that alone moves no page.

The removal carries the earlier stamp, so the text stands after it, but the private text is written first. A stop between the two writes then takes no page away and shows nobody more than before. The next import finds the page private and its open text still in the shared part, and writes the removal and the text once more.

## Decision 7. A page created beside a file that waits

A page created where an agent's removal left a file is written into that file and waits for the import, which compares the time of the file with that of the removal. The removal may come from a machine whose clock is ahead, so the file gets a time after the removal when it would lie before it. The difference is two seconds, the coarsest step in which a file system keeps a time.

## Decision 8. Who is told the names

A file that says what the store says is not named: there is no text to look at. For a rule, its dates and counts are not looked at.

The names are written down on this machine before the records of their batch. An import that goes on after a stop reports the files of both parts.

Nobody reads the result of an import or a migration that ran by itself. So the list, and that of the files kept private, ends only with a run a person started, which names the files once: `o2b brain migrate-store`, a removal of the old files, which names the ones it archives, or a rollback, whose report names the folder it copies them to, the files that wait among them. A rollback copies the files a run has named before as well, also those of a rule of which only a part is older. A removal that runs by itself names none: the text of each such file is in the store as an earlier version, and the file is in the archive it names. Until then doctor names the older ones, as advice with that command, and the files that wait for a text of the store; it does not name the files kept private, whose text is the current one. A name also ends when its file is taken in again, which judges it anew, and when the file is gone: neither has an older text to look at any more. A reader below local reach is told neither the files nor their number. The start of a session says nothing new.

## Known limits

- The time of a record comes from the clock of its machine and the time of a file from another. Where the clocks differ, two changes that lie closer together than the difference can be taken in the wrong order. A page that a machine with a clock ahead wrote or removed itself stands over every file edited before the time that clock showed. The reach is 24 hours at most for the machines beside it, because no machine follows a stamp further ahead; the report names each such file. A record an earlier release wrote has the lifted time in its id.
- An item is imported once. Saving a file again with the content that was kept as an earlier version changes nothing; the text has to be written into the page. The report says so.
- A machine that imports a file before the later text of another machine has arrived cannot know of it, and the file then stands.
- A text written in the moment between the look at the store and the write of the batch is not seen.
- For a page the store took from a file, a sync tool that gives files a new time can make an old edit look later.
- A page moves into the private part in two writes. After a stop between them the page is private on this machine, and a machine without the private part still reads the open text, as it did before. The next import ends the move. If the file is gone by then, nothing ends it.
- While a text is missing, a rule and the pinned context wait even when the store holds nothing of them.
