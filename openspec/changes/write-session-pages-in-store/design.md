# Design

## Decision 1. Write the page, do not refuse the session

Every reader of these lanes, the list of sources among them, already reads the store, and the writer they pair with exists. The session itself is kept in the store too. A refusal would take the feature away from every machine on the store without a reason.

## Decision 2. All lanes, not only the sources

The commit is one function for every lane and for the note of a panel, so the fault and the repair cover them all.

## Decision 3. A file at the target

A file at a path the store has never held is the only copy of its page until the import of late writes takes it in. It decides as it did: a `create` is refused, a `merge` takes its text in, and the commit is written into the file.

Until the change `import-keeps-later-text` an import put the file's text over whatever the store held by then, and a machine of an earlier release still does. An entry written beside the file would be replaced there by the old text. Written into the file, the committed page is what the import brings into the store. The answer says that the page waits for that import. Once it is there, every later commit goes into the store and the file stays as it is.

The same holds where the store knows only the removal of the page and the file was never taken in: such a machine would put the file over the removal and over the new page. Whether the file was taken in is told by the versions the store holds of the page. A page a person removed is not brought back by an import, so there the commit goes into the store.

The import brings a removed page back only from a file written after the removal. A session reads such a file the same way: written after the removal it is the page, which a `create` refuses and a `merge` adds to, and an older one holds nothing. Without that a second `create` would replace the page the first one had just put into the file. The time of the removal is the one the import takes, that of the machine that made it. Both take it from one function (`removalStandsUntil`), together with its exceptions: an earlier version an import left aside does not count, and a removal on a machine that still kept its pages in files stands over no file. Where a person made that removal, only a file a person wrote is the page: the import takes in any other one below the removal.

The import passes over a file whose text it took in before, and an agent's text does not win over a person's removal. A page that is created or replaced with such a text goes into the store, since from the file it would never come back.

What stands at the target is judged once, under the lock of the page, right before the write. The text of the file is read before its time, so a save in between is seen as a change of the text. A file that cannot be read, or one beside a store that cannot be read in full, may be history or the only copy, so nothing is written until that is known. A line this machine gave up leaves nothing open, as it holds back no import.

The store keeps a private page private whatever a new text says. Of a page still in its file only the file can say so, by its mark or by what it holds, so a text that replaces it gets the mark. A link to a private page does not stand in for the mark, although the judge of a record counts it: the page it names can be opened before the import, and a link of the page to itself loses its meaning with the very write that takes the mark away. A private region in the new text does stand in for it where the file had no mark, because the import keeps such a page private and until then its open part stays readable.

## Decision 4. Names the store cannot hold

The refusal asks the rule every record is held to, so a name with a line break, one that is too long or one that looks like a drive is refused like a lane folder in another letter case. So is the name a sync tool gives a conflict copy: the import leaves such files out, and a page under that name would wait for ever.
