# Tasks

## 1. Reads before a pass

- [x] 1.1 Read the logs of accepted answers first, up to the last turn of the offer, and keep what was read at the limit or after a failure.
- [x] 1.2 Derive the limit from the time the pass has left; each of the four callers hands it over.
- [x] 1.3 Keep the place of a search that ended early in the scan ledger and go on from it.
- [x] 1.4 Give one new log half of the time that is left, offer it as far as it was read, and name a log no pass has time for.

## 2. Takes of the dream agent

- [x] 2.1 Limit a take by the bytes of its whole answer and lease only what fits.
- [x] 2.2 Hand out a larger item in parts and refuse an answer before the last.
- [x] 2.3 Declare `anthropic/maxResultSizeChars` on the three tools.
- [x] 2.4 Go on with other work when a lease ends between two parts.
- [x] 2.5 Give large items that came back their turn, the one leased longest ago first.

## 3. The hint

- [x] 3.1 Name the cause of `not-reached` from the last run of the dream agent.

## 4. Checks

- [x] 4.1 Tests for each item that fail without the change, with injected time.
- [x] 4.2 Documents, feature catalog and changelog.
- [ ] 4.3 Tests for 1.4, and for how the reads share their time between accepted answers and new logs.
