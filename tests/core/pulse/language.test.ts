/**
 * The board language (design D9 of change pulse-repair; spec
 * `pulse-board` "The board has a language"): `pulse.language`, else
 * `en` (`view.language` is no fallback), read from the `settings`
 * stream at every rebuild that writes a snapshot and named in every
 * answer.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";

import { PULSE_SNAPSHOT_FILE, PULSE_STATE_DIR } from "../../../src/core/pulse/constants.ts";
import { pulseRead, pulseWrite } from "../../../src/core/pulse/handler.ts";
import { refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { openStore, type StoreHandle } from "../../../src/core/store/store-open.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { repoProject } from "./fixtures/project.ts";
import { withChangeText } from "./fixtures/change-text.ts";

const DEVICE = "dev-a";
let store: TestStore;
let handle: StoreHandle;

beforeEach(() => {
  store = makeTestStore("o2b-pulse-language-");
  handle = openStore({ root: store.root, device: DEVICE });
});
afterEach(() => store.cleanup());

function setting(key: string, value: string): void {
  appendRecord(handle, {
    partition: "shared",
    stream: "settings",
    kind: "setting-set",
    agent: "owner",
    body: { key, value, authority: "human" },
  });
}

const caller = {
  project: repoProject("alpha"),
  agent: "agent-1",
  session: null,
  authority: "agent",
} as const;

function write(summary: string) {
  return withDeviceId(DEVICE, () =>
    pulseWrite(
      { caller },
      withChangeText({ changes: [{ action: "raise", kind: "notice", summary }] }),
    ),
  );
}

const read = (input: Parameters<typeof pulseRead>[1]) =>
  withDeviceId(DEVICE, () => pulseRead({ caller }, input));

describe("the board language", () => {
  test("pulse.language is named in every answer", () => {
    setting("pulse.language", "ru");
    setting("view.language", "de");
    expect(write("first")).toMatchObject({ status: "ok", language: "ru" });
    expect(read({ scope: "all" })).toMatchObject({ status: "ok", language: "ru" });
    expect(read({ tokens: ["al1"] })).toMatchObject({ status: "ok", language: "ru" });
  });

  test("unset, it is en, and view.language is no fallback", () => {
    expect(write("first")).toMatchObject({ language: "en" });
    setting("view.language", "de");
    expect(write("second")).toMatchObject({ language: "en" });
  });

  test("a fresh machine's first snapshot names the language of the settings", () => {
    setting("pulse.language", "ru");
    write("first");
    rmSync(join(handle.deviceStateDir, PULSE_STATE_DIR, PULSE_SNAPSHOT_FILE));
    const baseline = refreshPulse(handle, { now: Date.now });
    expect(baseline.rebuilt).toBe(true);
    expect(baseline.changes).toEqual({ changes: [], line_changes: [], project_changes: [] });
    expect(baseline.snapshot.language).toBe("ru");
  });

  test("after the setting changes, the next board write names the new language", () => {
    setting("pulse.language", "ru");
    expect(write("first")).toMatchObject({ language: "ru" });
    setting("pulse.language", "pt-BR");
    expect(write("second")).toMatchObject({ language: "pt-BR" });
  });

  test("o2b brain settings set refuses a value that is no language tag", async () => {
    const parent = dirname(store.root);
    const env = {
      [STORE_ROOT_ENV]: store.root,
      O2B_DEVICE_ID: DEVICE,
      HOME: join(parent, "home"),
      XDG_STATE_HOME: join(parent, "state"),
      LOCALAPPDATA: join(parent, "local"),
      OPEN_SECOND_BRAIN_CONFIG: join(parent, "config.yaml"),
    };
    const set = (value: string) =>
      runCli(["brain", "settings", "set", "pulse.language", value], { env });
    const result = await set("not a tag");
    expect(result.returncode).toBe(1);
    expect(result.stderr).toContain("pulse.language must be a language tag");
    const ok = await set("ru");
    expect({ code: ok.returncode, stderr: ok.stderr }).toEqual({ code: 0, stderr: "" });
    expect(write("after the setting")).toMatchObject({ status: "ok", language: "ru" });
  });
});
