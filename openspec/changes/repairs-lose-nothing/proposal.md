# Proposal

## Why

Three repairs lose something or repeat themselves without a word. A merge of two rules drops the numbers, dates and names only one of them held. Doctor proposes the same two entities as one on every run, because nobody can answer that they are two. A summary is written from a rule that was removed after the summary's answer was accepted.

## What Changes

1. A merge of two rules that would lose a number, a date written in digits or a name is refused and names it. `--drop-details` accepts the loss, and the result and the log event then name what was dropped.
2. `o2b brain entity distinct <a> <b>` records once that two entities are not the same. No scan names the pair again, on any machine the page has reached. `--undo` takes the record back.
3. An accepted answer of the nightly pass is applied only when its input still stands. When one of its sources is gone it is asked again over the rest, with none left the item is cancelled, and the pass reports how many answers it left out.

## Capabilities

### New Capabilities

- `rule-merge-details`: what a merge of two rules compares and when it is refused.
- `entity-pairs-apart`: the record that two entities are not the same, and what respects it.
- `dream-late-answers`: the check of an accepted answer against its input right before it is written.

### Modified Capabilities

None.

## Impact

- `src/core/rules`, `src/core/claims/entities`, the entity checks of doctor, `src/core/dream/queue`, three operations of the task board, the verbs `merge` and `entity`, the documents and the feature catalog.
- One new subcommand of `entity` and one new flag of `merge`. No tool, setting, hook or skill. No load point gains a file, and no record format changes.
- A new protocol model under `verification/dream-queue`.

## What it does not give

- A merge does not join two texts by itself.
- A name of one word is not compared, and neither is the first word of a name that starts a sentence: "Ada Lovelace" there counts as held by a rule that names only "Grace Lovelace". A dot is no separator of thousands, so `5.000` and `5000` differ. "one line" and "1 line" count as different, and so do `1.5` and `1.5.0`; the refusal names the item and the flag that accepts it.
- An older version of Open Second Brain keeps the record of a pair and still nominates it.
- The hygiene's dry run does not call the merge, so it lists a merge that is refused later.
- An open page that names an entity which becomes private afterwards keeps the id until the command or a merge writes that page again.
- A rule whose words are edited after the answer was accepted does not make the summary asked again.
- A summary written before its source was removed is not rebuilt here. A removal in the milliseconds between the check and the write, or on another machine that has not arrived, is not seen by the check.
