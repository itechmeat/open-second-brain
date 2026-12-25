# Proposal

## Why

A host cannot tell a tool that reads from one that deletes, so it treats all of them as dangerous. A refused call often does not say what the tool accepts. Several memories need several calls, and a signal cannot be read by its id at all. A retired skill is offered beside the one that replaced it.

## What Changes

1. Every tool in `tools/list` carries `annotations`.
2. A refused call shows a call to send or the names the tool accepts.
3. `brain_query` takes `ids`.
4. **Changed:** `brain_query` with more than one selector is answered by the narrowest that finds something. It was refused.
5. A skill marked `deprecated` is no longer offered, stays readable and shows the mark.

## Capabilities

New: `tool-annotations`, `call-guidance`, `memory-query-selectors`, `skill-retirement`. Modified: none.

## Impact

`src/mcp/server.ts`, `src/mcp/registrations/`, `src/mcp/argument-guard.ts`, `src/mcp/coerce.ts`, `src/mcp/brain/query-tools.ts`, `src/core/surface/skills.ts`, `src/core/surface/skill-attach.ts`, `src/mcp/skill-tools.ts`, the MCP snapshots, the Hermes copy of the schema, `docs/mcp.md`, the catalog. No setting, no hook, no stored data.
