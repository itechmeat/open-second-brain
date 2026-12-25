# Proposal

## Why

Text that reaches the memory is served by search, copied by sync and written into exports. A credential in it should be hidden before it is stored, wherever the text comes from and whatever stands around it.

## What Changes

1. A table that lists settings and their values is stored with the value hidden when the setting is named as a credential, in the note and in the archived copy of the source.
2. A stored activity row hides the value of a field named as a credential, whatever the value looks like.
3. The value of an assignment that stands by itself, hidden with token redaction off, is hidden with it on.
4. A credential that follows a terminal colour code is hidden like any other.
5. A share link of 1Password, Bitwarden Send, Proton Pass, Keeper or Yopass keeps its address and loses its key.
6. One-time codes and login links are taken out of received text before it is stored: captured messages, session transcripts and what is made from them, and ingested sources. The source file itself is not changed.
7. A login cookie is hidden in more names and layouts, and in a tree of values as in its text.
8. The `--json` envelope of commands without a JSON form of their own uses the common redactor.

## Capabilities

### New Capabilities

- `secret-redaction`: which credentials are hidden in stored text, and which ordinary text stays.

## Impact

1. Code: `src/core/redactor.ts`, `src/core/audit/continuity/redaction.ts`, `src/core/reliability/audit.ts`, `src/core/sources/ingest/table-note.ts`, `src/core/sources/ingest/extract-source.ts`, `src/core/sources/ingest/extract-html.ts`, `src/core/sources/ingest/ingest.ts`, `src/core/sources/capture/capture-note.ts`, `src/core/brain/sessions/`, `src/core/brain/session-recall.ts`, `src/core/brain/session-lifecycle.ts`, `src/core/brain/session-summary.ts`, `src/core/brain/session-checkpoint.ts`, `src/core/brain/payload-registry.ts`, `src/core/brain/link-graph/session-mining.ts`, `src/core/claims/fact-extract.ts`, `src/core/audit/gate-telemetry.ts`, `src/core/audit/generation-reports.ts`, `src/core/delivery/handoff.ts`, `src/core/delivery/pre-compact-extract.ts`, `src/core/delivery/post-compact-audit.ts`, `src/cli/json-helpers.ts`.
2. Built again: `openclaw/index.js` and the catalog index.
3. No setting, command or tool is added. The placeholder in the `--json` envelope of commands without a JSON form of their own becomes the common one.
