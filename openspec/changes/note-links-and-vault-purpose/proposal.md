# Note links and the purpose of a vault

## Why

The links between notes are in the search index, and no tool gives them to an agent for an ordinary note: `brain_backlinks` answers for pages of the brain, and the other tools of the graph return counts, clusters and proposals. An agent that wants to know how two notes hang together reads page after page.

An agent with two servers for two vaults reads the same handshake twice and cannot tell which vault is for what. The owner can say it in the vault's instruction file, and the handshake does not pass it on.

## What Changes

1. A new reading tool `brain_note_links`: the notes linked to one note in both directions, and the shortest chain of links between two notes.
2. The handshake names the purpose the owner wrote in the front matter of the vault's instruction file.

## Capabilities

New: `note-links`, `vault-purpose`. Modified: none.

## Impact

`src/core/brain/link-graph/`, `src/core/search/` (two reads of the store, the test for links in open text), `src/mcp/brain/`, `src/mcp/instructions.ts`, `src/mcp/instruction-segments.ts`, `src/mcp/server.ts`, `src/core/brain/vault-instruction-file.ts`, the MCP snapshots, `docs/mcp.md`, the catalog. No setting, no hook, no command, no stored data, no change of the index.
