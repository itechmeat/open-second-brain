# Design

## What is there already

1. An update merges fields and replaces the whole body, an append adds at the end. A write that reads a note, changes it and puts it back makes its last comparison and the rename under one lock of that note (`withNoteLock`). A note that changed after the call read it is refused as `target_changed`, a held one as `note_busy`. What is missing is the time before the call: the revision the caller read.
2. A changed field changes only its own line, comments and line ends included. Removal exists in the editor (`editFrontmatterText`) and is refused by the tools.
3. Search hits carry a line pointer `path:Lstart-Lend` and the path of their section. Nothing reads either of them back from the file.
4. No code reads or writes a field named `locked`.

## 1. Reading a part

`brain_read_note` takes `path`, which is a note or the pointer of a hit, and either `line_start` with `line_count`, or `section`. A pointer, line arguments and a section exclude each other. With the path alone the note is read from its first line.

The answer holds `path`, `content` (numbered lines, `[N] text`), `line_start`, `line_end`, `total_lines`, `lines_before`, `lines_after`, `pointer` and `checksum`. The text is cut at 20,000 characters, only between lines and never below one line; `next_line` says where to go on. A start after the last line is refused with the number of lines.

**Headings.** One function gives the headings of a text with level, line, path and the last line of the section. What a heading line is, its level, its text and the path of the headings above it are the rules of the search index, taken out of `src/core/search/chunker.ts` into the text module, so both use one copy. Code fences and comments are told by the exact walk the text module has (`nonProseSpans`): a heading in a comment is none, and a fence that is never closed runs to the end, as a reader shows it. The index reads an indented or a longer fence more loosely and knows no comment. An edit depends on the end of a section, so the exact walk decides here; the index is not changed and no page is indexed again.

The function lies in `src/core/text/fenced-lines.ts`. A new file there would be loaded by every command that loads the text module.

**Which heading is meant.** A request matches when it equals the text of a heading, or the end of its path, joined with ` > ` or with `/`. Leading `#` are ignored. Names are compared whole, so a heading that holds `/` can be named. Only headings of the form `# text` count; an underlined one and one that is indented are text, as for the index. A line in a code block or a comment is none; a comment that begins inside a paragraph ends in it or is text, so it hides no heading. No match is `section_not_found`, several are `section_ambiguous` with the path and line of at most ten.

**What may be read.** The guards of a note write are split into those that say whether a path is a note of this vault that tools may touch, and those that belong to writing. The read asks the first: relative, `.md`, inside the vault, not through a link that leads out, not excluded, not in a folder that holds keys, not in the folder of the human view. It does not ask the write binding, because that limits writes, and it accepts pages below `Brain/`, because hits point there. Where the memories live in the store, the text of such a page comes from the store.

**For a caller on another machine** the order is fixed: is the page readable for the caller, else it is missing; then private regions, credentials as the redactor knows them, blocks of a private key and the checkout fields are taken out, each leaving its line breaks (no filter of today does that: a new one is added beside them, and it reads a text of any length); then headings are looked up, lines are counted and the checksum is taken; then the lines are numbered and fenced as foreign text. Everything that is counted or compared is computed from the text the caller is shown.

## 2. The revision a caller names

**Checksum.** The first 16 hexadecimal digits of a SHA-256, for a caller on this machine over the bytes of the file, for a caller on another machine over the text it is shown (the text after the filters above, before the fence). A checksum over the hidden part would let that part be guessed.

**Comparison.** `expected_checksum` on an update, an append or an edit is compared right after the page is read, before a private part, a heading or a count is looked at. The write that follows keeps the bytes it read as the expected ones of the last comparison under the lock, which is there already. So a page that is at the named checksum in the read and at the same bytes in the last comparison is at the named checksum when it is replaced. No second lock and no second comparison is added. When the last comparison fails, a caller that named a checksum gets `checksum_mismatch` with the checksum of the page as it stands then, and one that named none gets `target_changed` as today.

The refusal at the last comparison looks again: the page is gone, `target_missing`; the caller may not read it any more, the same; the owner locked it, `PAGE_LOCKED`; only a hidden part changed, so that the caller would be told the checksum it sent, `target_changed`. A write whose result stands on the disk already is refused as well when the checksum it names is an old one; one that names none has nothing left to do then and is answered as not updated, as today. A caller that named none is told `target_changed` also when the owner locked the page during the call, and `PAGE_LOCKED` when it tries again.

