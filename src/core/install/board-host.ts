/**
 * The host inputs of the portable board operations: the session facts
 * from `core/brain/sessions` and the view target resolution from the
 * machine configuration. Host and entry code import this record and hand
 * it to the board; the board imports neither module.
 */

import {
  detectAdapterFromHead,
  isDreamSessionTranscript,
  readSessionLedger,
  type SessionAdapterId,
} from "../brain/sessions/index.ts";
import { execPath } from "node:process";

import { VIEW_TARGET_HOST } from "../config.ts";
import type { BoardHost, SessionHost } from "../paths/index.ts";

/** The session facts the board receives from the host. */
export const SESSION_HOST: SessionHost = Object.freeze({
  detectAdapterFromHead: (lines: ReadonlyArray<string>) => detectAdapterFromHead(lines),
  readSessionLedger: (vault: string) => ({ entries: readSessionLedger(vault).entries }),
  isDreamSessionTranscript: (path: string | undefined, format?: SessionAdapterId) =>
    isDreamSessionTranscript(path, format),
});

/** The host inputs of the board's portable operations. */
export const BOARD_HOST: BoardHost = Object.freeze({
  sessions: SESSION_HOST,
  view: VIEW_TARGET_HOST,
  runtimePath: execPath,
});
