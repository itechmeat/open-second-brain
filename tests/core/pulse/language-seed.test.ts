/**
 * The seed of the board language (design D9; spec `pulse-board` "The
 * board language is seeded from the owner's language", "The board has a
 * language"): the first write that carries `owner_language` sets
 * `pulse.language` through the settings store, marked seeded; a write
 * without it never seeds; the command line never seeds; `view.language`
 * is no fallback; an explicit setting wins and clears the mark; a value
 * that is no language tag is refused `invalid` naming `owner_language`.
 * Among seeds the first in record order holds, and after an explicit unset
 * the next write that names the language seeds again; a seed that cannot
 * be appended is a warning of the answer, never a refusal. Every answer,
 * a refusal too, names the board language and the instruction to write in
 * it.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, cpSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

import { PULSE_STREAM, SESSION_ROLE_ENV } from "../../../src/core/pulse/constants.ts";
import { pulseRead, pulseWrite, type PulseCaller } from "../../../src/core/pulse/handler.ts";
import { pulseLanguageNote } from "../../../src/core/pulse/i18n.ts";
import { readPulseSnapshot, refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import {
  SETTING_PULSE_LANGUAGE,
  SETTING_SET_KIND,
  SETTING_UNSET_KIND,
  STORE_ROOT_ENV,
} from "../../../src/core/store/constants.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { openStore, type StoreHandle } from "../../../src/core/store/store-open.ts";
import { partitionDir } from "../../../src/core/store/store-paths.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { deliver, machines, snapshotOn, writeOn, type Machine } from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import { on } from "./fixtures/store-on.ts";
import { withChangeText } from "./fixtures/change-text.ts";

const DEVICE = "dev-a";
let store: TestStore;
let handle: StoreHandle;

beforeEach(() => {
  store = makeTestStore("o2b-pulse-seed-");
  handle = openStore({ root: store.root, device: DEVICE });
});
afterEach(() => store.cleanup());

/** The `pulse.language` a settings record sets, as `o2b brain settings set` would. */
function setting(value: string, authority: "human" | "agent" = "human"): void {
  appendRecord(handle, {
    partition: "shared",
    stream: "settings",
    kind: SETTING_SET_KIND,
    agent: "owner",
    body: { key: SETTING_PULSE_LANGUAGE, value, authority },
  });
}

const agent = (authority: "agent" | "human" = "agent"): PulseCaller => ({
  project: repoProject("alpha"),
  agent: "agent-1",
  session: null,
  authority,
});

type Seed = { readonly owner_language?: string };

const write = (summary: string, extra: Seed = {}, authority: "agent" | "human" = "agent") =>
  withDeviceId(DEVICE, () =>
    pulseWrite(
      { caller: agent(authority) },
      withChangeText({
        ...extra,
        changes: [{ action: "raise", kind: "question", summary, waiting: "blocked" }],
      }),
    ),
  );

const read = () => withDeviceId(DEVICE, () => pulseRead({ caller: agent() }, { scope: "all" }));

const settingsRecords = (): Record<string, unknown>[] =>
  readStreamRecords(store.root, "shared", { stream: "settings" }).records.map((r) => r.body);

describe("the board language is seeded from the owner's language", () => {
  test("a fresh store and a Russian owner: the first write seeds the setting, marked seeded", () => {
    const answer = write("Какой вариант", { owner_language: "ru" });
    expect(answer).toMatchObject({ status: "ok", language: "ru" });
    expect(read()).toMatchObject({ status: "ok", language: "ru" });
    const records = settingsRecords();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      authority: "agent",
      key: "pulse.language",
      value: "ru",
      seeded: true,
    });
    expect(readPulseSnapshot(handle)).toMatchObject({ language: "ru", language_seeded: true });
  });

  test("a write from a session with no owner conversation leaves the fallback and the setting unset", () => {
    expect(write("No owner around")).toMatchObject({ status: "ok", language: "en" });
    expect(settingsRecords()).toEqual([]);
    expect(readPulseSnapshot(handle)).toMatchObject({ language: "en", language_seeded: false });
    // The first real seed still applies afterwards.
    expect(write("Потом владелец пришёл", { owner_language: "ru" })).toMatchObject({
      language: "ru",
    });
    expect(readPulseSnapshot(handle)).toMatchObject({ language_seeded: true });
  });

  test("the command line never seeds: a human write naming a language writes no setting", () => {
    expect(write("От владельца", { owner_language: "ru" }, "human")).toMatchObject({
      status: "ok",
      language: "en",
    });
    expect(settingsRecords()).toEqual([]);
  });

  test("view.language is no fallback", () => {
    appendRecord(handle, {
      partition: "shared",
      stream: "settings",
      kind: SETTING_SET_KIND,
      agent: "owner",
      body: { key: "view.language", value: "de", authority: "human" },
    });
    expect(write("first")).toMatchObject({ language: "en" });
  });

  test("an explicit setting wins, and an explicit set of the seeded value clears the mark", () => {
    expect(write("seeded", { owner_language: "ru" })).toMatchObject({ language: "ru" });
    setting("ru");
    const after = refreshPulse(handle, { now: Date.now }).snapshot;
    expect(after).toMatchObject({ language: "ru", language_seeded: false });
    setting("pt-BR");
    const before = settingsRecords().length;
    expect(write("changed by hand", { owner_language: "ru" })).toMatchObject({ language: "pt-BR" });
    // A set language is never seeded over.
    expect(settingsRecords()).toHaveLength(before);
  });

  test("a write that names a language that is no tag is refused invalid naming owner_language", () => {
    const before = settingsRecords().length;
    const answer = write("no", { owner_language: "not a tag" });
    expect(answer).toMatchObject({ status: "refused", reason: "invalid" });
    expect(answer.status === "refused" && answer.message).toContain("owner_language");
    expect(settingsRecords()).toHaveLength(before);
    expect(readPulseSnapshot(handle)).toBeNull();
  });
});

