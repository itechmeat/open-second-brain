# Design

## Context

Eight faults or gaps in one area, checked by running the current code. The first is a loss of data in the index; the others are answers that leave out what the reader needs to judge them.

## What a user sees

| Situation | Before | After |
|---|---|---|
| A folder of the vault cannot be read (lost permission, a network folder that fails) and the index is refreshed | its notes vanish from search without a word | they stay searchable, the run names the folder |
| The same, and the index is rebuilt | a smaller index replaces the good one | the rebuild is refused and names the folder; the index stays as it was |
| A hit in a long note | the note and the lines | also the section that holds the matched words |
| Opening a hit | the whole note | on request only that section |
| The date of a hit | sometimes the time of writing | when it was filed, when it was authored (or "unknown"), what date it is about, each with its source |
| A question about April, and the last note on the value is from March | nothing, or a warning line | the notes from before the window in a short list of their own |
| A question behind 500 or more characters of instructions, with semantic search on | the instructions are searched for | the question is searched for, and the answer says so |
| "Which fields can I filter by?" | guessing | a list of keys, types, values and counts |
| "Which notes carry this mark?" | reading notes | a list of notes and lines |
| A context pack that did not fit | which rules were left out | also where they are, one flag, and the budget that would hold all |

New surface: two CLI verbs (`o2b search properties`, `o2b search comments`), one tool (`brain_search_fields`), one flag on `search reindex` (`--skip-unreadable`), one argument on the expand (`section`). No setting, no hook, no skill.

## 1. A path that cannot be read costs nothing

1. `walkVault` gets an optional callback for paths it could not read. `ENOENT` and `ENOTDIR` mean gone, and so does `ELOOP`, a note replaced by a link to itself; every other error means not read. For the root itself every error means not read, because a mount that vanished must not empty the index; it is asked again at the end of the walk, and its volume is compared with the one seen when the run began, before the wait for the writer lock. A folder that cannot be listed is reported under every path that leads to it. A path the scope rules leave out is not reported. Callers that pass no callback behave as before.
2. **Refresh.** A document at or below an unread path is not deleted, as long as the scope rules still admit it. The run lists every unread path with the number of notes it kept for it (`unread`; at most 20 paths in the text output, all in `--json`). A path with kept notes also stands under `errors` in `--json`, as an unread file does today; the exit code stays. A path under which the index holds nothing (`lost+found`) is no error, or every run over such a vault would count as incomplete. Without an index to compare with, a rebuild or a forced run takes every unread path for an error and is not recorded as a full run. A forced run that kept notes records neither a full run nor the chunker version of its texts.
3. **Status.** `indexBehindCount` no longer counts those documents as deleted, nor a new note that cannot be read as missing. `o2b search status` gains a line, and its `--json` a field `unread`, only when there is one. The tools name no such path, because a caller on another machine learns no local path, and no tool call pays for a walk of its own.
4. **Rebuild.** Before the staging file is touched, a walk that lists, and asks for each note whether it may be read, compares the live index with what can be reached: which live notes are missing because their path could not be read. Files that fail at reading are found by the build and checked before any embedding is paid for. If there is one, the rebuild stops with the error `INDEX_SOURCE_UNREADABLE`, names up to twenty paths on the command line and the number of documents in its message, and leaves the live index byte-identical. A staging file this run began is discarded, one it resumed stays. A live index that is missing or damaged protects nothing: the build is published with the unread paths as errors. One that cannot be asked at this moment (a lock, a refused read) stops the rebuild as `INDEX_UNREADABLE`. The paths of the live index are read over a plain connection, so an index of an older schema is protected as well. Records of the brain store take no part: their number changes for reasons of their own.
5. `--skip-unreadable` publishes anyway and is not recorded as a full run, because the checks of links trust that record. The name is not `--force`, because that means "read every file again" on `search index`.
6. A smaller build that comes only from deleted notes is published as before. Sizes are not compared.
7. The self-repair may publish with unread paths only when this program cannot open the live index for reading, for a reason that does not pass by itself. An index that opens and answers is kept and refreshed in place, without embeddings, so new and changed notes get in; the start of the next session tries again, at the price of a listing walk and such a refresh.

