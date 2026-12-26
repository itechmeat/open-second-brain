# Design

## What a user sees

| Before | After |
|---|---|
| `./Articles/a.md` and `Articles/a.md` give two pages about one file | one page, whichever way the path is written; a page of the older spelling is updated, not copied |
| a write session adds a second source page | refused, and the refusal names the page that exists |
| an article of 2023 taken in today is dated today | with `event_time` it keeps its date, and a search in that month finds it |
| a file read by half counts as done | with `lines_read` below the length of the file nothing is stored, and the file is offered again |
| a distillation says how many claims it holds | it also says which share of the marked blocks is cited, which are not, and which cited ones do not exist |
| nobody notices that a source has changed | the hygiene sweep names page, source and both digests, or says that the source is gone |

## Decisions

### D1. One identity

`sourceIdentity(vault, path)` in `src/core/sources/intake/source-trust.ts` is `vaultShapedIdentity(vault, path)` when the path has the shape of a place in the vault and the result has that shape again, else `normalizeSourceIdentity(path)`. The second condition keeps the verdict of trust: `Articles/../notes.txt` is trusted by its folder, `notes.txt` alone is not, so the first keeps its spelling. The ingest and the distillation take the function where they take the second today. Whether a source is trusted, hidden or archived is judged as before.

An older page may lie under another spelling. After the identity two more names are asked: the spelling as given, and the identity with `./` before it. Those are lookups by name, not a walk. The page found is rewritten in place with the identity as `source_path`. Each candidate is asked at the caller's reach with the check of today, so a page the caller may not read answers as it would under the identity.

A page an earlier version wrote for a third spelling, such as `Articles/../Articles/a.md`, is found only by that spelling. The sweep reports the two pages when both exist. The file name of a page does not change when it is rewritten, so only the identity and `./` lead every spelling to it.

Rejected: collapsing `//` (the sign of an address; it would turn an untrusted spelling into a trusted one), evening out addresses, following symbolic links (the answer would depend on the machine), a walk over all pages at each ingest, merging doubles.

### D2. The write session

An artifact whose frontmatter names the kind of a source page is judged on the text that is to be written: when its `source_path` has a page other than the target, and the target is not itself a page of that source, it is refused with the code `source-has-page`, through the list of errors a session has for a failed attempt. It is asked at the submit and again where the approved text is written, on the final text and before any folder is made. The refusal counts as an attempt, and the message names the ways on: cite the source from a page of another kind, which the same session takes while it has attempts left, or open a session on the page that exists. The caller that is refused gets the name of the page; the record of the session keeps the refusal without it, because the state of a session is shown to everyone who may read its target. A target that already is a page of the source stays writable, so an existing double can be repaired.

`core/brain/notes` may not import `core/sources`, so the check is one more operation of `SessionBindingPolicy`, `primarySourcePage`, handed in by the tool and the commands. A caller that leaves it out is refused by name, like the operations beside it. The implementation walks the folders a session may write to and compares identities, so it finds a page under any name; it is bound to the caller's reach when it is built. It stands in `src/core/sources/ingest/ingest.ts`, which the tools and the commands already take names from.

The session functions are synchronous, so the caller looks first: at the submitted text, at the parked text on an approval, and at the target of a merge. When none names the kind of a source page, it hands in an operation that throws by name and loads nothing.

What the caller may not read counts as absent: a page marked private refuses nothing and is named nowhere, and the second page is then reported by the sweep at local reach. A page in the private partition of the store refuses with `LaneEntryWithheldError`, the fixed answer an ingest gives for one.

The name of the kind moves to a file the notes may import and stays exported where it is.

Rejected: forbidding source pages in sessions altogether (breaks a use that is allowed today); refusing on a page the caller may not read (tells it that the page exists).

### D3. The original date

`event_time` takes `YYYY-MM-DD` or a full ISO 8601 time. The strict reader is the one the tool layer has for the event time of a rule; this change adds the refusal of the future. A time is future when it is later than now; a day is future when it has begun nowhere on earth, that is later than now and 14 hours.

