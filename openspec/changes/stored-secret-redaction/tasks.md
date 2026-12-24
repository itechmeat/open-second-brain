# Tasks

Each check is seen to fail on the code without the change it guards.

## 1. Settings tables

- [x] 1.1 Failing properties: a value beside a credential name is hidden in the note, a value beside any other name or beside a sentence stays, both layouts, with and without a header, private regions across rows
- [x] 1.2 Read rows as settings in `src/core/sources/ingest/table-note.ts`, from the source cells
- [x] 1.3 Failing property: the archived copy of a table differs from the source only in the hidden cells
- [x] 1.4 Hide the same cells before the source is archived

## 2. Names that declare a credential

- [x] 2.1 Failing properties: a field with a credential name is stored hidden for every type of value and keeps its private mark, the field names the product writes stay, references in `by_source` and `verdicts` stay
- [x] 2.2 One test `keyHidesValue` in `src/core/redactor.ts`, used by the audit trail, the tables and the stored rows
- [x] 2.3 Hide by name in `src/core/audit/continuity/redaction.ts`, with the sibling and argument shapes of the export

## 3. Shapes the redactor reads

- [x] 3.1 Failing property and correction: a value hidden with token redaction off is hidden with it on
- [x] 3.2 Failing properties and correction: a credential after a colour code, and nothing shown that was hidden before
- [x] 3.3 Failing properties and correction: password share links
- [x] 3.4 Time check on hostile input for each rule, and the comparison with the frozen earlier redactor

## 4. Sign-in secrets in received text

- [x] 4.1 Failing properties: codes and login links are found, ordinary numbers, sentences and links stay, a private region beside a link stays closed
- [x] 4.2 `stripSignInSecrets` with its named word list
- [x] 4.3 Failing test and correction: captures
- [x] 4.4 Failing tests and correction: one reading of a stored turn for import with its resumed part, session hooks, handoff note and its rebuild; filters and boundaries judge the original
- [x] 4.5 Failing tests and correction: activity rows and stored session payloads
- [x] 4.6 Failing tests and correction: ingested sources, page and archived copy; the source file keeps its bytes
- [x] 4.7 A search of every file of a scratch vault and store for the synthetic code

## 5. Login cookies and the `--json` envelope

- [x] 5.1 Failing properties and correction: names, layouts and glued arguments; text about cookies stays
- [x] 5.2 Failing property and correction: a tree hides what the text of that tree hides, in an export and in a stored row
- [x] 5.3 Failing test and correction: the `--json` envelope uses the common redactor

## 6. Documentation

- [x] 6.1 `docs/architecture.md`, `docs/how-it-works.md`, `docs/catalog/trust.json` and the generated index
- [x] 6.2 `CHANGELOG.md` under Unreleased
- [x] 6.3 Build `openclaw/index.js` again