Files: `src/core/search/walker.ts`, `indexer.ts`, `self-heal.ts`, `store/lifecycle.ts`, `search-error.ts`, `types.ts`; `src/cli/search/verbs/indexing.ts`, `status.ts`; `src/cli/registrations/core/search.ts`.

Not seen: a network folder that is unmounted before the run begins and shows as an empty folder. It cannot be told from deleted notes.

## 2. Where a hit stands and when it is from

No new file: the load figures of the search commands and tools are pinned, and a search loads `chunker.ts` and `cards.ts` already. The replay of the headings lives in `chunker.ts` beside the rule it repeats, the projection in `cards.ts`. The internal search option `details` turns it on. The CLI and `brain_search` set it; the hooks do not, so they return what they do today. It runs in `search.ts` once the answer is assembled and before it is cached, over rows and cards alike, so a search over several vaults has it too. For a caller on another machine it runs again on every cached answer, because a heading or a date may have become private since.

**Section.** The stored heading path belongs to the end of a chunk and is wrong for every third line. So the section is worked out for the place where the excerpt opens:

1. The headings are replayed over the stored chunks of the document up to the match; a repeated overlap keeps the state of its first occurrence.
2. No word of the query in the chunk (a semantic hit): the path that all text of the chunk shares. It may be empty, and then the field is absent.

Joined with ` > ` as the chunker writes it. For a caller on another machine a heading that lies inside a `<private>` region is left out of the path, and no section can be asked for by it. At most 240 characters, cut at the front so that the nearest heading stays. Rows carry `headingPath`, cards and CLI JSON `heading_path`.

**Expand.** `brain_search_expand` and `o2b search expand` take `section` with the heading path of the card. The answer then holds the text of that section with its subsections instead of the note, and only the chunks that touch it. The path is needed because one chunk can hold several sections. If the note has the path more than once, the sections that touch the chunk are meant, all of them. No such section: a named refusal, never the whole note. Without `section` the answer is byte-identical to today's.

**Dates.** Each row and card carries `dates`, flat fields each beside its source (`filed` and `filed_source`, and so on):

| Field | Value | Source label |
|---|---|---|
| `filed` | `created_at` of the note, else the time of the file; for a record of the brain store its own time | `created_at`, `file_time`, `record_time` |
| `authored` | the stored `authored_at`, else the word `unknown` | `authored_at` |
| `content` | the declared validity, else `date`, else the stored date of the text, absent when there is none | `validity`, `date`, `body` |

The index keeps the first of `created_at` and `date` only, so both are read from the front matter, which the search has read already. For a caller on another machine a page with a private region gives only the dates its front matter states outside the regions: a date with the source `body` is left out, and what the index holds of `authored_at` and of a validity is not taken. Nothing is guessed from a file name. `authoredAt` stays, except for a caller on another machine on a page with a private region. The cost is about 30 tokens a hit.

Files: `chunker.ts`, `cards.ts`, `search.ts`, `serialize.ts`, `search-result.ts`, `types.ts`, `query-cache.ts` (`details` is part of the key when set, so no old cached answer is served without the fields); `src/mcp/search-tools.ts`; `src/cli/search/outcome-render.ts`, `verbs/query.ts`, `verbs/expand.ts`.

## 3. What held before the window

A search with `since` returns, beside the results, `before_window`: at most three pointers (path, title, date, source of the date), newest first. A page is listed when

