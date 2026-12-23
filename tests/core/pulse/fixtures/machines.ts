import { defaultConfigPath } from "../../../../src/core/config.ts";
/**
 * Test helper: machines that share one board through the repository's
 * simulated syncer. Each machine is a store of its own with one device;
 * {@link deliver} copies a device's shard folder of the board from one
 * store into another, as a syncer would. Every store is made through
 * `makeTestStore` and pushed onto the caller's list, which the caller
 * cleans up after each test.
 */
import { appendFileSync, cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  foldPulse,
  readPulseRecords,
  type FoldedItem,
  type PulseFold,
} from "../../../../src/core/pulse/fold.ts";
import {
  pulseWrite,
  type PulseCaller,
  type PulseWriteAnswer,
  type PulseWriteInput,
} from "../../../../src/core/pulse/handler.ts";
import { refreshPulse } from "../../../../src/core/pulse/snapshot.ts";
import type { PulseSnapshot } from "../../../../src/core/pulse/types.ts";
import { STORE_ROOT_ENV } from "../../../../src/core/store/constants.ts";
import type { StoreRecord } from "../../../../src/core/store/envelope.ts";
import { parseHlc } from "../../../../src/core/store-engine/index.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { runCli } from "../../../helpers/run-cli.ts";
import { makeTestStore, type TestStore } from "../../../helpers/test-store.ts";
import { PULSE_QUOTES } from "../../../helpers/pulse-quotes.ts";
import { withChangeText, withSpokenText } from "./change-text.ts";
import { on, streamDir } from "./store-on.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../../src/core/maintenance/pulse-operations.ts";

/** One machine: a store and the device that writes it. */
export interface Machine {
  readonly root: string;
  readonly device: string;
}

/** One machine per device, each a store of its own pushed onto `stores` for cleanup. */
export function machines(stores: TestStore[], ...devices: string[]): Machine[] {
  return devices.map((device) => {
    const store = makeTestStore(`o2b-pulse-${device}-`);
    stores.push(store);
    return { root: store.root, device };
  });
}

/**
 * Copy the shard folders of the board `from` holds into `to`, as a
 * syncer would: `from`'s own device's, or the named devices' (what `from`
 * received from them included). A device `from` holds nothing of is
 * skipped.
 */
export function deliver(
  from: Machine,
  to: Machine,
  devices: ReadonlyArray<string> = [from.device],
): void {
  for (const device of devices) {
    const source = join(streamDir(from.root), device);
    if (existsSync(source)) {
      cpSync(source, join(streamDir(to.root), device), { recursive: true });
    }
  }
}

/**
 * Put fixture `records` into the board stream machine `m` holds, each in
 * its device's shard of its month, as a syncer would have delivered them.
 */
export function putRecords(m: Machine, records: ReadonlyArray<StoreRecord>): void {
  for (const record of records) {
    const month = new Date(parseHlc(record.hlc)!.physical).toISOString().slice(0, 7);
    const dir = join(streamDir(m.root), record.device);
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, `${month}.jsonl`), `${JSON.stringify(record)}\n`);
  }
}

/** A write on machine `m`. */
export function writeOn(m: Machine, caller: PulseCaller, input: PulseWriteInput): PulseWriteAnswer {
  // Every agent's change text goes with a sentence for the ear; a test
  // that names its own keeps it, and a test of that sentence writes bare.
  return writeOnBare(m, caller, caller.authority === "agent" ? withSpokenText(input) : input);
}

/** A write on `m` exactly as given: a test of the sentence for the ear itself. */
export function writeOnBare(
  m: Machine,
  caller: PulseCaller,
  input: PulseWriteInput,
): PulseWriteAnswer {
  return on(m.root, m.device, () =>
    pulseWrite(
      {
        view: PULSE_VIEW_OPERATIONS,
        quotes: PULSE_QUOTES,
        caller,
        configPath: defaultConfigPath(),
      },
      input,
    ),
  );
}

/** Raise one notice on `m` and return its token. */
export function raiseOn(m: Machine, caller: PulseCaller, summary: string): string {
  const answer = writeOn(
    m,
    caller,
    withChangeText({ changes: [{ action: "raise", kind: "notice", summary }] }),
  );
  if (answer.status !== "ok") throw new Error(`refused: ${JSON.stringify(answer)}`);
  return answer.results[0]!.token!;
}

/** Every record of the board `m` holds. */
export function recordsOn(m: Machine): ReadonlyArray<StoreRecord> {
  return readPulseRecords(openStore({ root: m.root, device: m.device })).records;
}

/** The board `m` folds at `now`. */
export function foldOn(m: Machine, now: number = Date.now()): PulseFold {
  return foldPulse(recordsOn(m), { now });
}

/** The item of `fold` raised with `summary`. */
export function itemOf(fold: PulseFold, summary: string): FoldedItem {
  const found = [...fold.items.values()].find((i) => i.fields.summary === summary);
  if (found === undefined) throw new Error(`no item ${summary}`);
  return found;
}

/** The snapshot `m` writes at `now`. */
export function snapshotOn(m: Machine, now: number = Date.now()): PulseSnapshot {
  return refreshPulse(openStore({ root: m.root, device: m.device }), {
    view: PULSE_VIEW_OPERATIONS,
    now: () => now,
  }).snapshot;
}

/**
 * `o2b brain pulse <args>` on machine `m`, as the owner; the machine
 * config and the per-user folders of the run live in `parent`, a folder
 * the caller made through the repository's temp helpers.
 */
export function o2bOn(m: Machine, args: ReadonlyArray<string>, parent: string) {
  const config = join(parent, "config.yaml");
  writeFileSync(config, "agent_name: owner-agent\n");
  return runCli(["brain", "pulse", ...args], {
    env: {
      [STORE_ROOT_ENV]: m.root,
      O2B_DEVICE_ID: m.device,
      HOME: join(parent, "home"),
      XDG_STATE_HOME: join(parent, "state"),
      LOCALAPPDATA: join(parent, "state"),
      OPEN_SECOND_BRAIN_CONFIG: config,
    },
  });
}

/** The kinds of the board records `m` holds, in record order. */
export const kindsOn = (m: Machine): string[] => recordsOn(m).map((r) => r.kind);

/** The board records of kind `kind` that `m` holds. */
export const recordsOfKind = (m: Machine, kind: string): StoreRecord[] =>
  recordsOn(m).filter((r) => r.kind === kind);