The page gets `authored_at` and `valid_from`, both as given. `created_at` stays the time of the ingest. Recall shows and ranks by the first, a time window asks the second; signals use the same pair. A full time is stored in UTC, because a reader of claims ignores one with an offset. A date at or after a `valid_until` the page keeps is refused by name, or a claim that cites the page would be refused later. An end that has passed is dropped by the ingest, which brings the page back, so it refuses nothing. The refusal of the future stands in the tool; the function behind it checks the form and the end of validity. A later ingest without the argument keeps the date, one with another date replaces it.

`src/core/search/brain-store/ingest.ts` reads the two fields and `valid_until` off a page record and fills the columns that notes fill, those of the event anchor included. No column and no index version is new. The instant of `authored_at` is kept as the page states it: the one reader of the column passes over a date that has not come or lies before 1970, and takes one that has come since. A record that is in the index and does not change is not read again, so it gets its date when it is next written or at a rebuild; source pages with the new fields are written after this change. A lane page and a signal are judged by the dates they state, as in a folder of files; a date added to a signal after its capture is a record of its own and is not read. The window of such a page is declared, not inferred, so a search that leaves the page out by it gives no warning. A rule is judged by the time of its record, as before: it is kept in parts, and the part that ends its validity is not the one that holds its words.

`valid_from` has no end, so the page is also found in a window that begins later, as a note is today. A date before 1970 shows no date on a hit, by a present rule of the index; the window works.

Rejected: a new key and a new kind of anchor (an older version refuses an index with a kind it does not know), only `authored_at` (the window does not see it), the date in `created_at`.

### D4. The read count

The unit is lines, because the tools agents read with count lines. The product measures the length: line feeds, plus one for a last line without one. At local reach that is the file. Below it, it is the text a remote reader is delivered, from which `stripPrivateRegions` has removed the private parts with their lines, so a reader who read all of it is not refused and the number tells nothing it has not seen.

A count below the length, or zero for a file that holds a line, is refused as `source_read_short` with both numbers. A count above it is complete. A count for an address, an absent file, a file out of reach or a format without lines is refused as `source_not_countable`; the first three get the same words. A file without lines is one that does not decode as UTF-8 or holds a zero byte. Both refusals come before the first write, so the source gets no row and the next batch plan offers it. Nothing remembers a half read file anywhere else.

The file is read for the count before the first write and again for the archive and the manifest. When the digests of the two reads differ, the file changed in between: the page states no count and the manifest gets no row, so the next plan offers the file.

A page with a complete count carries `source_lines_read`, except when the count was taken at local reach on a file with a private part: beside the text a remote reader gets, the whole length would tell how long the part is. The answer gives the count all the same. A later ingest without a count takes the line away, because the new text came without that statement. No count behaves as today.

Rejected: demanding a count (breaks every caller of today), bytes (no reading tool shows them), a total given by the caller, a list of half read files.

### D5. Coverage

The answer of a distillation gets `coverage`: `blocks`, `cited`, `percent`, `uncited`, `uncited_total` and `unknown`. A block is a distinct `^id` from `indexBlocks`; the percent is rounded down; `uncited` holds the first 50 ids in source order. Without marked blocks, without bytes and for an excerpt the field is absent. Nothing is written on the page: the figure follows from page and source.

The figure is counted on `textAtReach` of the bytes of the source, not of an excerpt the caller sends; a source that is not UTF-8 has none. The quote check takes the same text, so both answer from what the caller is shown; the digest stays that of the whole file.

Rejected: refusing a claim on an unknown block (changes who may write), counting paragraphs without a mark, a stored figure.

### D6. Changed sources

The archive step of the ingest reads the file and has its digest, so `source_content_hash` on a source page costs no further read. The stamp follows the read, not the copy: a file too large for the archive is stamped too. The step leaves out a source a remote caller may not read; the stamp also leaves out one that holds a private part, because the digest covers the whole file. A page of an HTML, CSV or TSV file carries the digest from its extraction as before.

