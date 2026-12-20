/**
 * Every owner that registers commands. The order of this list does not
 * matter: positions in each registration decide the order of siblings.
 */

import { COMMAND_REGISTRATIONS as AUDIT } from "./core/audit.ts";
import { COMMAND_REGISTRATIONS as BOARD } from "./core/board.ts";
import { COMMAND_REGISTRATIONS as BRAIN_DOCTOR } from "./core/brain/doctor.ts";
import { COMMAND_REGISTRATIONS as BRAIN_LINK_GRAPH } from "./core/brain/link-graph.ts";
import { COMMAND_REGISTRATIONS as BRAIN_NOTES } from "./core/brain/notes.ts";
import { COMMAND_REGISTRATIONS as BRAIN_POLICY } from "./core/brain/policy.ts";
import { COMMAND_REGISTRATIONS as BRAIN_PORTABILITY } from "./core/brain/portability.ts";
import { COMMAND_REGISTRATIONS as BRAIN_SECRETS } from "./core/brain/secrets.ts";
import { COMMAND_REGISTRATIONS as BRAIN_SESSIONS } from "./core/brain/sessions.ts";
import { COMMAND_REGISTRATIONS as CLAIMS } from "./core/claims.ts";
import { COMMAND_REGISTRATIONS as CLI } from "./cli.ts";
import { COMMAND_REGISTRATIONS as COMMITMENTS } from "./core/commitments.ts";
import { COMMAND_REGISTRATIONS as DECISION_MODEL } from "./core/decision-model.ts";
import { COMMAND_REGISTRATIONS as DELIVERY } from "./core/delivery.ts";
import { COMMAND_REGISTRATIONS as DREAM } from "./core/dream.ts";
import { COMMAND_REGISTRATIONS as GRAPH } from "./core/graph.ts";
import { COMMAND_REGISTRATIONS as INSTALL } from "./core/install.ts";
import { COMMAND_REGISTRATIONS as MACHINE } from "./core/runtime.ts";
import { COMMAND_REGISTRATIONS as MAINTENANCE } from "./core/maintenance.ts";
import { COMMAND_REGISTRATIONS as PAGES } from "./core/pages.ts";
import { COMMAND_REGISTRATIONS as PATHS } from "./core/paths.ts";
import { COMMAND_REGISTRATIONS as PROJECT_HISTORY } from "./core/project-history.ts";
import { COMMAND_REGISTRATIONS as PULSE } from "./core/pulse.ts";
import { COMMAND_REGISTRATIONS as REPAIRS } from "./core/repairs.ts";
import { COMMAND_REGISTRATIONS as RULES } from "./core/rules.ts";
import { COMMAND_REGISTRATIONS as SEARCH } from "./core/search.ts";
import { COMMAND_REGISTRATIONS as SERVING } from "./core/serving.ts";
import { COMMAND_REGISTRATIONS as SNAPSHOTS } from "./core/snapshots.ts";
import { COMMAND_REGISTRATIONS as SOURCES } from "./core/sources.ts";
import { COMMAND_REGISTRATIONS as STORE } from "./core/store.ts";
import { COMMAND_REGISTRATIONS as STORE_MIGRATION } from "./core/store-migration.ts";
import { COMMAND_REGISTRATIONS as SURFACE } from "./core/surface.ts";
import { COMMAND_REGISTRATIONS as TOPICS } from "./core/topics.ts";
import { COMMAND_REGISTRATIONS as UPKEEP } from "./core/upkeep.ts";
import { COMMAND_REGISTRATIONS as VIEW } from "./core/view.ts";
import type { CliRegistration } from "./compose.ts";

export const COMMAND_OWNERS: ReadonlyArray<ReadonlyArray<CliRegistration>> = [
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
  CLI,
  COMMITMENTS,
  DECISION_MODEL,
  DELIVERY,
  DREAM,
  GRAPH,
  INSTALL,
  MACHINE,
  MAINTENANCE,
  PAGES,
  PATHS,
  PROJECT_HISTORY,
  PULSE,
  REPAIRS,
  RULES,
  SEARCH,
  SERVING,
  SNAPSHOTS,
  SOURCES,
  STORE,
  STORE_MIGRATION,
  SURFACE,
  TOPICS,
  UPKEEP,
  VIEW,
];
