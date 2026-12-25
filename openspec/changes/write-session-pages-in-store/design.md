# Design

## Decision 1. Write the page, do not refuse the session

Every reader of these lanes, the list of sources among them, already reads the store, and the writer they pair with exists. The session itself is kept in the store too. A refusal would take the feature away from every machine on the store without a reason.

## Decision 2. All lanes, not only the sources

The commit is one function for every lane and for the note of a panel, so the fault and the repair cover them all.

## Decision 3. A file at the target

A file an earlier release left at the path decides as it did: a `create` is refused and a `merge` takes its text in. The file itself is left alone. `o2b brain migrate-store` imports such files.
