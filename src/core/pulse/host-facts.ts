/**
 * What the pulse board needs to know of the process and the machine it
 * runs in, given by its caller. Every member is read at the moment the
 * board uses it, so a long-lived process sees a changed configuration at
 * its next call. Types only: this file loads nothing.
 */

import type { MachineCommand } from "../paths/index.ts";

/** The host facts of the board; each function takes a `Pick` of what it uses. */
export interface PulseHostFacts {
  /** The environment of the call. */
  readonly env: () => Readonly<Record<string, string | undefined>>;
  /** The home folder of the account the process runs as. */
  readonly homeDir: () => string;
  /** The temp roots of the machine: a repository there is no project. */
  readonly tempRoots: () => ReadonlyArray<string>;
  /** The config files beside which the links that count for the caller are recorded. */
  readonly linkConfigPaths: () => ReadonlyArray<string>;
  /** The agent name the machine config at `configPath` gives a record. */
  readonly agentName: (configPath?: string) => string;
  /** The device id of this machine, `null` when it has none. */
  readonly deviceId: (configPath?: string | null) => string | null;
  /** The machine config at `configPath`; throws when it cannot be read. */
  readonly config: (configPath?: string) => { readonly data: Readonly<Record<string, string>> };
  /** The change command, `undefined` when none is set; throws when the config cannot be read. */
  readonly pulseCommand: (configPath?: string) => MachineCommand | undefined;
  /** The time limit of a run of the change command; an ignored value goes to `onIgnored`. */
  readonly pulseCommandTimeoutMs: (
    configPath?: string,
    onIgnored?: (raw: string) => void,
  ) => number;
  /** The window changes are gathered in; an ignored value goes to `onIgnored`. */
  readonly pulseCommandWindowMs: (configPath?: string, onIgnored?: (raw: string) => void) => number;
  /** The time limit and the window used while the machine config cannot be read. */
  readonly pulseCommandDefaultsMs: { readonly timeout: number; readonly window: number };
  /** The repository `dir` lies in: its folder, the main one for a linked worktree. */
  readonly repositoryRoot: (dir: string) => { readonly folder: string } | null;
  /** The name an earlier release gave the repository `dir` lies in. */
  readonly repositoryRootNameBefore: (dir: string) => string | null;
  /** The folders that hold the session logs of Claude Code. */
  readonly claudeSessionRoots: (input: {
    readonly home: string;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly claudeSessionRoots: ReadonlyArray<string>;
  }) => Promise<ReadonlyArray<string>>;
  /** Whether process `pid` exists. */
  readonly alive: (pid: number) => boolean;
}

/** The operator's settings of the change command. */
export type PulseCommandSettings = Pick<
  PulseHostFacts,
  "pulseCommand" | "pulseCommandTimeoutMs" | "pulseCommandWindowMs" | "pulseCommandDefaultsMs"
>;

/** What a refresh of the board uses to keep the queue of the change command served. */
export type PulseDispatchHost = PulseCommandSettings & Pick<PulseHostFacts, "alive">;

/** What names the project of a working folder. */
export type PulsePlaceHost = Pick<
  PulseHostFacts,
  "homeDir" | "tempRoots" | "linkConfigPaths" | "repositoryRoot" | "repositoryRootNameBefore"
>;
