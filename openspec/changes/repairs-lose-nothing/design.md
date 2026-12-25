# Design

## Decision 1. A merge names what it would lose

One pure reader in `src/core/rules/merge.ts` reads from a text:

1. dates written in digits (`2027-01-15`, `15.01.2027`), compared as written;
2. numbers, with a comma, a space, an apostrophe or an underscore between thousands folded, so `5,000`, `5 000` and `5000` are one. A dot is not folded, because it cannot be told from a decimal mark. A minus at the start of a figure belongs to it. A unit beside the number is not read;
3. names: two or more capitalised words in a row. A name counts as kept when the same words stand anywhere in the kept rule, in any case. When the run starts a sentence its first word may be missing, because an ordinary word has a capital there. A colon starts none: in `Region: North Korea` the first word belongs to the name.

It holds no list of months, units or words, so it knows no language. A name of one word is not read, because it cannot be told from an ordinary word at the start of a sentence.

`mergePreferences` compares the two principles after its present guards and before its first write. Something missing: `BrainMergeError` with the code `details-lost` and the list. The dry run of the merge goes through the same gate. The hygiene passes no bypass, so the refusal reaches its report as other refusals do and the finding stays. A dry run of the hygiene lists its actions without calling the merge, as today, so it still lists one that will be refused.

A person puts the detail into the kept rule and merges again, or merges with `--drop-details`. `--force` stays the bypass of the entity guard alone, so nobody who uses it today starts to lose details without knowing.

The message quotes words of the dropped rule. What is missing of a private region of its text is called a private detail and not quoted, because the answer and the log event reach further than the region does. A caller below local reach that may not read that rule gets the fixed answer for a withheld entry and nothing else, as from the entity guard, and cannot accept the loss.

Rejected: a merge that joins both texts writes a sentence nobody said. A model that judges the loss is slow, and a refusal must be the same on every machine.

## Decision 2. The record of a pair is a field of the entity page

`not_same_as` is a list of entity ids on one of the two pages: on the private one when exactly one is private, otherwise on the page with the smaller id. An id holds the name, so an open page is never given the id of an entity that is private at that time. When one of the two becomes private later, the record stays where it is until the command or a merge writes that page again, which moves every such record of the page in one step. The ids are bare, never links, so no edge of the graph and no alias comes of them. The field is part of the page's text, so a search for the name of one can also find the page of the other. The locked writer of entity pages writes it, so it is stored, synchronised and shown like every other field, and an older version keeps it word for word.

The entity index reads the field with the rest of the page, and `heldApart` in `index-builder.ts` answers whether two entities are held apart, in either order. `src/core/claims/entities/not-same.ts` writes and takes back the record; the index and the registry do not import it, so nothing that loads them loads more. The two nominators, the comparison by meaning and the derived name variants of doctor, ask before they name a pair. Nothing else reads it: two pages that claim one name or alias are still reported, because that is a fault whatever a person said. The advice of the doctor's finding names the command.

`o2b brain entity distinct <a> <b>` and its `--undo` accept an id, a name or an alias, and repeating them changes nothing. The command is open to agents: it can be undone and changes no memory, and the stronger `entity merge` is open to them too.

A merge of a pair held apart is refused with the code `held-apart` and a hint at `--undo`; `--force` does not pass it. When A absorbs C, every entity C is held apart from is first held apart from A, by the same rule and the same writer as the command, each page under its own privacy; then the pages are merged as today. The recovery point is taken before all of it, so without one nothing is written, and where the pages are files a rollback takes the records back too. The plan and its hash show these pairs. An id on the page of C that names no page on this machine moves to the page of A as it stands, because its page may still arrive. A merge that stops in between leaves records that are true for the merge a repeated call finishes. An id of C that stays on another page names nobody. Rewriting it as part of the merge is rejected: the merge writes its pages with one verdict on privacy, so one private page would take the open survivor out of the shared part.

Rejected: a relation type "distinct from", because relations are edges of the link graph and would lead recall from one entity to the other. A store record of its own needs a new format, and older versions would not keep it.

## Decision 3. A late answer meets its source again

`applyAccepted` rereads the input of each item right before its apply, under the lock of the queue it already holds, with the recheck that exists:

