# Design

## Decision 1. A second reader for dates that are kept

Most other date arguments of the tools choose what an answer shows, and a loose form there stores nothing. The exception is `now` of `brain_dream`, which dates a live pass; it keeps the loose reader and is left to a change of its own. A date that is stored gets a reader of its own, and other arguments that are stored can use it later.

## Decision 2. What stays accepted

Every form that was stored rightly stays: the day, a time with `Z` or an offset, small letters or a space in place of `T`, spaces around the date, and a year written with six digits. A year or a month alone is refused, because storing it names a day nobody gave.

## Decision 3. A time without a zone is UTC

It was read in the time zone of the machine, which can move it to the day before. The dates a note carries are read as UTC as well.
