# Proposal

## Why

The owner hears a change of the pulse board: a change command of their own reads the sentence of each change aloud on a phone. Since 2.3.0 every change an agent makes to an item carries one sentence, but its check refuses only what breaks the line (a bracket, a backtick, an address with `://`, a reference to an earlier reading), so a sentence that holds a file path, a token, a hash or a call still goes through and a text reader spells it out character by character. And a write of the work lines, the most frequent change on the board, carries no sentence at all: the change command gets bare lines and nothing to say about them.

## What Changes

1. A change text is written for the ear. An agent's `change_text` is refused `invalid` when it holds an address of any scheme or a bare domain, an e-mail address, a file path or a file name, the token of an item on the board, an identifier or a hash (a git hash, a UUID, a long key, a word with an underscore between letters or digits), or code (a call, a command-line flag). Numbers, versions, dates, times and product names pass. The refusal names the property, what it found, the fragment and what to write in words. The checks of before stay, in their order.
2. A write that changes the session's work lines carries a sentence. `lines` of `brain_pulse` takes `change_text`, under the same rule; a write that changes the session's block without it, a write that clears the block included, is refused `invalid` naming `lines.change_text` and writes nothing. Lines equal to the session's own block still answer `already_recorded`. The sentence is stored on the session-lines record and kept with the block in the snapshot.
3. The sentence reaches the change command. Every line change of the queue and of the document carries `text`, the sentence of the write that set the lines; `null` for a block a release before wrote, for the lines 2.2.0 wrote, and for a line change a queue of an earlier release holds. The document keeps `schema` 2, as it did when 2.3.1 added `project_name`.
4. On a raise, the change text is the item's gist in one sentence. The description of `change_text` and the server instructions say so, and they state the rule of the ear.
5. A change text is at most 140 code points on a new write, where 200 were allowed before. The limit binds new writes only: a longer text a record already holds still folds and is shown.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `pulse-board`: the rule of a change text (the ear rule, the tokens of the board, the limit of 140), the sentence of a write that changes the work lines (`lines.change_text`, its record, the snapshot block), the shape of the arguments and the order of refusals for that write, the gist on a raise, and what the tool descriptions and the server instructions say.
- `pulse-trigger`: a line change carries `text`, the sentence of its write; a line change of a queue an earlier release left is delivered with `text` `null`.

## Impact

1. Tool input: `brain_pulse` write takes `lines.change_text`. **BREAKING for an agent that writes work lines**: from 2.5.0 a write that changes the session's block without the sentence is refused whole, changes of the same call included. The server instructions and the tool descriptions say so in every scope that registers the tool.
2. Stored records (stream `pulse` of `shared`, format version unchanged): `pulse-lines-session` gains the optional field `text`. A machine on 2.4.0 or earlier ignores the field and folds the record as before. No record kind changes.
3. Snapshot: a session block gains `text`; a snapshot of 2.4.0 is read with `text` `null` and stays a usable previous snapshot. The snapshot schema stays 2.
4. Change command: a line change gains `text` in the queue and in the document. The schema stays 2; the changelog names the field for an operator's `pulse_command`.
5. Descriptions and instructions: the description of `change_text` (the gist, the limit of 140, what a sentence may not hold), the new description of `lines.change_text`, the description of `lines`; two sentences of the server instructions change, with their offsets measured and pinned.
6. Documentation: `docs/mcp.md`, `docs/brain-store.md`, `src/core/store/FORMAT.md`, the offsets table of the design of change `pulse-notices`, `CHANGELOG.md`.
7. Tests: `tests/core/pulse/spoken-text.test.ts` (new), a frozen reader of the record check of 2.4.0, the existing pulse tests that write work lines without a sentence or expect a line change without `text`.
8. Release: version 2.5.0 in `package.json`, propagated by `bun run scripts/sync-version.ts`; the OpenClaw bundle is rebuilt, since it embeds the version.
