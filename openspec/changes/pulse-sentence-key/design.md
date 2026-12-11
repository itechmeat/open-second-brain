# Design

## D1. One table, rendered

`src/core/pulse/sentences.ts` holds `PULSE_SENTENCES`: key, value names, English template. Every fixed change sentence of the board's words (`PULSE_STRINGS.changeSentence`, `earlierChangeSentence`, `staleSentence`, `seenSentence`, `sampleSentence`, and the three project sentences) is rendered from it by `pulseSentence(key, values)`, which refuses values that do not name exactly the sentence's values. There is no second copy of an English sentence.

## D2. Naming

`<scope>.<event>`: `item` (a change of `changes`, or an entry of an item's recent changes), `project` (a change of `project_changes`), `test` (the sample of the trigger test). A key is never renamed or reused. Two entries with the same English sentence share one key (`changeSentence.raised` and `earlierChangeSentence.raised` are both `item.raised_by_earlier_version`), so the templates are unique and a key names one sentence.

A sentence that named an unknown value with English words (an agent not known after an old queue's item left the board: "An agent") is its own key (`project.agent_stale_unnamed`), so no value is an English word; likewise `project.group_adopted_unnamed`.

## D3. Where the key is decided

Where the fold chose the text: an entry whose record carries no sentence takes the 2.2.0 sentence of its op where there is one, else the fixed sentence of its op; an entry whose record marks the template takes the seen sentence for the seen marker, else the fixed sentence of its op; a writer's own sentence has no key (`pulseEntrySentenceKey`). The snapshot entry carries the key and values; the diff copies them to the change. An archive that left the board takes the key of its record's entry by the same rule, or `item.archived`.

## D4. Composition

No sentence is composed of a fixed part and a writer's part, and no fixed sentence is spoken (change pulse-writing-language replaced the composition this decision first named): a writer's change has `spoken` = `spoken_text`, else `text`, and `spoken_summary` `null`. A fixed change carries `spoken_summary`, the first sentence of the summary (at most 140 code points, else `null`), so a consumer needs neither the sentence-end rule nor the limit; an agent's fixed change (a record of 2.2.0) speaks only that summary, and the owner's or the product's has `spoken` `null`. A renumber and the owner's mark of a notice seen have both `null`.

## D5. Queues an earlier release wrote

A change without `sentence_key` gets it at delivery: the key of the record's entry in the snapshot when reachable; else `null` for an agent's change whose text is no English template of its op, and for any other change the key of its op whose template equals `text`, or the op's fallback, the sentence that claims neither the owner nor an agent. `text` stays as written (a release before the English fixed words wrote it in the board language); `spoken_summary` is what that release's `spoken` carried after `text` and one space, and `spoken` then follows the rule of D4, so no fixed sentence of the old queue is spoken. The safer option was taken: an old text is never rewritten, and the key is the consumer's source.

## D6. Line changes

A line change's `text` is the writing agent's sentence or `null`; it carries no fixed sentence, so it gains none of the fields.