The detector `freshness`, part of the default sweep, also reads source pages and distillations: `changed` and `missing` as warnings with the action `review`, two pages of one identity as one finding with both paths, and one finding of the level `info` with two numbers: source pages without a digest and the way to get one, and pages that cannot be checked (over the limit, unreadable, about a private source, which no ingest stamps, or past the bound of one sweep). The first number holds only pages whose source is a trusted file of the vault that is there. A page without a digest whose source is gone is `missing`. Pages about addresses are in no finding. `recompile` is not proposed, because a command acts on it, and `scanFreshness` stays as it is, because that command reads it. The digest is `hashBytes` of the raw bytes, as the ingest and the distillation take it. A source several pages name is read once. The sweep can run in an optional hook, so one sweep hashes a bounded number of bytes, in the order of the page paths.

Below local reach the sweep counts and names only pages the caller may read, says nothing about a page whose source is private in whole or in part, and gives no digest and no second number. Local reach is what `privateWithheld()` says. A missing source is not reported there either: it would tell a file that is absent from one that is hidden. The bytes of a source with a private part, and of one that is no text and so may hold one, do not count towards the bound there, or their size would decide which other pages are checked. Each is read up to the limit of an ingest. A title holds no path below local reach.

Rejected: the manifest as the stamp (false findings with two machines), the digest of the archive (differs when a secret was removed), a detector of its own, a check at every search.

### D7. Text that only has to be found

A note already does this, and a Markdown file of the vault is searchable without an ingest. The description of `brain_ingest_source` says so in one sentence. An example test holds the documented way.

### D8. Forgetting

A page of an older spelling that an ingest rewrites carries the identity afterwards, while a page of an entity still cites the older spelling. A comparison of spellings would leave one of them behind, whichever is named. So forgetting reduces both sides, the source it is given and every `source_path`, link, `session_ref` and manifest row it meets, to the path in the vault they name (`vaultShapedIdentity`, else `normalizeSourceIdentity`). It does not take `sourceIdentity`: that one keeps a spelling its verdict of trust rests on, and what is forgotten is the file. The rarer spelling of an earlier version falls under the same comparison. An address is compared as written, a file at the top of the vault without its `./`, and a path that ends at the vault itself names no source. Whether the caller may read the source is asked of the reduced path, before a manifest row is named or removed. A page that cites two sources is reported and not removed, as before, and what the caller may not read stays unnamed.

Forgetting a note compares the path as written, as before: a note is named by its place, and its links have two forms of their own.

## Verification

No protocol model under `verification/` covers the ingest, a distillation or the index, and none is touched: pages and records are written by the present writers.

| Statement | Level | Proof |
|---|---|---|
| For any order of ingests of one vault document, spelled in any way that names it, with no older page or one an earlier version wrote for the identity or for `./` before it, one trusted source page exists, at one path | law | `tests/core/brain/ingest/source-identity-law.test.ts`, property test over real vaults on a file machine and a store machine; planted fault: compare spellings; counters: two spellings, an older page, a citing page |
| A write session adds no second source page: refused at the submit and at the approval, while a page that only cites the source and a rewrite of the source page are accepted | law | `tests/core/brain/write-session/source-page.test.ts`; planted fault: compare the paths of the pages, so a second page under another name passes |
| A count is accepted if and only if it is at least the measured length and not a zero for a file with a line; after a refusal every file of vault and store is as before | law | `tests/core/brain/ingest/ingest-read-count.test.ts`, property test over drawn files; planted fault: a total from the caller; counters: refused, accepted, one below, one above |
| An article with its date is found in its month and not before | example | `tests/mcp/ingest-event-time.test.ts`, `tests/core/search/brain-store-dates.test.ts`, on both kinds of machine |
| Forgetting a source by any spelling that names it leaves no page of it alone, whichever spelling each page was written under, and leaves the pages and manifest rows of other sources | law | `tests/core/brain/source-cleanup-identity.test.ts`, property test over drawn spellings and files; planted fault: compare spellings; counters: a page of another spelling than the one asked, two spellings on a page, a page that only mentions the source, an older manifest row |
| Four of ten blocks give 40 percent and six ids, a fifth gives 50 and five | example | `tests/core/brain/distill/distill-source-coverage.test.ts` |
| One byte changed, one removed, one unchanged: reported as changed, missing, not at all | example | `tests/core/brain/source-staleness.test.ts` |

