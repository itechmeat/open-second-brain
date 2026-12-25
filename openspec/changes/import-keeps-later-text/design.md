# Design

## Decision 1. Import it below, do not leave it out

An item that is left out has to be judged again at every import, stays outside the store when the old files leave the vault, and a check of the import counts it as missing. Imported with its mark, it is taken in once like every other item, a later machine skips it, and its text is kept.

The weakest authority puts it below. Every release reads that order, so a machine of an earlier release shows the same page. A new field that says "an earlier version" would have to be read by every fold, and an earlier release would ignore it. The own authority of the item stands beside it in `acted_by`.

## Decision 2. What counts as later

A record has the time it was written, a file its modification time.

- What stands in the store was itself imported: nothing changes. Its time is that of an import and says nothing of the text.
- A text of a page the store never took from a file stands, whatever the time of the file. The file is no edit of that page, and some sync tools give a file the time of its arrival.
- A text of a page the store took from a file before stands unless the file was edited after it.
- A removal by a person stands. A removal by an agent stands unless the file was written after it.
- After a rollback the files hold what the store held, so from there on the times decide again.

A text counts from the record that brought it. A later record that repeats it, as a change of the state of a rule does, says nothing new, and the state fields of a rule are no text.

A removal that a machine on the old layout recorded beside its files does not count: there the files say what exists.

## Decision 3. Where it is judged

At the batch that writes the items, from the records of the keys of that batch only, so an import still never holds the store. The keys that have a text written in the store are read once, at the first batch that has a page.

## Known limits

- A machine that imports a file before the later text of another machine has arrived cannot know of it, and the file then stands.
- For a page the store took from a file, a sync tool that gives files a new time can make an old edit look later.
