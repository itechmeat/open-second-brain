/**
 * What the doctor reads of the machine it runs on, and what belongs to host
 * code of this installation. The entry code that runs a pass or a repair
 * passes one record of these members; the module imports none of the files
 * that hold them. A member read at the moment of use is a function here and
 * is called there.
 */

import type { DreamPlace } from "../../dream/index.ts";
import type { RulesBlockId, ViewTarget } from "../../paths/index.ts";
import type { MigrationSite, SelfHealUpgradeLockHolder } from "../../store-migration/index.ts";

/** What git says about the derived store of a vault. */
export interface DerivedStoreGitState {
  /** Paths under the store in the git index, relative to the vault. */
  readonly tracked: ReadonlyArray<string>;
  /** Whether the store folder is covered by an ignore rule. */
  readonly ignored: boolean;
}

/** The captured events of this machine that wait or were given up: counts and times, nothing they hold. */
export interface CaptureOutboxFacts {
  readonly dir: string;
  readonly parkedDir: string;
  readonly waiting: number;
  readonly parked: number;
  /** Epoch milliseconds of the oldest waiting event, or null. */
  readonly oldestWaitingAt: number | null;
  readonly oldestParkedAt: number | null;
  /** How long a worker may take over the events, in milliseconds: a longer wait is no work in progress. */
  readonly workerMs: number;
  /** How long an event is kept, in milliseconds. */
  readonly keptMs: number;
}

/** The host members the checks, the repair and the remediation call. */
export interface DoctorHost {
  /** The settings of the configuration file at `path`, empty when there is none. */
  readonly discoverConfig: (path?: string) => { readonly data: Readonly<Record<string, string>> };
  /** The device id this machine wrote, or null. */
  readonly readDeviceId: (configPath?: string | null) => string | null;
  readonly resolveAgentName: (configPath?: string) => string;
  readonly resolveAutoLegacyRemoval: (configPath?: string) => boolean;
  /** This machine and this process by the configuration at `configPath`, as the migration reads them. */
  readonly migrationSite: (configPath?: string) => MigrationSite;
  /** This machine by the configuration at `configPath`, as the dream reads it. */
  readonly machinePlace: (configPath?: string) => DreamPlace;
  /** The folder of the human view of the store at `storeRoot`, or null when none is configured. */
  readonly resolveViewTarget: (
    storeRoot: string,
    configPath?: string,
    vault?: string | null,
  ) => ViewTarget | null;
  readonly resolveRecallInjectEnabled: (configPath?: string) => boolean;
  /** Where a warning of a permissions read goes; it reads nothing before the first warning. */
  readonly permissionWarningSinkFor: (
    vault: string | null,
    configPath?: string | null,
  ) => (path: string, field: string, message: string) => void;
  /** Whether git tracks or ignores `storeDir` of `vault`, or null when it cannot answer. */
  readonly derivedStoreGitState: (vault: string, storeDir: string) => DerivedStoreGitState | null;
  /** The discipline jobs an earlier release left on this machine, or null. */
  readonly findLegacyDisciplineJobs: () => {
    readonly file: string;
    readonly ids: ReadonlyArray<string>;
  } | null;
  readonly runDisciplineReport: (opts: {
    readonly configPath: string;
    readonly vault: string;
    readonly now?: Date;
  }) => {
    readonly status: "ok" | "info" | "alert" | "disabled";
    readonly localDate: string | null;
  };
  readonly yesterdayWindow: (now: Date, timezone: string) => { readonly localDate: string };
  /** The body of a managed block of a rules file, or null when it has none. */
  readonly readRulesBlock: (file: string, blockId: RulesBlockId) => string | null;
  /** The class of the refusal {@link DoctorHost.readRulesBlock} throws. */
  readonly RulesBlockError: abstract new (...args: never[]) => Error;
  readonly selfHealUpgradeLockAdvice: (holder: SelfHealUpgradeLockHolder) => string;
  /** What the outbox of the session capture holds, or null when this machine has none. */
  readonly captureOutbox: () => CaptureOutboxFacts | null;
}