**Batches.** A note stands at most once in a batch, so the checksum means the page before the batch. The kept answer of a batch request is stored without checksums, because a caller on another machine can ask for it again.

**What stays open,** stated in the documentation of the tools: an editor takes no lock, so a save between the last comparison and the rename is replaced, as today; a writer stopped for over a minute before its replacement can lose its lock and its turn; and a change on another machine is seen once the sync tool has brought it.

The lock and its takeover belong to the storage engine and are covered by the model `verification/store-append`. The revision a caller names, held over any time between its read and its write, is a protocol of the notes module. Its tier becomes 2.

## 3. Editing a part

`edit` on `brain_update_note` takes the place of `content`; both together are refused. It can be sent with `frontmatter`. It has a `mode` and a `text`:

| Mode | Also needs | Does |
|---|---|---|
| `replace_section` | `section` | replaces the section with its subsections |
| `insert_before`, `insert_after` | `section` | adds text before the heading, or after the end of the section with its subsections |
| `prepend` | | adds text after the front matter |
| `replace_text` | `find`, `expected_count` | replaces the exact text everywhere in the body |

1. `replace_section` takes what the read returns, without the line numbers and with the heading line. A text that does not start with a heading of the same level is refused as `section_heading_missing`, so a heading is neither lost nor doubled. An empty text removes the section and needs `allow_empty`, as every edit does that leaves the page without text. The blank lines at the end of a section stay, whatever the new text ends with. A text that would leave a code fence or a comment open, or hide a heading outside the edited place, is refused, because it would swallow what follows.
2. `replace_text` counts from left to right without overlap, in the body only. Another count is refused as `count_mismatch` with the count found. An empty `find` and a count below one are refused.
3. An insert puts one blank line between its text and the neighbours where none stands. No other byte outside the edited place changes, blank lines at the end of the page included.
4. An edit that leaves the page as it was writes nothing and says so.
5. A missing page is an error and is never made.

The edit is a function from text to text (`section-edit.ts`) without access to files. It works on the stored text after the front matter block and not on the parsed body, which has lost its outer blank lines and the indentation of its first line.

**What is held back.** A caller on another machine is refused with one fixed answer, before a heading is looked up or a match is counted, when the body it is shown is not the body that is stored. So neither a private part nor a hidden credential can be guessed by a count or a heading. A whole update from there is refused as today for a private part, and also when its text holds the mark of a hidden credential more often than the page does, or at all while a credential of the page is hidden from the caller. An append stays possible.

## 4. One field

1. `null` in `frontmatter` removes the field. A creation refuses `null`.
2. Not removable: `owner`, `visibility`, the origin stamps, the content class, the privacy marks and `locked`, in any spelling of their case. The refusal is `reserved_frontmatter_key`. When the last field goes, the block goes with it, unless the text behind it would then be read as fields; in that case an empty pair stays.
3. A text that YAML reads as a number, a truth value or null, the words `yes`, `no`, `on` and `off`, and a text that starts like a list item are quoted, in lists too. A number or truth value of the request stays bare. A date stays bare, because JSON has no date type and a quoted date could not be a date property any more.
4. A field whose value is equal but whose type differs is written again.
5. This is an option of the editor that the note tools set. The product's own pages and their recorded forms keep today's.

## 5. Only the changed lines

1. When the page has a line end and every one is CRLF, the text of the caller is turned to CRLF, `find` included. On a page with both kinds it is written as sent.
2. A page without front matter stays without. The empty pair is added only when the page would otherwise read differently. Both attempts exist and are tested by reading the result back; their order is turned round. Three tests that expect the empty pair are changed with it.
3. An append keeps every byte in front of it.
4. One line is excepted, for every update, edit and append: a page stamped `origin_channel: cli` gets the channel of the writer when that is not the command line, as today.

## 6. Locked pages

A page is locked when the front matter block of the stored file holds an unindented `locked: true`, in any case, quoted or not, with or without a comment.

