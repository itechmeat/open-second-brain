# Proposal

## Why

Three choices about who may read or write cannot be stated, or fail without a word. A page with `visiblity: private` is stored and open to every reader. Every program Open Second Brain is installed into may write, and taking the writer entry out by hand is reported as damage. The owner cannot name words that only they know to be sensitive, such as the name of a client or a project number, so exports and stored tool results show them.

## What Changes

1. A write by a tool that sets a misspelled visibility key is refused, and the key is named.
2. A server can be started to read only, by `o2b mcp --read-only` or by a variable, and an install can choose this for one program. Updates and checks keep the choice. To let that program write again is the owner's command.
3. The owner can declare patterns of words that are hidden, each with its exceptions, in exports, in parked tool results and in activity rows. An entry that cannot be used is refused when it is given and named by the doctor, and never stops a write, a row or an export.

Nothing changes for a user who misspells no key, asks for no read-only seat and declares no pattern.

## Capabilities

### New Capabilities

- `misspelled-visibility-key`: which keys are refused as a near miss, and where.
- `read-only-seat`: a server and an install that only read.
- `declared-redaction-patterns`: the owner's own patterns, what they hide and what they cannot do.

### Modified Capabilities

- `owner-verbs`: the commands that let a program write again and that change the list of patterns.

## Impact

- `src/core/paths/privacy-markers.ts`, `src/core/text/`, `src/core/brain/notes/` and `src/core/upkeep/page-lint.ts` (the misspelled key).
- `src/mcp/token-access.ts`, `src/mcp/server.ts`, `src/cli/dispatch.ts` (the server that only reads).
- `src/core/install/` with its adapters, `src/cli/install/install.ts`, `src/cli/setup.ts` (the seat).
- `src/core/redactor.ts`, `src/core/config.ts`, `src/core/egress/guard.ts`, the places that store tool results, payloads and activity rows, a new command `o2b brain redaction`, one doctor check (the patterns).
- `src/core/store/constants.ts` (the owner's commands).
- One optional field in the install record and one optional key in the machine configuration. No new store record, no migration, nothing stored is rewritten.
- No command, hook or tool that exists loads another file.
