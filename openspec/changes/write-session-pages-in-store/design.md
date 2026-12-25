# Design

## Decision 1. Write the page, do not refuse the session

Every reader of these lanes, the list of sources among them, already reads the store, and the writer they pair with exists. The session itself is kept in the store too. A refusal would take the feature away from every machine on the store without a reason.

## Decision 2. All lanes, not only the sources

The commit is one function for every lane and for the note of a panel, so the fault and the repair cover them all.

## Decision 3. A file at the target

A file at a path the store has never held is the only copy of its page until the import of late writes takes it in. It decides as it did: a `create` is refused, a `merge` takes its text in, and the commit is written into the file.

The import gives a file the time of the import, so it puts the file's text over whatever the store holds by then. An entry written beside the file would be replaced by the old text at the next import. Written into the file, the committed page is what the import brings into the store. The answer says that the page waits for that import. Once it is there, every later commit goes into the store and the file stays as it is.
