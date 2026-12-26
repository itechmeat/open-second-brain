# Proposal

## Why

Capture takes text the host wrote for the words of the person, loses an event whose write was refused, and does its work while the host waits. Codex stops it at the end of a session after 3 seconds.

## What Changes

1. Host blocks and turns the host wrote no longer reach the miners, live and on import.
2. A captured event waits in a folder of this device until its capture has succeeded.
3. The capture hook writes the event and returns. A process of its own does the work.
4. A session end starts one hook instead of three.

## Capabilities

### New Capabilities

- `captured-words`: which text of a user turn counts as the person's words.
- `capture-outbox`: how a captured event reaches the store, whatever happens to the host, the hook or the store.

## Impact

1. Code: `src/core/text/`, `src/core/brain/sessions/`, `src/core/brain/session-lifecycle.ts`, `src/core/delivery/`, `src/core/brain/doctor/`, `src/core/brain/runtime-notices.ts`, `src/core/install/`, `hooks/session-capture.ts`, `hooks/session-resume.ts`, `hooks/hooks.json`.
2. A new protocol model `verification/capture-outbox/`.
3. Built again: the OpenClaw bundle, the Codex mirror, the catalog index, the package list.
4. No command, tool, setting or skill is added.
