/**
 * The host inputs of the portable board operations: the session facts
 * from `core/brain/sessions`, the view target resolution, the machine
 * config and the agent name from the machine configuration, the layout of
 * a repository from the git reader, and the environment and home folder of
 * the session. Host and entry code import this record and hand it to the
 * board; the board imports none of these modules.
 */

import {
  detectAdapterFromHead,
  isDreamSessionTranscript,
  readSessionLedger,
  type SessionAdapterId,
} from "../brain/sessions/index.ts";
import { homedir } from "node:os";
import { execPath } from "node:process";

import { discoverConfig, resolveAgentName, VIEW_TARGET_HOST } from "../config.ts";
import type { BoardHost, SessionHost, SessionRootsContext } from "../paths/index.ts";
import { openProjectHistory } from "../project-history/index.ts";
import { SESSION_RUNTIME_IDS, callerEnv, resolveSessionRootsFor } from "../runtime/index.ts";

// The record is read by synchronous code, so its reader of a repository is
// loaded with this file, through the door of its module.
const { readGitRepositoryLayout } = await openProjectHistory().repository();

/** The session facts the board receives from the host. */
export const SESSION_HOST: SessionHost = Object.freeze({
  detectAdapterFromHead: (lines: ReadonlyArray<string>) => detectAdapterFromHead(lines),
  readSessionLedger: (vault: string) => ({ entries: readSessionLedger(vault).entries }),
  isDreamSessionTranscript: (path: string | undefined, format?: SessionAdapterId) =>
    isDreamSessionTranscript(path, format),
  sessionRoots: (context: SessionRootsContext) =>
    SESSION_RUNTIME_IDS.flatMap((runtime) =>
      resolveSessionRootsFor(runtime, context).map((root) => ({ runtime, ...root })),
    ),
});

/** The host inputs of the board's portable operations. */
export const BOARD_HOST: BoardHost = Object.freeze({
  sessions: SESSION_HOST,
  view: VIEW_TARGET_HOST,
  runtimePath: execPath,
  environment: () => callerEnv(),
  homeFolder: () => homedir(),
  machineConfig: (configPath: string | undefined) => discoverConfig(configPath).data,
  agentName: (configPath: string | undefined) => resolveAgentName(configPath),
  repositoryLayout: (directory: string, options?: { readonly timeoutMs?: number }) =>
    readGitRepositoryLayout(directory, options),
});
