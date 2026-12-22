/**
 * What the dream module reads of the machine it runs on, as types alone:
 * the caller builds the record for one configuration (`machinePlace` of the
 * machine settings) and every function hands it on. Nothing here is loaded
 * at run time.
 */

import type { DecisionModelGroupsOf } from "../decision-model/index.ts";
import type { OwnerProtection, PlatformDirsEnv, ViewTargetHost } from "../paths/index.ts";
import type { ConfigDiscovery } from "../types.ts";

/**
 * This machine under one configuration. Each member reads when it is
 * called, as the resolvers it stands for do: a role, a device id or a
 * setting that changes between two calls is seen by the second one.
 */
export interface DreamPlace {
  /** The machine config every read and write of the call resolves from. */
  readonly configPath: string;
  /** Platform, home folder and environment as they are now. */
  readonly dirs: () => PlatformDirsEnv;
  /** The machine config as it is now. */
  readonly config: () => ConfigDiscovery;
  /** The vault this process serves under the config; `null` for none. */
  readonly vault: (discovery?: ConfigDiscovery) => string | null;
  /** The vault the config itself names, whatever the session was started with. */
  readonly machineVault: (discovery: ConfigDiscovery) => string | null;
  /** This device's id, or `null` when it has none; writes nothing. */
  readonly readDeviceId: () => string | null;
  /** This device's id, made and saved when it has none. */
  readonly resolveDeviceId: () => string;
  /** The agent name the machine is configured with. */
  readonly agentName: () => string;
  readonly viewTarget: ViewTargetHost;
  /** Whether a summary names the near duplicates of a retired rule. */
  readonly retireSiblings: () => boolean;
  /** The value of a secret reference of the config. */
  readonly resolveSecret: (
    vault: string | null,
    value: string,
    protectToOwner: OwnerProtection,
  ) => string;
  /** Writes one warning line where the caller reports its warnings. */
  readonly writeWarning: (line: string) => void;
  /** The same machine under another config. */
  readonly at: (configPath: string) => DreamPlace;
}

/** Whether a process of this machine still runs, for the holder of a claim. */
export interface DreamProcess {
  readonly pid: number;
  readonly processAlive: (pid: number) => boolean;
}

/** One start of the dream agent's program, never through a shell. */
export interface DreamAgentStart {
  /** The program's absolute path. */
  readonly program: string;
  readonly args: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Wall-clock deadline (ms since the epoch), at which the program is ended. */
  readonly deadline: number;
  /** File the program's output and error output are appended to. */
  readonly logPath?: string;
}

/** How that start ended. */
export type DreamAgentEnd =
  | { readonly status: "exited"; readonly code: number | null; readonly signal: string | null }
  | { readonly status: "timed-out" }
  | { readonly status: "not-started"; readonly error: string };

/** How the dream agent's program is found, asked for its version and started. */
export interface DreamAgentHost {
  /** The path of `program` under `env`, or `null` when it is not installed. */
  readonly findProgram: (
    program: string,
    env: Readonly<Record<string, string | undefined>>,
  ) => string | null;
  /** The first line `<path> --version` prints, or `null`. */
  readonly programVersion: (path: string) => string | null;
  readonly runProgram: (input: DreamAgentStart) => Promise<DreamAgentEnd>;
}

/** What a status and the offer of the launched agent read of the decision model. */
export type DreamDecisionReads = Pick<
  DecisionModelGroupsOf<"config" | "egress">,
  | "decisionModelModeFor"
  | "decisionThresholdsPathFor"
  | "mayShareRecord"
  | "resolveDecisionModelConfig"
>;
