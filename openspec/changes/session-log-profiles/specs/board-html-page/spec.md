# board-html-page Specification Delta

## MODIFIED Requirements

### Requirement: A lost private partition removes the page without the store

When the private partition's store marker is gone before the leave has run, the page and its stamp SHALL be removed and nothing published: by the publisher, and, since no store can be opened then, first by every board command, by the automatic view pass at session start and after a dream pass, by the dream owner gate before it inspects the store, and by the leave, none of which opens the store for it. The same purge SHALL remove the board's device-local index of transcript paths a hook was handed (`board/session-paths.json`), whether or not a page was ever written, under the index's lock, tried once: while a writer holds that lock the purge SHALL leave the index in place, answer for the page as before, and remove the index on a later pass.

#### Scenario: The private partition lost before the leave

- **WHEN** the private partition's store marker was removed by hand, the leave has not run, and a show on this machine would rewrite the page
- **THEN** the publisher removes the page and its stamp and writes nothing

#### Scenario: The private partition lost and no store can be opened

- **WHEN** the HTML page holds cards, the private partition's store marker was removed by hand, the leave has not run, and the user then runs a board command, or a session starts, or a dream pass runs, on this machine
- **THEN** the page and its stamp are removed before the store is opened, although the store can no longer be opened and the command reports why

#### Scenario: A live dream pass on a store-only machine

- **WHEN** the HTML page holds cards on a store-only or vault-less machine, the private partition's store marker was removed by hand, the leave has not run, and a live dream pass starts
- **THEN** the dream owner gate removes the page and its stamp before it inspects the store, and the pass then stops with the store's refusal

#### Scenario: The index goes with the page

- **GIVEN** a store that never had a page and whose device state holds `board/session-paths.json`, and no writer holds the index's lock
- **WHEN** the private partition's store marker is removed by hand and the purge runs
- **THEN** the index is removed and the purge returns `false`, as no page was there

#### Scenario: A writer holds the index's lock at the purge

- **GIVEN** the HTML page holds cards and a writer holds the lock of `board/session-paths.json`
- **WHEN** the private partition's store marker is removed by hand and the purge runs
- **THEN** the page and its stamp are removed and the purge returns `true`, the index stays, and a later pass, once the lock is free, removes it
