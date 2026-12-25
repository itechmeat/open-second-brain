# Proposal

## Why

An import gives a file the time of the import, and a page, a rule and the pinned context are decided by authority, then time. A file that was left in the vault and never imported therefore replaced a text that a person, an agent or a session had written in the store after it, as soon as some machine imported it. A file that records a decision of a person also came back over a removal by a person.

## What Changes

- An item of which the store holds a later text, or a later removal, is imported as an earlier version: once, with its mark, at the weakest authority.
- The result of the import and of a migration names such files, also after a run that was stopped and went on.
- An item waits while the store has a record whose text has not arrived and may be a later one of it. A page the store holds nothing of comes in at once, below that text.
- An item the store holds as private is imported as private, and a private file makes its page private also when its text is the older one.
- The time of a record is that of the machine that wrote it, also beside a machine whose clock is ahead.
- Files an import that ran by itself set aside are named by doctor and by the next run a person starts.
- A page created where an agent's removal left a file keeps its text, also when the clock of the machine that removed it is ahead.
- Nothing changes for a file the store holds nothing later of, for a log or ledger line and for a signal.

## Capabilities

### New Capabilities

- `import-order`: what an imported file wins over.

### Modified Capabilities

None.

## Impact

- `src/core/store-migration/` and the report of `o2b brain migrate-store`.
- `src/core/store/FORMAT.md` and `docs/brain-store.md`.
