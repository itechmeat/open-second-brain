# Tasks

## 1. Payload collection

- [x] 1.1 Failing tests: a payload named only by a shared or private store record, an unreadable page, an unreadable folder, a damaged shard, a lost partition
- [x] 1.2 Count references in the held partitions and the machine's own state
- [x] 1.3 Report unread places, name no orphan while there is one, exit 1 from the gc
- [x] 1.4 Doctor finding `payload-scan-incomplete`, with the reach rule and its test

## 2. Page field edits

- [x] 2.1 Failing test: heal keeps comments, nested values and block text
- [x] 2.2 The editor, the strict page read and the guarded write, with tests
- [x] 2.3 Move the heal step and the other writers of single fields

## 3. Refusals and freshness

- [x] 3.1 Failing test and correction: `lint` and `payload gc` on a frozen vault
- [x] 3.2 Failing test and correction: a source in a closed folder is unreadable, not gone

## 4. Documentation

- [x] 4.1 Command reference and help text

## 5. Further places

- [x] 5.1 Failing tests and correction: every bound vault, a vault that is away, an unreadable binding list
- [x] 5.2 Failing tests and correction: read a linked folder outside once, and let the operator vouch for a place
- [x] 5.3 Failing test and correction: list and remove payloads under the config the references are counted with
- [x] 5.4 Failing tests and correction: name unread pages in the wikilink pass and refuse the apply
- [x] 5.5 Failing tests and correction: name the pages the backfill and the session reference repair pass over
- [x] 5.6 Failing test and correction: name the vaults whose pages were read, and state the limit in the help
