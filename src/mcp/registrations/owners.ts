/**
 * Every owner that registers tools. The order of this list does not
 * matter: positions in each registration decide every order.
 */

import { TOOL_REGISTRATIONS as AUDIT } from "./core/audit.ts";
import { TOOL_REGISTRATIONS as BOARD } from "./core/board.ts";
import { TOOL_REGISTRATIONS as BRAIN_DOCTOR } from "./core/brain/doctor.ts";
import { TOOL_REGISTRATIONS as BRAIN_LINK_GRAPH } from "./core/brain/link-graph.ts";
import { TOOL_REGISTRATIONS as BRAIN_NOTES } from "./core/brain/notes.ts";
import { TOOL_REGISTRATIONS as BRAIN_POLICY } from "./core/brain/policy.ts";
import { TOOL_REGISTRATIONS as BRAIN_PORTABILITY } from "./core/brain/portability.ts";
import { TOOL_REGISTRATIONS as BRAIN_SECRETS } from "./core/brain/secrets.ts";
import { TOOL_REGISTRATIONS as BRAIN_SESSIONS } from "./core/brain/sessions.ts";
import { TOOL_REGISTRATIONS as CLAIMS } from "./core/claims.ts";
import { TOOL_REGISTRATIONS as COMMITMENTS } from "./core/commitments.ts";
import { TOOL_REGISTRATIONS as DELIVERY } from "./core/delivery.ts";
import { TOOL_REGISTRATIONS as DREAM } from "./core/dream.ts";
import { TOOL_REGISTRATIONS as GRAPH } from "./core/graph.ts";
import { TOOL_REGISTRATIONS as INSTALL } from "./core/install.ts";
import { TOOL_REGISTRATIONS as MACHINE } from "./core/runtime.ts";
import { TOOL_REGISTRATIONS as MCP } from "./mcp.ts";
import { TOOL_REGISTRATIONS as PATHS } from "./core/paths.ts";
import { TOOL_REGISTRATIONS as PROJECT_HISTORY } from "./core/project-history.ts";
import { TOOL_REGISTRATIONS as PULSE } from "./core/pulse.ts";
import { TOOL_REGISTRATIONS as RULES } from "./core/rules.ts";
import { TOOL_REGISTRATIONS as SEARCH } from "./core/search.ts";
import { TOOL_REGISTRATIONS as SERVING } from "./core/serving.ts";
import { TOOL_REGISTRATIONS as SOURCES } from "./core/sources.ts";
import { TOOL_REGISTRATIONS as SURFACE } from "./core/surface.ts";
import { TOOL_REGISTRATIONS as TOPICS } from "./core/topics.ts";
import { TOOL_REGISTRATIONS as UPKEEP } from "./core/upkeep.ts";
import type { ToolRegistration } from "./compose.ts";

export const TOOL_OWNERS: ReadonlyArray<ReadonlyArray<ToolRegistration>> = [
  AUDIT,
  BOARD,
  BRAIN_DOCTOR,
  BRAIN_LINK_GRAPH,
  BRAIN_NOTES,
  BRAIN_POLICY,
  BRAIN_PORTABILITY,
  BRAIN_SECRETS,
  BRAIN_SESSIONS,
  CLAIMS,
  COMMITMENTS,
  DELIVERY,
  DREAM,
  GRAPH,
  INSTALL,
  MACHINE,
  MCP,
  PATHS,
  PROJECT_HISTORY,
  PULSE,
  RULES,
  SEARCH,
  SERVING,
  SOURCES,
  SURFACE,
  TOPICS,
  UPKEEP,
];
