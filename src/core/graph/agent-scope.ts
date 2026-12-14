/**
 * Agent-ownership recall isolation. The bodies are facts of the kernel
 * paths module (`core/paths/agent-scope.ts`), re-exported here by name
 * so every importer keeps its path. The docblocks live with the bodies
 * there.
 */

export {
  isOwnerVisible,
  normalizeAgentScope,
  OWNER_UNRESOLVED,
  ownerStampFor,
  ownerToken,
  pageOwner,
} from "../paths/index.ts";