1. The check stands in `src/core/fs-atomic.ts` beside the one that keeps other writers away from pages of the human view. The file is read there already. It throws `LockedPageError` with the code `PAGE_LOCKED`. A page that is there and cannot be read is not replaced either. A note write asks already when it reads the page, after the answer for a missing page, so a batch with one locked page writes none, and an update that changes nothing is refused too.
2. What removes or moves a file does not pass there and asks by itself, the preview included, before anything is touched and again right before the page is touched, for the lifecycle of a note and the revert under the lock of the note: the delete with the notes it takes along, rename, move and archive of a note, the rename and move of a folder, the revert, the archive of stale pages, the cleanup of a source, the retirement of a document, the removal of a pack, an export onto a note. A folder that holds a locked page is refused whole, and the refusal names up to ten of the pages the caller may read. When none of them may be read, the folder is answered as a missing one.
3. When another note is renamed, a link in a locked page stays and the page is named in the answer, as a page of the human view is.
4. A pass over many pages (link repair, relinking, healing, marker write-back, consolidation, restamping, imports, cleanup of a source) skips a locked page, names it and goes on.
5. `locked` cannot be set through an update or a creation.
6. The permissions document and the mark are both asked, and one refusal is enough.
7. A page that cannot be read is left alone, with one exception: a confirmed delete of that note removes it, because the owner may want to be rid of it.
8. The mark has no effect on the product's own pages: those under a `Brain` folder that holds `_brain.yaml`. That is looked up only for a page that carries the mark.
9. A page the caller may not read is answered as missing before the mark is mentioned.
10. A mark that the owner sets between the check and the rename is met only by a writer that compares the page again.

## Units, doors and load points

| Part | Unit | Door the callers use | Loads more |
|---|---|---|---|
| Headings | `core/text` | its `index.ts` | nothing: an existing file |
| Reading | `core/brain/notes` | a group of `openNotes()` | `read-note.ts` for the new tool only |
| Checksum, fields | `core/brain/notes` | the group that holds the batch | nothing |
| Edits | `core/brain/notes` | a group of `openNotes()` | `section-edit.ts`, only for a call that holds an `edit` |
| Fields | `src/core/vault.ts` | the existing exports | nothing |
| Mark | `src/core/fs-atomic.ts` | the existing exports | nothing |
| Tools | `src/mcp/brain` | the registration of the notes module | nothing for the table: the definition stands in `notes-tools.ts` with its call |

`module.json` of the notes module gains no import. The pointer grammar lies in the search module, which the notes module may not import: the tool parses the pointer and hands lines to the read. No load pin is raised.

No write to disk is added. The read is a new reader of pages that can be private: it is entered in the register of visible surfaces and in the census of the readers of private pages with its reason.

Built again: the snapshots of the tool surface and of the plugin surface where a fixed text changes, the catalogue index (its texts are shortened, its limit stays), the package list, the boundary records and the OpenClaw bundle when one of its files changed. The vendored Hermes schemas hold no tool of this change.

## Windows and macOS

1. Paths in answers use `/`. A pointer is split at its last `:L`, so a drive letter or a colon in a name is no line number, and an absolute path is refused anyway.
2. The check of the mark waits out a sharing violation as the check beside it does.
3. Letter case and composition of accents are folded for the `Brain` folder and for the reserved field names as they are elsewhere.
4. Line ends are data here: every test builds them itself and expects the same bytes on every system.

## Failure cases

1. The page is deleted between the read and the write: refused as missing.
2. The page is not UTF-8: refused as unreadable, for a read as for a write.
3. A batch meets a changed page halfway: as today, the answer names what was written and what was not.
4. Front matter that is opened and never closed is text. The page has no fields and no mark.
5. Another edit renamed the section meanwhile: `section_not_found`, and nothing is written.

## Verification

Each statement names its source, its proof and the fault the proof must catch.

**Reading a range** (example; source: requirement "A range of lines can be read by path or pointer").
1. A read by start line and count, or by the pointer of a hit, returns exactly those lines, each with its number in the note.
2. The pointer form and the start-and-count form return the same lines for the same range.
- Pair: start 120 count 40 gives the lines 120 to 159; start 121 count 40 the lines 121 to 160.
- Check: `tests/core/brain/notes/read-note.test.ts`.