describe("the refusal of a child session", () => {
  test("is English on a board of another language, and names that language", () => {
    write("seeded", { owner_language: "ru" });
    process.env[SESSION_ROLE_ENV] = "child";
    try {
      const answer = write("from a child");
      expect(answer).toMatchObject({ status: "refused", reason: "child-session", language: "ru" });
      expect(answer.status === "refused" && answer.message).toStartWith(
        "This session runs as a child session",
      );
    } finally {
      delete process.env[SESSION_ROLE_ENV];
    }
  });
});

describe("the seed mark through the settings store", () => {
  test("o2b brain settings names the seeded value, and a set by hand clears the mark", async () => {
    expect(write("Привет", { owner_language: "ru" })).toMatchObject({ language: "ru" });
    const parent = dirname(store.root);
    const env = {
      [STORE_ROOT_ENV]: store.root,
      O2B_DEVICE_ID: DEVICE,
      HOME: join(parent, "home"),
      XDG_STATE_HOME: join(parent, "state"),
      LOCALAPPDATA: join(parent, "local"),
      OPEN_SECOND_BRAIN_CONFIG: join(parent, "config.yaml"),
    };
    const get = await runCli(["brain", "settings", "get", "pulse.language", "--json"], { env });
    expect(JSON.parse(get.stdout)).toMatchObject({
      set: true,
      value: "ru",
      authority: "agent",
      seeded: true,
    });
    const text = await runCli(["brain", "settings", "get", "pulse.language"], { env });
    expect(text.stdout).toContain('pulse.language = "ru" (store, agent, seeded');
    const list = await runCli(["brain", "settings", "list"], { env });
    expect(list.stdout).toContain("seeded");
    // The same value set by hand is a new record without the mark.
    const set = await runCli(["brain", "settings", "set", "pulse.language", "ru"], { env });
    expect(set.returncode).toBe(0);
    expect(set.stdout).toContain('"ru" -> "ru"');
    const again = await runCli(["brain", "settings", "get", "pulse.language", "--json"], { env });
    expect(JSON.parse(again.stdout)).toMatchObject({ value: "ru", authority: "human" });
    expect(JSON.parse(again.stdout)).not.toHaveProperty("seeded");
    expect(read()).toMatchObject({ language: "ru" });
    expect(readPulseSnapshot(handle)).toMatchObject({ language_seeded: false });
  });
});

/** The owner's `o2b brain settings unset pulse.language`: a human tombstone. */
function unsetting(): void {
  appendRecord(handle, {
    partition: "shared",
    stream: "settings",
    kind: SETTING_UNSET_KIND,
    agent: "owner",
    body: { key: SETTING_PULSE_LANGUAGE, authority: "human" },
  });
}

/** A raise of one notice. */
const raiseNotice = (summary: string) => ({
  changes: [{ action: "raise" as const, kind: "notice", summary }],
});

/** The settings shard folder of `device` in the store of machine `m`. */
const settingsShards = (m: Machine, device: string): string =>
  join(partitionDir(m.root, "shared"), "settings", device);

const raises = (): number =>
  readStreamRecords(store.root, "shared", { stream: PULSE_STREAM }).records.filter(
    (r) => r.kind === "pulse-raise",
  ).length;

