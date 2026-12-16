/**
 * The host inputs of the portable board operations: the session facts
 * from `core/brain/sessions` and the view target resolution from the
 * machine configuration. Host and entry code import this record and hand
 * it to the board; the board imports neither module.
 */

import { homedir } from "node:os";

import {
  detectAdapterFromHead,
  isDreamSessionTranscript,
  readSessionLedger,
  type SessionAdapterId,
} from "../brain/sessions/index.ts";
import {
  configuredViewTarget,
  discoverConfigAt,
  resolveDefaultConfigPath,
  resolveViewTargetFrom,
  type BoardHost,
  type SessionHost,
  type ViewTargetHost,
  type ViewTargetSource,
} from "../paths/index.ts";

function viewTargetSource(configPath?: string): ViewTargetSource {
  const platform = process.platform;
  const env = process.env;
  const home = homedir();
  const path = configPath ?? resolveDefaultConfigPath({ platform, home, env });
  return { platform, home, env, config: discoverConfigAt(path).data, configPath: path };
}

const VIEW_TARGET_HOST: ViewTargetHost = Object.freeze({
  configuredViewTargetDir: (configPath?: string) =>
    configuredViewTarget(viewTargetSource(configPath))?.dir ?? null,
  resolveViewTargetDir: (storeRoot: string, configPath: string | undefined, vault: string | null) =>
    resolveViewTargetFrom(viewTargetSource(configPath), storeRoot, vault)?.dir ?? null,
});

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
});
