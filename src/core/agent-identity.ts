/**
 * Agent identity spelling. The bodies are facts of the kernel paths
 * module (`core/paths/agent-identity.ts`), re-exported here by name so
 * every importer keeps its path. The docblocks live with the bodies
 * there.
 */

export {
  delegatedAgentName,
  deriveRuntimeAgentName,
  normalizeAgentArgument,
  PLACEHOLDER_AGENT_VALUES,
} from "./paths/index.ts";