**Reading a section** (example; source: requirement "One section can be read by its heading" and "A read shows no more than the caller may see").
1. A read by heading returns that section with its subsections, read from the file at the time of the call, and changes no file.
2. A path outside the vault or an excluded path is refused as a note write refuses it.
3. A heading the note does not hold is answered by `section_not_found`, never by the whole note.
- Pair: `## Decisions`, `### Auth`, `## Log`: `Decisions` gives the body with `Auth` and without `Log`; `Missing` gives `section_not_found`.
- Check: `tests/core/brain/notes/read-note.test.ts`, `tests/mcp/brain-read-note.test.ts`.

**The revision a caller names** (protocol; source: requirements "A write can name the revision it is based on" and "One of two writers with the same revision wins").
1. A write that names a checksum is applied only when the page was at that checksum at the last comparison before the replacement; otherwise it is refused and the page is unchanged by it.
2. Of two writers that name the same checksum at most one is applied, unless the page came back to it or one of the two lost its lock before its replacement.
- Pair: read, untouched, update: applied. Read, the owner saves, update: refused with the new checksum.
- Faults: the named checksum is not compared; the last comparison is left out; the refusal comes after the replacement.
- Check: the model `verification/note-revision` with `namedRevision`, `oneWinner` and `refusalKeeps`, each with its control and witness; the replay and the property in `tests/verification/note-revision/`; two processes in `tests/core/brain/notes/note-write-race.test.ts`.

**Editing a part** (law; source: requirements "A section can be edited by its heading" and "A replacement states its count").
1. A section edit leaves every byte outside the edited place as it was, except a blank line that an insert may add above and one below its text.
2. A replacement is applied only when the number of matches equals the stated count; otherwise the page stays.
3. No edit makes a missing page.
- Pair: expecting one where the text stands once: applied; where it stands twice: refused.
- Fault: the end of a section is taken one line early.
- Check: the property in `tests/core/brain/notes/section-edit.test.ts`, `tests/mcp/brain-note-edit.test.ts`.

**One field** (law; source: requirements "A field can be removed" and "A value keeps its type").
1. Removing a field removes its line and leaves every other line of the file as it was.
2. A text comes back as the same text from a YAML 1.2 reader, a number as a number; a text that looks like a date stays a date.
3. A field with a comment, a block text or nested values, and a reserved one, is refused before the file is written.
- Pair: the text `42` gives `code: "42"`, the number `42` gives `code: 42`.
- Fault: a number in exponent form is left bare.
- Check: the property in `tests/core/frontmatter-edit.test.ts`.

**Only the changed lines** (law; source: requirements of `note-byte-preservation`).
1. After any edit of a page whose line ends are all CRLF, all its line ends are CRLF.
2. A line the edit did not change is equal to the line before, its line end included.
3. Apart from line ends, the body read back is the body that was sent.
- Pair: a CRLF page and a body with one changed word in line 5: only line 5 differs; the LF copy: only line 5 differs and it stays LF.
- Fault: the blank line before appended text is written with LF.
- Check: the property in `tests/core/brain/write-batch.test.ts`.

**Locked pages** (law; source: requirements of `note-page-lock`).
1. Whatever writer of notes runs over a page whose stored front matter says `locked: true`, its bytes and its path stay, and a folder that holds it is neither renamed nor moved.
2. The mark is read from the stored file, so an edit that leaves the mark out or sets it false is refused.
3. After the owner removed the mark in the file, the next edit is applied.
- Pair: an update of a locked page is refused and the file is unchanged; the same update after the line was removed is applied.
- Faults: the mark is read from the text of the caller; the check of a folder move is taken out.
- Check: the table over all writers in `tests/core/brain/notes/locked-page-writers.test.ts`.

## Rejected

1. The range as an option of `brain_search_expand`: it needs an index and shows what was indexed, not what is in the file.
2. Two read tools, or a tool for each kind of edit: the schemas are paid for in every session.
3. A checksum that must be sent: it breaks every caller of today.
4. The time of the file as revision: sync tools and copies change it.
5. A lock held from the read to the write: an agent can stop at any time, and the owner's editor would not see it.
6. A second lock for the checksum: the existing one covers the last comparison.
7. The mark checked in each tool: a new writer could forget it.
8. A list of locked paths in a settings file: it would not travel with the page.
9. A merge of two changes: a wrong one would be silent. The refusal asks the caller to read again.
