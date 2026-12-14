/**
 * How far the caller of this process had to reach to get here. The
 * bodies are facts of the kernel paths module
 * (`core/paths/transport-reach.ts`), re-exported here by name so every
 * importer keeps its path. The docblocks live with the bodies there.
 */

export {
  isTransportReach,
  MAINTENANCE_LANE_REACH,
  resolvedTransportReach,
  TRANSPORT_REACH,
  TRANSPORT_REACHES,
} from "../paths/index.ts";
export type { TransportReach } from "../paths/index.ts";
