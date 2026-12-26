# Proposal

## Why

One document of the vault can hold several source pages, because a path written in another way counts as another source, and forgetting the document then leaves a page behind. An article of an earlier year is dated on the day it was taken in. A document read by half counts as done. A distillation does not say what it leaves out, and nobody learns that a source has changed since its page was written.

## What Changes

1. A document of the vault has one source page and one distillation, whichever way its path is written. A write session cannot add a second source page.
2. An ingest takes the original date of a source. Search shows it and finds the page by it, on a machine that keeps its brain in a store too.
3. An ingest takes the number of lines that were read and refuses a number below the length of the file. An ingest without the number behaves as before.
4. A distillation reports the share of the marked blocks its claims cite, and which it leaves out.
5. The hygiene sweep reports source pages and distillations whose source changed or is gone, and two pages of one source.
6. Forgetting a source finds its pages under any spelling of its path.
7. The quote check of a distillation reads only the text its caller is shown, as the new figures do.

Without the two new arguments a call behaves as today, apart from the spelling of the path and one more line on the page.

## What it does not give

- A path is not evened out further than its `.` and `..` segments. Two addresses that differ in a slash or in the part after `#` stay two sources.
- Two pages of one source that exist already are reported and never merged.
- A count is a guard against forgetting. A caller that sends a false number is believed.
- A page an earlier version wrote for a rarer spelling, such as `Articles/../Articles/a.md`, is not updated by an ingest of the plain path. The sweep names both pages, and forgetting the source removes both.
- A rule is judged by the time of its record, as before, on a machine that keeps its brain in a store: it is kept in parts, and its window is not in the part with its words. A signal is judged there by the dates it was captured with, not by one added to it later.
- A file at the top of the vault that is no note, such as `notes.txt`, and a file below a top folder with a dot in its name, such as `v1.2/a.md`, are not taken for a place in the vault, as before. Each spelling of one keeps its own page. Forgetting it takes any spelling.
- There is no second way to take in text that only has to be found: a note does that, and the description of the ingest now says so.

## Capabilities

### New Capabilities

- `source-identity`: one page for one document.
- `source-event-time`: the original date of a source.
- `source-read-count`: the number of lines that were read.
- `distillation-coverage`: what a distillation cites and leaves out.
- `source-staleness`: pages whose source changed.

### Modified Capabilities

None.

## Impact

- `src/core/sources` (ingest, distillation, identity, forgetting), `src/core/brain/notes/write-session`, `src/core/search/brain-store`, `src/core/upkeep/hygiene`, the tools and commands over them.
- New keys on a source page: `authored_at`, `valid_from`, `source_lines_read`, and `source_content_hash` for formats that lacked it. No migration and no new version of the index.
- Nothing is deleted, no authority changes, and no command, tool or hook loads more files than before, except the submit or approval of a write session whose text is a source page: it loads the ingest for the lookup.