1. the keyword lane found it and the time filter dropped it (so it is one of the lane's candidates; a page beyond their limit is not seen),
2. its date lies before `since`: `date` of the front matter, else the date in its text, else `created_at`, else the file time. A page that declares a start and no end reaches into the window and is a result,
3. it declares no end before `since`; a range in the text that ended counts as an end when it is written as two days joined by a slash, and a declared window that cannot be read is no proof that there is none,
4. every other filter of the search admits it (reach, visibility, owner, scope, status, property, the enforcing trust gate),
5. it is not among the results, where a link or a successor can bring it back.

The results and their order do not change. The list is absent when empty. The pages the time filter drops go through the same admission as the results before anything names them, the warnings of the filter included. For a caller on another machine a page with a private region is not listed: that its match lies outside the region could only be shown by a second text search. A page that names a successor is not listed, because it is a result only beside that successor. The word "in force" is not used: the page only says that it is dated earlier and names no end. A page without any date that was edited after the window is not listed. Answers with a window are not cached.

A search over several vaults runs one search per vault. The merge (`cross-vault.ts`) joins their lists, each pointer names its vault under `origin`, and the newest three stay.

Files: `pipeline/event-time.ts`, `pipeline/post-rank.ts`, `cards.ts`, `result-filters.ts`, `structured-lanes.ts`, `search.ts`, `cross-vault.ts`, `pipeline/outcome.ts`, `types.ts`, the tool schema and the CLI output.

## 4. The question, not the instructions

In `prepareQueryEmbed`, the one gate before a query is embedded:

1. Under 500 characters and within the model's window: unchanged, nothing reported.
2. Otherwise, of the sentences with at least two words, the last one that ends in a question mark; else the last one; else the last 500 characters.
3. If that still exceeds the window, its end is kept, never its head.

Sentences come from `Intl.Segmenter` without a locale, which ends one at every line break; a line that begins in lower case is joined to the one before it first; a question mark is a character that normalizes to `?`. A question mark of another shape falls to "last sentence", which is the same sentence in the case at hand. The keyword lane keeps the whole query. The length of the query decides, not what an expansion added to it, and a shortened query is sent without that addition. A passage declared with `vec:` or `hyde:` is what the caller wants embedded, so only the window shortens it. The answer carries a warning and the trail code `semantic-query-shortened` with both lengths. The cache key of such a query names the rule. `brain_search` keeps its limit of 2000.

The automatic recall of the hooks sends the user's prompt through the same gate and gains the same.

Files: `embeddings/query-embed.ts`, `semantic-phase.ts`, `belief-semantic-load.ts`, `vocabulary.ts`, `retrieval-trail.ts`, `pipeline/cache-slot.ts`.

## 5. What can be looked up

One new file `src/core/search/annotations.ts` behind a new group `annotations` of the search door, loaded only by the two verbs and the tool.

**Properties.** Takes the indexed pages, asks the filters of a search which of them the caller may see, reads their live front matter with the reader of the filter, and counts pages per key and value. The comparison is one function used by the filter and by the count, so a count equals the pages the filter admits, also between an edit and the next refresh: a filter judges `type`, `visibility` and `pinned: true` as indexed, and the count asks the same stored columns. `type` and `visibility` are counted by their normalized form, as the filter compares them. A note deleted since the last refresh is in neither listing, though a search may still find it until then. For a caller on another machine a value in a private region is neither listed nor counted, and a stored value counts only while the page states it openly, so its count can be lower than what the filter admits. The four fields in which a handoff records its checkout (`workspace_repository`, `workspace_branch`, `workspace_commit`, `workspace_device`) are left out for that caller. Per key: number of pages, types (`string`, `number`, `boolean`, `list`, told from the written form), the ten most frequent values with their counts, the number of values not shown. `key` lists all values of one key; `min_count` and paging narrow the list only.

**Comments.** Takes the pages whose stored text holds `<!--` or `-->`, reads the live file and returns path, line and text of each comment that contains the given text; without a text, all. A comment inside a code fence is none. For a remote caller, comments inside a `<private>` region are left out. Ordered by path and line, with paging. The first comment of a note that held none is listed after the next refresh.

Both listings cover notes, not the records of the brain store. The scanner for comments lives in `chunker.ts`, beside the rule for code fences it shares. A comment that is never closed is no comment, so nothing is hidden by mistake.

`brain_search_fields` takes `list` (`properties` or `comments`) and is of kind `read`. One tool, because each tool costs every session tokens. It gives keys and values plain, as they are typed into a filter; a value over 512 characters is given by its beginning and marked `cut`.

Cost on 10,000 notes in a warm process, measured: 0.2 s for the properties, 0.25 s for the comments; the search timeout applies to the tool, the two verbs have no limit.

`properties` and `comments` as the first word after `o2b search` are verbs from now on; `o2b search query properties` searches for the word.

## 6. What the pack left out

`ContextPackSkipped` gains `path`, as an item has it. The report gains `truncated`: true exactly when the token budget skipped a candidate. When it is true, `minimum_budget` is the sum of all candidates the query and the guards let through, at the size this run priced them. A character limit and the tail trim have their own reasons and do not set the flag. With the tail trim a smaller budget can do. The sum also holds with a packing policy, where the second lane gets what the first left. A pack with a budget of zero reads nothing and states neither field.

For a remote caller the skipped entries are already limited to pages it may read, and the sum covers only those.

Files: `src/core/delivery/context-pack.ts`, `src/mcp/brain/pack-context-tools.ts`, `src/cli/brain/verbs/context-pack.ts`.

## Data, old versions

1. Nothing is written to the store or the vault. No column and no table is added; schema version 18 stays.
2. No index is changed or built again.
3. Existing fields of all answers stay, except `authoredAt` for a caller on another machine on a page with a private region. New fields are optional in the output schemas.

## Privacy

1. New fields belong to rows the caller already gets. The authoring instant behind the recency of a score is, below local reach, the one the page states openly. A heading path is page text of the same kind as the title; words that match only inside a private region do not choose it below local reach. Like the title, it can show the replaced part of a brain record until a search next looks at the store, when only a part of the record was replaced.
2. Listings and `before_window` ask the same filters as a search before they count or name anything. A withheld page changes no number.
3. A refusal of a rebuild names local paths on the operator's console only.
4. For a token that may only read, the new tool is a read and leaves no trace.

## Cost at session start and in hooks

No hook is changed. The hooks that search (`recall-inject`, `subagent-inject`, `neighbour-updates`) do not set `details`, so their hits carry no new field; the automatic recall gains from part 4 like every search. Neither they nor any existing command or tool loads an added file: the figures in `tests/hooks/hook-load-pins.test.ts`, `tests/cli/search-routes.test.ts` (529 for a query, 419 for an expand) and `tests/mcp/search-routes.test.ts` stay. Only the two new verbs and the new tool load `annotations.ts`; their figures are measured and pinned as new rows. The added tool costs every session its description and schema; the slice states the measured size (`scripts/measure-token-surface.ts`).

## Failure cases

1. The vault root cannot be listed: the refresh keeps everything, the rebuild is refused. A root that is missing or cannot be examined when a run starts stops it with `INVALID_INPUT`, and the index stays as it was.
2. A folder becomes readable again: the next refresh takes its notes as usual, deletions included.
3. A note changed after indexing: the section is worked out from the stored chunks, so it fits the text shown.
4. A note disappears during a listing: it is left out.

## Left out, and why

1. An opening text before each section and a chunk of its own for the text of a parent section: they change every chunk and every vector.
2. An operator grammar for property filters: exact values cover the use, a grammar is a feature of its own.
3. Entities of dropped pages as a separate route: the list in part 3 names the page itself.
4. A comment predicate inside `brain_search`: the listing answers which notes carry a mark, a search needs a query.
5. A filter by record layer: the layer of a record is not in the index.
6. An excerpt per skipped entry of a pack: the path is enough to fetch it.
7. Taking the words of HTML comments out of the text search: it changes the stored text of every index, and an older program that meets such an index would build it again. The listing finds the notes that carry a mark.

## Rejected alternatives

1. Compare sizes before publishing: refuses honest deletions and misses a folder lost beside new notes.
2. Return the stored heading path as it is: wrong for 34 percent of the text lines.
3. A new column with heading marks: a rebuild for everybody, for what can be computed on reading.
4. Section details in every search: hooks would pay for fields they drop.
5. A file of its own for the details: every search command and tool would load one file more than its pinned figure.
6. Older notes among the results of a window: it undoes the filter.
7. Counts from the index table alone: they differ from the filter after an edit and miss five keys.
8. Two new tools instead of one: twice the cost in every session.

## Verification

Task numbers are those of `tasks.md`. No part changes a step of a protocol that has a model under `verification/`: the publication of a rebuilt index keeps its order of steps, and the comparison stands before the first of them.

| Task | Sentence | Level | Check |
| --- | --- | --- | --- |
| 1 | While the live index can be read, a rebuild that could not read a folder or a file under which it holds documents is not published unless the operator passes `--skip-unreadable`; the refusal names the path, and the live index stays byte-identical. | law | `tests/core/search/unread-paths.test.ts` |
| 1 | A refresh deletes no document of a path it could not read, and still deletes the documents of files that are gone. | law | the same file, a property over random trees |
| 1 | A build that is smaller only because notes were deleted is published without a flag. | law | the same file |
| 2 | A hit names the headings above the place of its match, and an expand with that path returns the text of that section only. | example | `tests/core/search/chunker-heading-path.test.ts`, `tests/core/search/card-snippet.test.ts`, `tests/mcp/search-expand-scopes.test.ts` |
| 2 | A hit states when it was filed, when it was authored and what date it is about, each with the name of its source; a missing authored date is `unknown` and never the filing time. | example | `tests/core/search/card-snippet.test.ts` |
| 3 | A search with a start date lists beside its results the notes dated before it that declare no end before it, and its results stay what they are without the list. | example | `tests/core/search/before-window.test.ts` |
| 4 | A shortened query is embedded by its last question, else its last sentence, else its end, never by its beginning, and the answer reports it. | law | `tests/core/search/query-focus.test.ts` |
| 4 | A query under 500 characters that fits the model is embedded unchanged, and nothing is reported. | law | the same file |
| 5 | Every candidate of a context pack is delivered or listed as skipped with its id, tokens, reason and path, never both and never neither. | law | `tests/core/brain/context-pack.test.ts`, a property over random candidates and budgets |
| 5 | `truncated` is true exactly when the token budget skipped a candidate; a filter or a guard does not set it. | law | the same property |
| 5 | The same pack with the stated `minimum_budget` skips nothing for the budget. | law | the same property |
| 6 | The count of a value equals the number of pages the property filter of a search admits for it, at local reach. | law | `tests/core/search/annotations.test.ts`, over every key and value of a generated vault |
| 6 | Paging and a smallest count only narrow the listing: no key or value above it is missing across the pages. | law | the same file |
| 6 | The listing of comments returns exactly the comments outside code fences that hold the asked text. | example | the same file |

Pairs:

1. A live index of twenty notes and one folder that cannot be read: a rebuild is refused and names the folder. The same vault with ten notes deleted: the build of ten is published.
2. A hit under `Setup > Install` names that section and its expand returns it. A hit under `Setup > Usage` of the same chunk names and returns the other.
3. A note with `authored_at`: `authored` with the source `authored_at`. The same note without it: `unknown`.
4. A value dated in March without an end, asked for April: listed before the window. The same value with `valid_until` on 20 March: not listed.
5. A comment on a block: listed. The same comment inside a code fence: not listed.
6. Five candidates of 100 tokens under a budget of 250: two delivered, three skipped, `minimum_budget` 500. Under 500: five delivered, `truncated` false.
7. Three pages with `status: done` and two with `status: open`: the counts are 3 and 2. With a smallest count of 3: only `done`.
8. A long instruction before a question: the question is embedded and the shortening is reported. The question alone: embedded as it is.

Faults the checks must catch:

1. The walk swallows the read error of a folder, so its notes look deleted.
2. The cut of a query keeps the beginning, so the question is dropped.
3. The counts come from the index while the filter reads the files, so they differ after an edit.
4. An entry the budget skipped is missing from the sum, so the stated budget still skips one.

What differs on Windows and macOS: a folder without permission cannot be made on Windows, so the same cases run there through a reader that throws; line ends of a note may be two characters and count for the line of a comment as one end; paths in answers use the separator of the index.
