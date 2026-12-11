# Proposal

## Why

Since the fixed words of the pulse board became English, every fixed sentence the product writes into a change of the change command (`text`, and the fixed part of `spoken`) is English, whatever the board language. A consumer that voices `spoken` on a board whose language is not English says an English sentence beside the writer's own words in the owner's language. The product does not carry other languages again, so a consumer needs an exact, structured way to build the sentence in its own language without parsing English.

## What Changes

1. Every item change and every project change of the document carries `sentence_key`, a stable key of its fixed sentence (`null` exactly when `text` is the writer's own words), and `sentence_values`, the values the sentence takes as strings in the form the English sentence prints them (`null` exactly when the key is). Line changes carry no fixed sentence and none of the fields.
2. Every item change carries `spoken_summary`, the first sentence of the item's summary beside a fixed sentence. As change pulse-writing-language settled it, no fixed sentence is spoken: an agent's fixed change speaks only `spoken_summary`, the owner's or the product's has `spoken` `null`, and a writer's own change speaks its words with `spoken_summary` `null`.
3. One table in the code holds every fixed sentence: its key, the names of its values and its English template. The English sentence the product prints is rendered from it.
4. The entries of an item's recent changes in `pulse/board.json` carry the key and the values of the sentence they show.
5. A queue an earlier release wrote is delivered with the fields filled in and its `text` as that release wrote it; its `spoken` follows the rule of item 2, so it is not kept as written.
6. The contract lists every key with its values and template, and a per-op table of what each change carries; a new key is added to that list in the same change that adds it.
7. The schema stays 2: every field is additive.

## Capabilities

### Modified Capabilities

- `pulse-trigger`: the sentence key and values of every change, the spoken summary of an item change, the fill-in of a queue an earlier release wrote.

## Impact

1. Change command document and queue: `sentence_key`, `sentence_values` on item and project changes, `spoken_summary` on item changes (additive, schema 2).
2. Snapshot (`pulse/board.json`): `sentence_key` and `sentence_values` on every entry of an item's recent changes (additive).
3. An archive change whose record's fixed sentence an earlier release stored in the board language now carries the English sentence, as the snapshot entry already showed it.
4. No record kind, no stored record and no tool input changes.
5. Documentation: `docs/brain-store.md` ("The sentence key"), `docs/mcp.md`, `src/core/store/FORMAT.md`, `CHANGELOG.md`.
6. Tests: `tests/core/pulse/sentence-key.test.ts` (new); the existing tests that pinned whole change objects and snapshot entries.
