# Design

## Decision 1. Write the page, do not refuse the session

Every reader of these lanes, the list of sources among them, already reads the store, and the writer they pair with exists. The session itself is kept in the store too. A refusal would take the feature away from every machine on the store without a reason.

## Decision 2. All lanes, not only the sources

The commit is one function for every lane and for the note of a panel, so the fault and the repair cover them all.

## Decision 3. A file where the store holds no page

A file an earlier release left at a target of which the store holds no page, never held or removed, may be the only copy of its text. Which of the two texts would be the page after the next import depends on the author and the time of the file, the clocks of two machines, and the switch records. A session does not work that out a second time. It asks one question: would an import pass this file over for certain, because the store took this very text in from a file before?

- Yes: the file is history, and the target is free. A text an import wrote counts by its fields and its text, as the journal of the import counts it. A copy a machine wrote beside its file counts byte for byte, as the import matches such copies, and only for a file that is not dated in the future: whatever that import would make of the file, the page written now stays the later one.
- No, or it cannot be told, because the file or a part of the store cannot be read, the switch records included: the commit is refused with `target-unsettled`, whatever the intent. Nothing is written, and the session stays open. The answer names `o2b brain migrate-store`.

The import settles every such file: it makes it the page, or keeps it as an earlier version and thereby takes it in. The same submit then finds the page or a free target. No session writes into a file the store has not taken in, so none can lose what an editor saves there, and none has to add a private mark or a time to it.

The judgement is made under the lock of the page, right before the write.

## Decision 4. Names the store cannot hold

The refusal asks the rule every record is held to, so a name with a line break, one that is too long or one that looks like a drive is refused like a lane folder in another letter case. So is the name a sync tool gives a conflict copy: the import leaves such files out, and a page under that name would wait for ever.
