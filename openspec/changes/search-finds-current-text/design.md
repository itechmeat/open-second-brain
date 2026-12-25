# Design

## Decision 1. The readers' rules decide, not the newest record

Which version counts depends on the stream: a page follows its lane, a rule its fields and their authority, a topic the authority of each of its fields. One function answers for a set of records which field paths no longer hold, and follows the folds the readers use. A property test holds it to them over generated histories.

## Decision 2. Text is left out by field

A later version of a rule may change its scope and keep its principle. The record of the first version then still carries the principle that holds, so only the replaced fields are left out of its text. A record of which nothing holds has no document.

## Decision 3. The index says what was left out

The list of the fields left out is kept in the state table of the index. Without the list, the index is one of an earlier release and owes one pass over the store. That pass removes or shortens documents and computes no embedding for a text that stays, so no rebuild is needed.

## Decision 4. A search checks again

A search that may not write to the index, or that runs before the pass, still reads the folds and refuses replaced text. A record of which only a part was replaced is shown only when the index says that the part was left out.

## Decision 5. Every order of arrival ends the same

A version can arrive before the one it replaced, a file can arrive cut and grow later, and a long body can arrive after its record. So a pass that read any record the folds read, or lost one, owes the fold again. The debt is written into the index before the pass moves its reading marks, and it is cleared by a fold that ran to the end, so a pass that stopped is made good by the next one.

A part of the store that cannot be read may hold the version that counts. Nothing of its stream is decided then, none of its records is shown, and the debt stays. The folds never read two streams together, so a damaged line among the topics leaves the pages and the rules as they are.

## Decision 6. What stays findable on purpose

The log keeps its events. Proposals of a model for a goal or an answer stay beside the person's own, because the topic shows them. The record list of the index names every version, so a change report can still tell what was written when.