describe("seeds: the first holds, an unset lets the next one hold", () => {
  test("after an explicit unset the next write that names the language seeds again, once", () => {
    expect(write("first", { owner_language: "ru" })).toMatchObject({ language: "ru" });
    unsetting();
    expect(refreshPulse(handle, { now: Date.now }).snapshot).toMatchObject({
      language: "en",
      language_seeded: false,
    });
    expect(write("second", { owner_language: "de" })).toMatchObject({ language: "de" });
    expect(readPulseSnapshot(handle)).toMatchObject({ language: "de", language_seeded: true });
    // A holding seed: no further seed is appended, and the board stays in de.
    const count = settingsRecords().length;
    expect(write("third", { owner_language: "fr" })).toMatchObject({ language: "de" });
    expect(settingsRecords()).toHaveLength(count);
  });

  test("two machines seed before they sync: the first seed in record order holds on both", () => {
    const stores: TestStore[] = [];
    try {
      const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
      const caller = agent();
      expect(
        writeOn(a, caller, withChangeText({ ...raiseNotice("on a"), owner_language: "ru" })),
      ).toMatchObject({
        language: "ru",
      });
      expect(
        writeOn(b, caller, withChangeText({ ...raiseNotice("on b"), owner_language: "en" })),
      ).toMatchObject({
        language: "en",
      });
      // The syncer: the board's shards and the settings shards, both ways.
      for (const [from, to] of [
        [a, b],
        [b, a],
      ] as const) {
        deliver(from, to);
        cpSync(settingsShards(from, from.device), settingsShards(to, from.device), {
          recursive: true,
        });
      }
      for (const m of [a, b]) {
        expect(on(m.root, m.device, () => snapshotOn(m))).toMatchObject({
          language: "ru",
          language_seeded: true,
        });
      }
    } finally {
      for (const s of stores.toReversed()) s.cleanup();
    }
  });
});

describe("a seed that cannot be appended", () => {
  test.skipIf(CHMOD_CANNOT_DENY)(
    "the board write stands, the answer warns, and a retry adds no second item",
    () => {
      // The settings shard folder of this device can be read and not written.
      const dir = join(partitionDir(store.root, "shared"), "settings", DEVICE);
      mkdirSync(dir, { recursive: true });
      chmodSync(dir, 0o555);
      try {
        const first = write("Какой вариант", { owner_language: "ru" });
        expect(first).toMatchObject({
          status: "ok",
          language: "en",
          results: [{ action: "raise", outcome: "recorded" }],
        });
        expect(first.status === "ok" && first.seed_warning).toContain("owner_language");
        expect(raises()).toBe(1);
        expect(settingsRecords()).toEqual([]);
        // The same raise again: the handler matches it by its summary, so no second item.
        const again = write("Какой вариант", { owner_language: "ru" });
        expect(again).toMatchObject({
          status: "ok",
          results: [{ action: "raise", outcome: "already_recorded" }],
        });
        expect(raises()).toBe(1);
      } finally {
        chmodSync(dir, 0o755);
      }
      // Writable again: the next write that names the language seeds it.
      const later = write("Потом", { owner_language: "ru" });
      expect(later).toMatchObject({ status: "ok", language: "ru" });
      expect(later).not.toHaveProperty("seed_warning");
    },
  );
});

describe("every answer names the board language, refusals too", () => {
  test("on a Russian board each refusal of the tool carries ru and the instruction", () => {
    expect(write("seeded", { owner_language: "ru" })).toMatchObject({ language: "ru" });
    const note = pulseLanguageNote("ru");
    const refusals = [
      write("no", { owner_language: "not a tag" }),
      withDeviceId(DEVICE, () => pulseRead({ caller: agent() }, { tokens: ["not one"] })),
      withDeviceId(DEVICE, () =>
        pulseWrite(
          { caller: { project: null, session: null, authority: "agent" } },
          { lines: { now: "x" } },
        ),
      ),
      withDeviceId(DEVICE, () =>
        pulseWrite({ caller: agent() }, { changes: [{ action: "close", number: "al404" }] }),
      ),
    ];
    expect(refusals.map((r) => [r.status, r.language, r.language_note])).toEqual([
      ["refused", "ru", note],
      ["refused", "ru", note],
      ["refused", "ru", note],
      ["refused", "ru", note],
    ]);
  });

  test("off the store the refusal names the default language and its instruction", () => {
    const nowhere = join(dirname(store.root), "no-store-here");
    const answers = [
      on(nowhere, DEVICE, () => pulseRead({ caller: agent() }, { scope: "all" })),
      on(nowhere, DEVICE, () => pulseWrite({ caller: agent() }, { lines: { now: "x" } })),
    ];
    for (const answer of answers) {
      expect(answer).toMatchObject({
        status: "refused",
        reason: "not-on-store",
        language: "en",
        language_note: pulseLanguageNote("en"),
      });
    }
  });
});
