import { PULSE_SETTINGS } from "../../helpers/pulse-settings.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The pulse board's owner settings are written to the store the board was
 * read from (closure review of change pulse-project-order, finding 1;
 * change pulse-project-names, design D5): the writer checks that the
 * configuration names that store, then writes through the store it checked,
 * never through a second resolution of the configuration. The switch of the
 * configuration to another writable store right after the check is made
 * here by the one module the check reads it through: its first answer is
 * the real one, and the configuration names the other store from then on.
 */
import { MissingOperationError } from "../../../src/core/paths/index.ts";
import type { PulseSettingsOperations } from "../../../src/core/pulse/settings-operations.ts";
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { pulseWrite } from "../../../src/core/pulse/handler.ts";
import {
  clearPulseProjectName,
  writePulseProjectName,
} from "../../../src/core/pulse/project-names.ts";
import {
  clearPulseProjectOrder,
  writePulseProjectOrder,
} from "../../../src/core/pulse/project-order.ts";
import { refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { repoProject } from "./fixtures/project.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

const PROTECTION = "../../../src/core/store/read/protection-store.ts";
const DEVICE = "dev-a";

let a: TestStore;
let b: TestStore;
let handle: StoreHandle;
let real: Record<string, unknown> | null = null;

beforeEach(() => {
  b = makeTestStore("o2b-pulse-owner-store-b-");
  a = makeTestStore("o2b-pulse-owner-store-a-");
  handle = openStore({ root: a.root, device: DEVICE });
});
afterEach(() => {
  // The runner keeps a module mock past the file: the real module goes back in its place.
  if (real !== null) mock.module(PROTECTION, () => real);
  mock.restore();
  real = null;
  a.cleanup();
  b.cleanup();
});

/** The configuration names store `b` from the moment the check has read it. */
async function switchAfterTheCheck(): Promise<void> {
  const module: Record<string, unknown> = { ...(await import(PROTECTION)) };
  real = module;
  const check = module["protectionStore"] as (...args: unknown[]) => unknown;
  mock.module(PROTECTION, () => ({
    ...module,
    protectionStore: (...args: unknown[]) => {
      const answer = check(...args);
      process.env[STORE_ROOT_ENV] = b.root;
      return answer;
    },
  }));
}

const settingsOf = (root: string) =>
  readStreamRecords(root, "shared", { stream: "settings" }).records.filter((r) =>
    String(r.body["key"]).startsWith("pulse.project_"),
  );

function boardOfA(): string {
  const answer = withDeviceId(DEVICE, () =>
    pulseWrite(
      {
        view: PULSE_VIEW_OPERATIONS,
        caller: {
          project: repoProject("my-app"),
          agent: "agent-1",
          session: null,
          authority: "agent",
        },
        configPath: defaultConfigPath(),
      },
      withChangeText({ changes: [{ action: "raise", kind: "notice", summary: "of my app" }] }),
    ),
  );
  if (answer.status !== "ok") throw new Error(JSON.stringify(answer));
  return withDeviceId(
    DEVICE,
    () =>
      refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: Date.now }).snapshot.groups[0]!.id!,
  );
}

describe("a switch of the configuration between the check and the write", () => {
  test("the order goes to the store the board was read from, and the other store gets nothing", async () => {
    const id = boardOfA();
    await switchAfterTheCheck();
    const written = withDeviceId(DEVICE, () =>
      writePulseProjectOrder(handle, [id], {
        settings: PULSE_SETTINGS,
        vault: null,
        agent: "owner",
        configPath: defaultConfigPath(),
      }),
    );
    expect(written.kind).toBe("saved");
    expect(settingsOf(a.root).map((r) => r.body["key"])).toEqual(["pulse.project_order"]);
    expect(settingsOf(b.root)).toEqual([]);
  });

  test("a display name goes to the store the board was read from, and the other store gets nothing", async () => {
    boardOfA();
    await switchAfterTheCheck();
    const written = withDeviceId(DEVICE, () =>
      writePulseProjectName(handle, "my-app", "My App", {
        vault: null,
        agent: "owner",
        settings: PULSE_SETTINGS,
        configPath: defaultConfigPath(),
      }),
    );
    expect(written.kind).toBe("saved");
    expect(settingsOf(a.root).map((r) => r.body["entry"])).toEqual(["my-app My App"]);
    expect(settingsOf(b.root)).toEqual([]);
  });
});

describe("what a board writer hands the settings writes", () => {
  test("the operation of dream's day check raises, and no writer of names or order calls it", async () => {
    const id = boardOfA();
    const contexts: Array<{ readonly forgetDreamOwnerCheck: () => void }> = [];
    const settings: PulseSettingsOperations = {
      ...PULSE_SETTINGS,
      setBrainSetting: (ctx, name, value) => {
        contexts.push(ctx);
        return PULSE_SETTINGS.setBrainSetting(ctx, name, value);
      },
      unsetBrainSetting: (ctx, name) => {
        contexts.push(ctx);
        return PULSE_SETTINGS.unsetBrainSetting(ctx, name);
      },
      writeStoreSettingEntries: (ctx, changes) => {
        contexts.push(ctx);
        return PULSE_SETTINGS.writeStoreSettingEntries(ctx, changes);
      },
    };
    const ctx = { vault: null, agent: "owner", configPath: defaultConfigPath(), settings };
    const kinds = withDeviceId(DEVICE, () => [
      writePulseProjectOrder(handle, [id], ctx).kind,
      clearPulseProjectOrder(handle, ctx).kind,
      writePulseProjectName(handle, "my-app", "My App", ctx).kind,
      clearPulseProjectName(handle, "my-app", ctx).kind,
    ]);
    expect(kinds).toEqual(["saved", "cleared", "saved", "cleared"]);
    expect(contexts).toHaveLength(4);
    for (const written of contexts) {
      expect(written.forgetDreamOwnerCheck).toThrow(MissingOperationError);
    }
  });
});
