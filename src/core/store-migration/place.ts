/**
 * Where the store migration works and which process does it, as every entry
 * point takes them from its caller. Types only: the values are composed by
 * the caller (`storeMachinePlace` of the configuration, `processFacts` of the runtime,
 * `machineStateRoot`), and no file of this unit imports a composer. Each
 * function declares a `Pick` of what it reads.
 */

import type { StoreHandle } from "../store/store-open.ts";
import type { MachinePlace } from "../store/store-paths.ts";

/** This machine: its folders, configuration, device, store and the switches of the automatic runs. */
export interface MigrationPlace extends MachinePlace {
  /** The resolved root of the machine state of a vault, where the managed-file upgrade keeps its files. */
  readonly stateRoot: (vault: string) => string;
}

/** The process that works, and its looks at the processes other claims name. */
export interface ProcessFacts {
  readonly pid: number;
  /** This machine's name, or `""` when it cannot be read. */
  readonly hostName: () => string;
  /** Whether a process exists. */
  readonly processAlive: (pid: number) => boolean;
  /** The start identity of a process, this one's included, or null when it cannot be read. */
  readonly processStartIdentity: (pid: number, timeoutMs?: number) => string | null;
  /** Call `release` when this process ends, however it ends short of a kill. */
  readonly releaseAtExit: (release: () => void) => void;
}

/** Everything a whole run takes: the machine and the process. */
export type MigrationSite = MigrationPlace & ProcessFacts;

/** Where this machine's records of a vault's automatic migration lie. */
export type StatePlace = Pick<MigrationPlace, "dirs">;

/** The looks at a running process a claim's or a gate's holder is judged with. */
export type HolderLooks = Pick<ProcessFacts, "processAlive" | "processStartIdentity">;

/** What the claims of this machine are read with. */
export type ClaimPlace = StatePlace & HolderLooks;

/** What a run takes, holds and opens the migration gate with. */
export type GatePlace = ClaimPlace & Pick<ProcessFacts, "pid">;

/** What this machine's own store and run are looked up with, writing nothing. */
export type RunPlace = Pick<MigrationPlace, "dirs" | "storeLocation" | "recordedDevice">;

/** What the store is opened for writing with. */
export type OpenPlace = Pick<MigrationPlace, "dirs" | "storeLocation" | "device">;

/** What an import of late legacy writes locks and spills with. */
export type ImportPlace = StatePlace & Pick<ProcessFacts, "pid" | "processAlive">;

/** What the state of the migration gate is gathered with. */
export type GatherPlace = RunPlace &
  HolderLooks &
  Pick<MigrationPlace, "configPath" | "autoMigration">;

/** The partitions of a store, and the device-local state it was opened with when it was. */
export type HeldStore = Pick<StoreHandle, "root" | "partitions"> &
  Partial<Pick<StoreHandle, "storeId" | "deviceStateDir">>;
