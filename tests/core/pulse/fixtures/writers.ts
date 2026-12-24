/**
 * Test helper: a machine whose board gives every writer of the pulse board
 * something to write, and the table of those writers. A test of a gate runs
 * the table twice, on a machine without the gate and on one with it, so a
 * writer that writes nothing for another reason fails the first run.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { resetFreezeMarkerCache } from "../../../../src/core/store/freeze-gate.ts";
import { PULSE_HOST_FACTS } from "../../../../src/core/maintenance/pulse-operations.ts";
import { adoptPulseGroup } from "../../../../src/core/pulse/adopt.ts";
import {
  pulseRenumberDisplaced,
  pulseSessionEnd,
  pulseWrite,
  type PulseCaller,
} from "../../../../src/core/pulse/handler.ts";
import { movePulseItem } from "../../../../src/core/pulse/move.ts";
import { writePulseProjectName } from "../../../../src/core/pulse/project-names.ts";
import { writePulseProjectOrder } from "../../../../src/core/pulse/project-order.ts";
import { pulseMarkSeen } from "../../../../src/core/pulse/seen.ts";
import { forgetMachineStateCache } from "../../../../src/core/state/machine-state.ts";
import { readStreamRecords } from "../../../../src/core/store/read/stream-read.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../../src/core/store/store-handle.ts";
import { claimViewWriter } from "../../../helpers/view-writer.ts";
import { PULSE_SETTINGS } from "../../../helpers/pulse-settings.ts";
import type { TestStore } from "../../../helpers/test-store.ts";
import { switchDevice } from "../../brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../../store/fixtures/store-env.ts";
import { withChangeText } from "./change-text.ts";
import {
  deliver,
  foldOn,
  itemOf,
  machines,
  putRecords,
  raiseOn,
  writeOn,
  type Machine,
} from "./machines.ts";
import { repoProject } from "./project.ts";
import { claimAndItem } from "./records.ts";
import { PULSE_VIEW_OPERATIONS } from "../../../helpers/pulse-operations.ts";

const NOTICE = "Raised on a";
const EARLIER_GROUP = "zz";

/** The agent session that writes on a {@link writersMachine}. */
export const WRITERS_CALLER: PulseCaller = {
  project: repoProject("sample-notes-box"),
  agent: "agent-one",
  session: "writers-session",
  authority: "agent",
};

const caller = WRITERS_CALLER;

export interface WritersMachine {
  readonly env: StoreEnv;
  readonly store: StoreHandle;
  readonly machine: Machine;
  readonly token: string;
}

/**
 * A store-only machine that writes the page: a notice, a block of work
 * lines, a group of an earlier version and a displaced item. Its cleanups
 * go onto `stores` and `leave`, which the caller runs in reverse order.
 */
export function writersMachine(stores: TestStore[], leave: Array<() => void>): WritersMachine {
  const [other] = machines(stores, "dev-b") as [Machine];
  raiseOn(other, caller, "Raised on b");
  const env = makeStoreEnv("o2b-pulse-writers-", { dualWrite: false });
  leave.push(() => env.cleanup());
  const view = join(env.parent, "view");
  mkdirSync(view);
  appendFileSync(env.configPath, `agent_name: writers-agent\nview_target: '${view}'\n`);
  switchDevice(env.storeRoot);
  forgetMachineStateCache();
  resetFreezeMarkerCache();
  const machine = { root: env.storeRoot, device: "dev-a" };
  const store = openStore(machine);
  claimViewWriter(store, { agent: "t", now: Date.now });
  const token = raiseOn(machine, caller, NOTICE);
  writeOn(machine, caller, withChangeText({ lines: { now: "working" } }));
  putRecords(
    machine,
    claimAndItem({
      at: Date.now() - 60_000,
      device: "dev-c",
      project: EARLIER_GROUP,
      summary: "Of an earlier version",
    }).records,
  );
  deliver(other, machine);
  return { env, store, machine, token };
}

const ownerSettings = (m: WritersMachine) => ({
  vault: null,
  configPath: m.env.configPath,
  agent: "owner",
  settings: PULSE_SETTINGS,
});
const ownerWrite = (m: WritersMachine) => ({
  configPath: m.env.configPath,
  agent: "owner",
  view: PULSE_VIEW_OPERATIONS,
});

/** Every writer of the board, each with something to write on a {@link writersMachine}. */
export const PULSE_WRITERS: Readonly<Record<string, (m: WritersMachine) => unknown>> = {
  raise: (m) =>
    pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller, configPath: m.env.configPath },
      withChangeText({ changes: [{ action: "raise", kind: "notice", summary: "One more" }] }),
    ),
  "mark as seen": (m) => {
    const item = itemOf(foldOn(m.machine), NOTICE);
    return pulseMarkSeen(m.store, ownerWrite(m), {
      item: item.id,
      seen: item.diff.at(-1)?.id ?? null,
    });
  },
  adoption: (m) => adoptPulseGroup(m.store, EARLIER_GROUP, "outside", ownerWrite(m)),
  move: (m) => movePulseItem(m.store, m.token, "outside", ownerWrite(m)),
  "display name": (m) =>
    writePulseProjectName(m.store, "sample-notes-box", "My Notes", ownerSettings(m)),
  order: (m) => writePulseProjectOrder(m.store, ["outside"], ownerSettings(m)),
  renumber: (m) => pulseRenumberDisplaced(m.store, m.env.configPath, null, PULSE_HOST_FACTS),
  "end of a session": (m) =>
    pulseSessionEnd({ view: PULSE_VIEW_OPERATIONS, caller, configPath: m.env.configPath }),
};

/** The board and settings records of `root`, by partition. */
export function boardRecords(root: string): string[] {
  return (["shared", "private"] as const).flatMap((partition) =>
    (["pulse", "settings"] as const).flatMap((stream) =>
      readStreamRecords(root, partition, { stream }).records.map(
        (r) => `${partition} ${r.kind} ${r.id}`,
      ),
    ),
  );
}