| Answer of the recheck | What happens |
|---|---|
| unchanged | applied as today |
| the set of sources changed (one removed or retired) | the item is closed, its successor over the present input waits |
| the same sources, one of them private now | applied as today: the note is written as private |
| nothing left | the item is cancelled |
| the input cannot be read in full now | the item waits for the next pass |

The input of a summary is the set of its sources, not their words: a rule edited after the answer was accepted does not change it. Comparing the words would ask every open item again after an update of the program.

An item whose source is only private now is not closed, because a pass that stopped after writing the note has left it open, and the repeated apply is what makes it private. The summary ladder answers that its input cannot be read when a part of the store it reads from cannot be read; before, it took the missing rules for removed ones.

`ApplyResult` gains `skipped`, and the report of the pass names the count. A failure of the recheck is the failure of that item and does not stop the pass. An item whose note was written before a crash is applied again into the same note, as today, while its source is unchanged. When the source was removed before the next pass, the item is closed and the note stays.

An operation that checks its input inside its apply and records the refusal declares it with a trait. The three operations of the task board do. Every other operation, a new one included, is checked without having to ask for it.

The summary ladder leaves out a lower item that was closed for any reason except being replaced. With none left, the same recheck cancels the upper item.

A removal does not take the lock of the queue. One that lands between the recheck and the write of the note, milliseconds apart, is not seen, and neither is one on another machine that has not arrived. A removal that cancelled waiting items itself would load the queue on every removal and would miss those of another machine.

## Privacy and reach

1. A refused merge tells a caller only what it may read. An open page names no private entity.
2. A summary whose source became private after the answer was accepted is written as private, as today.
3. No secret is read or written.

## Load and cost

| Place | Change |
|---|---|
| Session start and hooks | no file and no work added |
| Doctor | a look at a field of entities it already read |
| Nightly pass | one recheck for each accepted answer |

The pins of loaded files stay. The one new file, `src/core/claims/entities/not-same.ts`, is a leaf of the module `core/claims`; `module.json` gains no import. The write of the field goes through the existing writer of entity pages, so no write site is new. The OpenClaw bundle, the catalog index and the package list are built again.

## Windows and macOS

The change handles text, records and pages through the present writers. It opens no file by itself and compares no native path.

## Verification

### A merge names what it would lose (law)

1. A merge whose dropped rule holds a number, a date in digits or a name of two or more capitalised words that the kept rule lacks is refused before any write, and the refusal names each missing one. Check: `tests/core/brain/merge-details.test.ts`, property over generated texts; `tests/core/brain/merge.test.ts` for the refusal before any write.
2. Separators of thousands, letter case, white space and the order of the details make no difference. Check: the same property.
3. A merge that loses none of them does what it did before. Check: the same property and the present merge tests.

Pair: "at 5,000 rows, above 7500 ask Ada Lovelace" into "at 5000 rows, above 7500 ask Ada Lovelace" is merged; into "at 5000 rows" it is refused and names `7500` and `Ada Lovelace`. Fault: the names are not compared.

### Two entities held apart (law)

1. A pair held apart is nominated by no later scan, whichever of the two is read first. Check: `tests/core/brain/entities/not-same.test.ts`, property over generated registries, records and merges.
2. Every other pair is nominated as before, and taking the record back restores the first answer. Check: the same property.
3. The record holds after a restart and after an older version updated the page. Check: examples in the same file.

Pair: A and B held apart, the scan names neither order of A and B; A and C with the same similarity are still named. Fault: the pair is looked up in one order only.

### A late answer meets its source again (protocol)

The model comes before the code: `verification/dream-queue`, one item and one source, with the steps accept, remove, make private, recheck, apply and crash.

1. An accepted answer of whose sources one was removed or retired before the pass applies it is not written; its item is closed with that reason. Check: the row `applyFresh`, its replay and a property over orders of accept, remove, retire, make private, pass and crash.
2. The source is read again under the lock that covers the apply, right before the write of each item. Check: the same row, whose control leaves the recheck out.
3. An accepted answer whose source is unchanged is applied exactly once, also when the pass stops between the write and its record. Check: the row `applyOnce` and the crash example of the queue tests.
4. A note finished from a source that was private when its apply began is private. Check: the row `privateNote`.

Pair: a rule is removed after the summary built on it was accepted, then the pass runs: no note, the item closed; the same summary with its rule still there: the note is written. Fault: the source is read only when the answer is accepted.
