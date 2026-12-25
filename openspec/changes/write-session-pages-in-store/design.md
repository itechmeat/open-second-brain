# Design

## Decision 1. Write the page, do not refuse the session

Every reader of these lanes, the list of sources among them, already reads the store, and the writer they pair with exists. The session itself is kept in the store too. A refusal would take the feature away from every machine on the store without a reason.

## Decision 2. All lanes, not only the sources

The commit is one function for every lane and for the note of a panel, so the fault and the repair cover them all.

## Decision 3. A file at the target

A file at a path the store has never held is the only copy of its page until the import of late writes takes it in. It decides as it did: a `create` is refused, a `merge` takes its text in, and the commit is written into the file.

The import gives a file the time of the import, so it puts the file's text over whatever the store holds by then. An entry written beside the file would be replaced by the old text at the next import. Written into the file, the committed page is what the import brings into the store. The answer says that the page waits for that import. Once it is there, every later commit goes into the store and the file stays as it is.

One loss stays: a file that comes to the path of a page the store holds already, for example with an old folder that returns, replaces the text of the page at the next import, also a newer one a session wrote. No commit prevents it, because the file is not there yet when the page is written. The order of an import is a question of its own.

The same holds where the store knows only the removal of the page and the file was never taken in: the import would put the file over the removal and over the new page. Whether the file was taken in is told by the versions the store holds of the page. A page a person removed is not brought back by an import, so there the commit goes into the store.

The store keeps a private page private whatever a new text says. Of a page still in its file only the file can say so, by its mark or by what it holds, so a text that replaces it gets the mark. A link to a private page does not stand in for the mark, although the judge of a record counts it: the page it names can be opened before the import, and a link of the page to itself loses its meaning with the very write that takes the mark away. A private region in the new text does stand in for it where the file had no mark, because the import keeps such a page private and until then its open part stays readable.

## Decision 4. Names the store cannot hold

The refusal asks the rule every record is held to, so a name with a line break, one that is too long or one that looks like a drive is refused like a lane folder in another letter case. So is the name a sync tool gives a conflict copy: the import leaves such files out, and a page under that name would wait for ever.