A property test fails when its planted fault passes and when a counter stays at zero.

## Work by owner

| Part | Owner | Files | Door and imports | Loads | Census and generated |
|---|---|---|---|---|---|
| D1 | `core/sources` | `intake/source-trust.ts`, `ingest/ingest.ts`, `distill/distill-source.ts` | inside the unit | none new | boundary records if a line moves |
| D2 | `core/brain/notes`, `core/sources` | `write-session/engine.ts`, `ingest/ingest.ts`; callers `src/mcp/rule-claims-operations.ts`, `src/mcp/brain/context-session-tools.ts`, `src/cli/brain/helpers.ts`, verbs `session.ts`, `panel.ts` | the operation is handed in; no import from notes to sources; the callers load `ingest.ts`, a file of both their lists, on demand | none new on a route whose artifact has another kind | `boundaries/callers` stays or shrinks |
| D3 | `mcp`, `core/sources`, `core/search` | `src/mcp/coerce.ts`, ingest tools, `ingest.ts`, `brain-store/ingest.ts`, `pipeline/event-time.ts` | present imports; the readers of dates come from files the index loads already | none new | MCP surface |
| D4 | `core/sources`, `mcp` | `ingest/source-read.ts`, `ingest/ingest.ts`, ingest tools, `tool-error-codes.ts` | inside the unit | none new | MCP surface |
| D5 | `core/sources` | `distill/distill-source.ts`, `src/mcp/brain/distill-tools.ts`, `src/cli/brain/verbs/distill.ts` | inside the unit | none new | census of readers of private pages if the test asks |
| D6 | `core/sources`, `core/upkeep` | `ingest/ingest.ts`, `hygiene/detectors/freshness.ts` | the detectors beside it import `core/sources` already | none new for the sweep and its hook | golden store, census of readers of private pages |
| D8 | `core/sources` | `source-cleanup.ts` | inside the unit | none new | none |

New writes to disk: none. State at module level: none.

## Data and older versions

New keys on a page: `authored_at`, `valid_from`, `source_lines_read`, and `source_content_hash` for formats that lacked it. An older version keeps keys it does not know at its own ingest and drops the digest, which is among the keys it renews; the page then counts as not checkable until the next ingest here. The first ingest of an unchanged source after the update adds the digest to the page, the second changes nothing but `updated_at`, as today. A day accepted because it has begun somewhere can lie some hours ahead of the machine; one arm of the search passes over the page until then, and a hit shows no date until then. No migration.

## Windows and macOS

An identity uses `/` whatever the separator of the machine, and a path is evened out by the rules of the vault, not of the platform. A line count goes by line feeds, so CRLF and LF give the same number. A test that takes away the right to read is skipped where the platform has no such right, and stands beside one that covers the case by size. No test relies on two names that differ in case.

## Failure cases

| Case | Answer |
|---|---|
| the file grows between the count and the page | the page states no count, the manifest gets no row, and the next plan offers the file |
| two processes take in one source at once | the same page, as today |
| pages under both spellings exist | the one of the identity is updated, the other is reported |
| the page waits for a review | the open entry is reused, as today; one that an earlier version staged under another spelling is not looked up, and the sweep reports the two once both are published |
| a session wrote a source page under another name first | a later ingest does not find it by name; the sweep reports the two |
| two sessions write two pages of one source at the same moment | both can pass, as a lock holds one path; the sweep reports the two |
| the source stands on another machine of a synced vault | `missing` on this one; the finding says that it may be there |
| the operation is missing in a write session | refused by name, nothing committed |
