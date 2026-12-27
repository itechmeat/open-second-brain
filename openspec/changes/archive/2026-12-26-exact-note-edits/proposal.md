# Proposal

## Why

An agent can read a note only whole and change it only by sending the whole body back. When the owner or another agent changed the note since that read, the older text replaces the newer one and the answer says that the write was applied. Two writers on one machine take turns since the change `note-writes-keep-each-other`, but a turn does not tell a writer that the note is no longer the one it read a few minutes ago. A front matter field cannot be removed, a text such as `42` becomes a number for other programs, a page with Windows line ends ends up with both kinds, and no single page can be closed to the product.

## What Changes

1. A new tool, `brain_read_note`, reads a line range, the lines a search hit points at, or one section of a note. The lines are numbered, and the answer holds a checksum of the page.
2. An update, an append and an edit can name the checksum they are based on. When the page is no longer at it, the write is refused with the current checksum and nothing is written. Every applied creation, update and append answers with the new checksum; the kept answer of a repeated batch request holds none.
3. `brain_update_note` can replace a section, add text before or after a section, add text at the top, or replace an exact text with a stated count. A batch has the same edits.
4. An update can remove a front matter field with `null`, and a text field stays text for other programs.
5. An edit keeps the line ends of the page. A page without front matter no longer gets an empty block when its text is edited. This changes behaviour.
6. A page with `locked: true` in its front matter is not changed, moved or removed by the product. A page that already carries this field for another reason becomes read-only for the product.

## Capabilities

### New Capabilities

- `note-partial-read`: reading lines or a section of a note.
- `note-revision-guard`: a write that names the revision it is based on.
- `note-partial-edit`: section edits and counted replacement.
- `note-field-edit`: removing a field and keeping the type of a value.
- `note-byte-preservation`: what an edit leaves as it is.
- `note-page-lock`: the mark that closes a page to the product.

### Modified Capabilities

None. The requirements of the capability `note-write-lock` stay. Its release changes: a writer whose lock was taken over no longer removes the lock of the next one.

## Impact

1. Tools: one new tool; two new arguments on `brain_update_note`, one on `brain_append_note`, the same on the operations of `brain_write_batch`. Existing arguments and answers stay. No setting, hook, command or skill is added.
2. Code: `src/core/brain/notes`, `src/core/text`, `src/core/vault.ts`, `src/core/fs-atomic.ts`, the release of a note's lock in `src/core/store/local-lock.ts`, the passes that write many notes, and the note tools under `src/mcp/brain`.
3. Module contract: `core/brain/notes` holds a concurrent protocol of its own now, the revision a caller names. Its tier becomes 2, with the model `verification/note-revision`.
4. Stored data: nothing new is kept in the vault, the store or the index, and no existing page is rewritten.
5. Not in this change: the preview line of a search hit, a merge of two changes, quoted dates, a command for reading or unlocking, and a lock for pages below `Brain/`.
