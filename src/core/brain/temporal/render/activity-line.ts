// The pure activity rendering helper lives in the search module
// (`core/search/activity-line.ts`), below the delivery and search callers
// that share it; this path keeps its exports by name.
export {
  ACTIVITY_MARKER,
  renderActivityLine,
  renderActivityTimeline,
} from "../../../search/activity-line.ts";
export type { ActivityKind, ActivityItem } from "../../../search/activity-line.ts";
