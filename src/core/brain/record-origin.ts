/**
 * Where a record a person would read was written: the project of the
 * session that wrote it and, where the host names one, the session id
 * (design D17, "What planning reads"). Topic planning groups the records of
 * one project into a topic and counts the sessions behind a group, so a
 * signal, a note or a decision that carries neither can never make a topic.
 *
 * The project is never a caller's word. It is the project key of the
 * session's working directory (`project-identity.ts` `projectKeyOf`): the
 * pointer `o2b brain project link` wrote, else the repository the folder
 * is in, named by its remote or its main folder, so every worktree and
 * every clone of one repository writes one project. A machine with no
 * vault (store-only) names it the same way, from the repository. A folder
 * in no repository or a directory that cannot be read gives no project:
 * the record is written without one, never with a guess.
 *
 *  - An MCP server learns its directory once, at launch (the working
 *    directory it was started in, `ServerContext.ruleScope`); no tool
 *    takes a project or a workspace argument.
 *  - A CLI verb uses the directory it runs in.
 *  - A hook uses the `cwd` its host payload carries, and the payload's
 *    `session_id`.
 *
 * The session id is stamped only where the host gives one (a hook payload,
 * a session checkpoint). An MCP call carries none, so its records fall back
 * to the device, agent and day that wrote them, as every record without a
 * session does (`topics/candidates.ts`).
 *
 * An event of the log also carries the stamp of its writing session
 * (`writer_session`), from the variables a session stamp is resolved by
 * (`session-stamp.ts`). It joins the events of one session for a session
 * start that says what an interrupted one did, and is a field of its own
 * because planning counts sessions by `session`.
 *
 * The fields are optional additions to bodies and frontmatter readers
 * already tolerate: a log event's `project` and `session` sit in its body,
 * a signal's in its frontmatter (FORMAT.md, `log-event` and `signal`).
 */

import {
  type GoneProject,
  goneProjectPlaceOf,
  projectKeyOf,
  projectOriginOf,
  projectPlaceOf,
} from "./project-identity.ts";
import { writerSessionKey } from "../text/index.ts";
import { scopedRuleKey } from "../store/setting-grammar.ts";

/** The project and session a candidate record was written in. */
export interface RecordOrigin {
  /** The project key (`projectKeyOf`), absent when none was resolved. */
  readonly project?: string;
  /** The host's session id, absent when the host gave none. */
  readonly session?: string;
  /**
   * The stamp of the session that wrote the record ({@link writerOrigin}),
   * absent when the writer names none. Only an event of the log keeps it
   * ({@link eventOriginFields}); planning, which counts `session`, does not
   * read it.
   */
  readonly writerSession?: string;
}

/** The longest session id stamped; a longer one is not a host session id. */
const SESSION_MAX_CHARS = 200;

/**
 * The origin of a write made from `workspaceDir` (or, when that folder is
 * gone, for the project that was recorded of it) into `vault`, with the
 * host's `session` id when it gave one; the links beside `configPaths`
 * count. Never throws: a directory or
 * pointer that cannot be read gives no project.
 */
export function recordOriginOf(
  workspaceDir: string | GoneProject | null | undefined,
  vault: string | null,
  session: string | null | undefined,
  configPaths: ReadonlyArray<string>,
): RecordOrigin {
  let project: string | null = null;
  if (workspaceDir !== null && workspaceDir !== undefined && workspaceDir !== "") {
    try {
      project =
        typeof workspaceDir === "string"
          ? projectKeyOf(workspaceDir, vault, { configPaths })
          : (goneProjectPlaceOf(workspaceDir, vault, { configPaths })?.identity.key ?? null);
    } catch {
      project = null;
    }
  }
  const id = typeof session === "string" ? session.trim() : "";
  const sessionOk = id !== "" && id.length <= SESSION_MAX_CHARS && !/[\r\n]/.test(id);
  return {
    ...(project !== null ? { project } : {}),
    ...(sessionOk ? { session: id } : {}),
  };
}

/** Whose pinned note a folder names; not `certain` where the project's origin is not. */
export type NoteOwner =
  | {
      readonly certain: true;
      readonly key: { readonly project: string; readonly origin: string | null };
    }
  | { readonly certain: false };

/**
 * The project and the origin that a pinned note of a caller working in
 * `workspaceDir` belongs to (change lighter-faster-context, design D14):
 * `null` for a folder of no project. `device` is this machine's device id,
 * which the origin of a repository without a usable remote names.
 */
export function noteOwnerOf(
  workspaceDir: string | null | undefined,
  vault: string | null,
  configPaths: ReadonlyArray<string>,
  device: string,
): NoteOwner | null {
  const place = projectPlaceOf(workspaceDir, vault, { configPaths });
  if (place === null) return null;
  const origin = projectOriginOf(place, { device });
  return origin.certain
    ? { certain: true, key: { project: place.identity.key, origin: origin.hash } }
    : { certain: false };
}

/**
 * The project key a record's stored `project` field names, read by the
 * rule that wrote it (`scopedRuleKey`, which `resolveProjectScope`
 * applies): letters, marks and digits of every script survive, so a
 * directory named in another script or with an accent keeps its own key.
 * The one reader of the axis: topic planning, the topic scopes and the
 * session start digest all compare this key, so the writer and the readers
 * cannot drift apart. A stored key reads back unchanged; a value that is
 * not a string, or keys to nothing, names no project.
 */
export function recordProjectOf(value: unknown): string | null {
  return typeof value === "string" ? scopedRuleKey(value) : null;
}

/**
 * The origin as the string fields a log event body or a signal's
 * frontmatter carries: `project` and `session`, each only when known.
 */
export function originFields(origin: RecordOrigin | undefined): Record<string, string> {
  if (origin === undefined) return {};
  return {
    ...(origin.project !== undefined ? { project: origin.project } : {}),
    ...(origin.session !== undefined ? { session: origin.session } : {}),
  };
}

/** {@link originFields} for an event of the log, with the writing session's stamp. */
export function eventOriginFields(origin: RecordOrigin | undefined): Record<string, string> {
  return {
    ...originFields(origin),
    ...(origin?.writerSession !== undefined ? { writer_session: origin.writerSession } : {}),
  };
}

/**
 * The writing session of a {@link RecordOrigin}, from the writer's
 * environment and host. None in a child session
 * (`OPEN_SECOND_BRAIN_SESSION_ROLE=child`): its lines are its parent's work
 * and no session somebody left.
 */
export function writerOrigin(
  input: Parameters<typeof writerSessionKey>[0],
): Pick<RecordOrigin, "writerSession"> {
  if (input.env["OPEN_SECOND_BRAIN_SESSION_ROLE"] === "child") return {};
  const stamp = writerSessionKey(input);
  return stamp === null ? {} : { writerSession: stamp };
}
