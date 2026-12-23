# Module `core/view`

The domain module of Open Second Brain that owns the human view: the readable pages one device renders from the store into a folder of the owner's choice, and the reading of the owner's edits of those pages back into the store. It is used through its door, `src/core/view/index.ts`. The door exports `openView()` and the types; every operation is a member of one of the eight groups of the handle, loaded with its own files at the point of use: `pass` (one render pass), `auto` (the pass a trigger starts and its report), `dreamStep` (the step a dream pass ends with), `writer` (the writer role), `recover` (the replaced versions of a page), `accept` (the owner's large edit), `pulsePage` (the page of the pulse board, for the board's own refresh) and `topicPage` (the page of one topic). `tests/contract/view-door.test.ts` pins the members, the files of each group and the edges other files still hold to inner files, each with what ends it; `tests/contract/view-loads.test.ts` pins what the routes load. The promises below are tested through that door in `tests/contract/view-promises.test.ts`.

A caller supplies the open store, the folder, the vault and the agent of a pass. An automatic pass also takes the host values as functions it calls where it needs each (`ViewPassHost`), the import of late writes and the collection after it (`ViewPassSteps`), the rule operations (`ViewRuleOperations`), the topic operations (`ViewTopicOperations`, the groups `fold`, `pages` and `viewWriter` of the topics door), the operations of the task board (`ViewBoardOperations`, its groups `names` and `view`) and those of the pulse board (`ViewPulseOperations`: what a refresh of that board receives, the text rules of its page and the read of its records). `src/core/maintenance/pulse-operations.ts` loads the last two for every caller. The view imports types alone from the doors of both boards. The writers of the role take its operations as `ViewWriterRole`, and the page of one topic takes `ViewTopicPageOperations`. A dream pass step is checked when it is built, so a dream pass is refused before its first write and never ends half done.

The names of the pages and the checks of a page path are declared by the `core/paths` door, where the guard of the note tools takes the same names.

## State

In the view folder the module owns the pages. In the store it owns the log records of the view (renders, passes, replaced versions, corrections and additions) and the claims of the writer role in the settings stream. In the device-local folder of a store it owns the checksums and file stats of the pages, the intents of pages being written and the stamp of the last automatic pass. No value of a vault, a store or an identity is held between calls.

## Promises

1. Only the device that holds the writer role writes pages, and the role moves only with human authority.
2. A page is a function of the store: the same records give the same bytes, a repeated pass writes nothing, and a record in quarantine reaches no page.
3. Private text and private fields reach no page of a shared folder, and a private edit never lands in a shared partition.
4. Nothing the owner wrote is replaced before it is kept; only the owner accepts a large deletion; the text of an agent never gets the owner's authority.
5. Pages stay in the view folder, and a file that is not the view's is not taken over.
6. A frozen vault takes no edit: the page keeps it, and one the view does not read line by line is kept for recovery only; a pass into a view folder inside a vault a migration holds is refused before it writes, a pass elsewhere changes no file of that vault, and a pass past its budget defers whole pages.
7. Values and operations come from the caller, a missing one is refused by name before any effect, and vaults do not affect each other.
