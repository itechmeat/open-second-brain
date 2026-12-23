/**
 * What the watch service does for the brain it holds once its machine
 * config names another vault, before the next check closes the page: an
 * order and a mark posted then are refused, never judged by that vault or
 * stamped with that config's agent. An operation the caller left out is
 * thrown on, never taken for a page left for later.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import * as config from "../../../src/core/config.ts";
import { MissingOperationError } from "../../../src/core/paths/index.ts";
import { heldBrain, heldView, heldWriter } from "../../../src/core/pages/pulse/watch-state.ts";
import { startPulseWatch, type PulseWatchService } from "../../../src/core/pages/pulse/watch.ts";
import type { PulseWebBoard } from "../../../src/core/pages/pulse/web-page.ts";
import { openPulse, type PulseCaller } from "../../../src/core/pulse/index.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { raiseOn, recordsOn } from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import {
  enterMachine,
  rememberFreePort,
  TestClock,
  watchedMachine,
  type Watched,
} from "./fixtures/watch.ts";

const { readSettingsRecords } = await openPulse().board();
const mkTemp = tempDirs();
const stores: TestStore[] = [];
const services: PulseWatchService[] = [];
const leave: Array<() => void> = [];
afterEach(async () => {
  // oxlint-disable-next-line no-await-in-loop -- each service stops before its store goes
  for (const s of services.splice(0)) await s.stop();
  for (const restore of leave.splice(0).toReversed()) restore();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const caller: PulseCaller = {
  project: repoProject("open-second-brain"),
  agent: "agent-one",
  session: "watch-held-session",
  authority: "agent",
};

/** A clock whose waits end only by a wake or a stop, so no check runs between two steps of a test. */
class StillClock extends TestClock {
  override async sleep(ms: number, signal: AbortSignal): Promise<void> {
    this.sleeps.push(ms);
    if (signal.aborted) return;
    await new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => resolve(), { once: true });
    });
  }
}

/** The machine config of `w` names the vault `name` beside it and the agent `agent`. */
function nameVault(w: Watched, name: string, agent: string): string {
  const vault = join(dirname(w.config), name);
  mkdirSync(vault, { recursive: true });
  writeFileSync(w.config, `agent_name: ${agent}\nview_target: '${w.view}'\nvault: '${vault}'\n`);
  return vault;
}

function machine(): { readonly w: Watched; readonly vault: string } {
  const w = watchedMachine(stores, mkTemp, "dev-a", { writer: true });
  rememberFreePort(w.store);
  leave.push(enterMachine(w));
  return { w, vault: nameVault(w, "held", "held-agent") };
}

describe("a write of the page", () => {
  test("is the held brain's: refused once the config names another vault, with nothing recorded", async () => {
    const { w } = machine();
    raiseOn(w.machine, caller, "Merged: the import fix");
    const started = await startPulseWatch(w.store, {
      view: PULSE_VIEW_OPERATIONS,
      configPath: w.config,
      clock: new StillClock(),
    });
    if (started.kind !== "started") throw new Error("not started");
    services.push(started.service);
    const address = started.service.web.address!;
    const board = (await (await fetch(`${address}board.json`)).json()) as PulseWebBoard;
    const notice = board.groups[0]!.items[0]!;
    const post = async (route: string, body: unknown): Promise<number> => {
      const res = await fetch(`${address}${route}`, {
        method: "POST",
        headers: { Origin: address.replace(/\/$/u, ""), "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      await res.text();
      return res.status;
    };
    const written = () => recordsOn(w.machine).length + readSettingsRecords(w.store)!.length;
    const before = written();

    nameVault(w, "other", "other-agent");
    expect(await post("order", { order: [board.groups[0]!.id] })).toBe(503);
    expect(await post("seen", { item: notice.id, seen: notice.last_change!.id })).toBe(503);
    expect(written()).toBe(before);

    nameVault(w, "held", "held-agent");
    expect(await post("order", { order: [board.groups[0]!.id] })).toBe(204);
    expect(readSettingsRecords(w.store)!.at(-1)).toMatchObject({ agent: "held-agent" });
  });

  test("is judged by the held vault and stamped with its config's agent", () => {
    const { w, vault } = machine();
    const held = heldBrain(w.store, w.config);
    expect(heldWriter(held, w.config)).toEqual({ vault, agent: "held-agent" });
    nameVault(w, "other", "other-agent");
    expect(heldWriter(held, w.config)).toBeNull();
  });
});

test("an operation the caller left out is thrown on, never a page left for later", () => {
  const { w } = machine();
  const view = heldView(PULSE_VIEW_OPERATIONS, heldBrain(w.store, w.config));
  expect(view.pageFile(w.store, w.config)).not.toBeNull();
  const missing = spyOn(config, "resolveVault").mockImplementation(() => {
    throw new MissingOperationError("the vault is read through an operation nobody gave");
  });
  try {
    const given = { ...PULSE_VIEW_OPERATIONS, pageFile: () => join(w.view, "pulse.md") };
    const strict = heldView(given, { store: w.store, vault: null });
    expect(() => strict.pageFile(w.store, w.config)).toThrow(MissingOperationError);
    expect(() =>
      strict.refreshPage(w.store, { viewWriter: true, current: () => null, configPath: w.config }),
    ).toThrow(MissingOperationError);
  } finally {
    missing.mockRestore();
  }
});
