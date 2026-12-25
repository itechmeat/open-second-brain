# Design

## Decision 1. The readers' rules decide, not the newest record

Which version counts depends on the stream: a page follows its lane, a rule its fields and their authority, a topic the authority of each of its fields. One function answers for a set of records which field paths no longer hold, and follows the folds the readers use. A property test holds it to them over generated histories.

## Decision 2. Text is left out by field

A later version of a rule may change its scope and keep its principle. The record of the first version then still carries the principle that holds, so only the replaced fields are left out of its text. A record of which nothing holds has no document.

## Decision 3. The index says what was left out

The list of the fields left out is kept in the state table of the index, each entry with the hash of the text written that way. A text with another hash was written whole since, by a pass that stopped or by an earlier release, and is written anew. Beside it stands how far the files were indexed when a pass last settled every record. Where the index has moved on since, was settled by other rules, or never said so, it owes one pass over the store. That is the case for an index of an earlier release, and for one a server of an earlier release, still running after the update, has read new records into. The pass removes or shortens documents and computes no embedding for a text that stays, so no rebuild is needed.

A field that says where a rule stands (its status, its dates, its counts) holds no words. A later value does not shorten the earlier record, or every change of a status would write the text of the rule anew and compute its embedding again.

## Decision 4. A search checks again

A search that may not write to the index, or that runs before the pass, still reads the folds and refuses a record of which nothing holds. A record of which only a part was replaced is shown, also while the index still holds that part: losing the text that holds is worse than showing one that was replaced for the moment until the pass.

## Decision 5. Every order of arrival ends the same

A version can arrive before the one it replaced, a file can arrive cut and grow later, and a long body can arrive after its record, or go and come back. So a pass that read any record the folds read, or lost one, owes the fold again. The debt is written into the index before the pass moves its reading marks, and it is cleared by a fold that ran to the end, so a pass that stopped is made good by the next one.

A body that is lost while no record arrives starts no pass, because noticing it would mean looking for every long body before every search. The lost text is not shown from then on. The version before it is found again after the next pass, which any new page, rule, topic or pin starts, and nothing is to be made good when the body comes back first.

A damaged line decides nothing and holds nothing up: the lines that can be read decide, as they do for every reader of the brain, and a pass over them is complete. Waiting for the damaged line would hide a whole stream for good. A record its readers reject as malformed replaces nothing for the same reason.

A file that cannot be opened at all is another matter, because it may be back at any moment. The debt stays, and the pass is repeated when the files have changed. Until then the pages and rules are not shown, since the file may hold a removal, and the topics are shown as the index holds them, since it may hold an undo. The same holds where a folder, a link or another special file has taken the name of a file. This is so for a file the index had read and that has not changed since. Before a file that is new, or that changed and cannot be opened, the pass stops: the files after it are not read, the search reports the failed catch-up, and every later search tries again.

## Decision 6. What stays findable on purpose

The log keeps its events. Proposals of a model for a goal or an answer stay beside the person's own, because the topic shows them. The record list of the index names every version, so a change report can still tell what was written when.
