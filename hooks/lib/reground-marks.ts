/**
 * Whose text a queue of undelivered start text parts holds (design D14 of the
 * change lighter-faster-context): the project and the note origin of the folder
 * the session started in. The start writes these marks beside the queue and the
 * carrier (`reground-deliver.ts`) asks them of the folder an event came from, so
 * the rules and the pinned note of one project never reach work in another.
 */

import { createHash } from "node:crypto";

import { projectOriginOf, projectPlaceOf } from "../../src/core/brain/project-identity.ts";
import { callerLinkConfigPaths } from "../../src/core/config.ts";
import type { RegroundMarks } from "./reground-queue.ts";

/**
 * The form of a queued text. Raised whenever what a start text may hold
 * changes, the choice of its rules (`RULE_CHOICE_VERSION`) included, so that no
 * part an older version queued is delivered after an update.
 */
export const REGROUND_QUEUE_VERSION = 2;

/**
 * The marks of a session in `workspaceDir`. Throws when its project cannot be
 * asked for or its origin is not certain: at an event the queue then waits.
 */
export function regroundMarks(workspaceDir: string, vault: string): RegroundMarks {
  const place = projectPlaceOf(workspaceDir, vault, { configPaths: callerLinkConfigPaths() });
  if (place === null) return { project: null, version: REGROUND_QUEUE_VERSION };
  // The queue never leaves this machine, so no device is named: an id made
  // between the start and an event would part a session from its own queue.
  const origin = projectOriginOf(place, { device: "" });
  if (!origin.certain) throw new Error("the origin of the project is not certain");
  const project = createHash("sha256")
    .update(JSON.stringify([place.identity.key, origin.hash]))
    .digest("hex");
  return { project, version: REGROUND_QUEUE_VERSION };
}

/**
 * The marks a start asks for before it puts its text together; `null` when they
 * are not certain, and the text is then made for one part.
 */
export function certainRegroundMarks(workspaceDir: string, vault: string): RegroundMarks | null {
  try {
    return regroundMarks(workspaceDir, vault);
  } catch {
    return null;
  }
}

/**
 * Refuse a queue whose text may be of two projects: the lanes of the text ask
 * for the project of the folder themselves, so it must still be the one that
 * `marks` name once the text stands.
 */
export function assertSameProject(marks: RegroundMarks, workspaceDir: string, vault: string): void {
  if (regroundMarks(workspaceDir, vault).project !== marks.project) {
    throw new Error("the project of the folder changed while the start text was made");
  }
}
