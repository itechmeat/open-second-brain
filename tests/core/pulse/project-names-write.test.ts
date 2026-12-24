import { PULSE_SETTINGS } from "../../helpers/pulse-settings.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The writers of a display name (change pulse-project-names, design D4.4
 * and D5; spec `pulse-board` "The board's writers of the name read it
 * whole and change one entry", "A display name never lands in the
 * private partition"): one `setting-entry` record with human authority
 * and the writer's agent name, the wake channel poked; nothing for a name
 * already in force or a clear of no name; nothing on an incomplete read,
 * for another store, for a private region or a private verdict; and two
 * processes of one machine naming two projects at once both hold.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { PULSE_STREAM } from "../../../src/core/pulse/constants.ts";
import {
  clearPulseProjectName,
  pulseProjectNamesOf,
  writePulseProjectName,
} from "../../../src/core/pulse/project-names.ts";
import { listenPulseWake, type PulseWakeChannel } from "../../../src/core/pages/pulse/web-wake.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import type { StoreRecord } from "../../../src/core/store-engine/index.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { repoProject } from "./fixtures/project.ts";
import { pulseWrite } from "../../../src/core/pulse/handler.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";
import { markerOperation } from "../../helpers/store-migration-site.ts";

const DEVICE = "dev-a";
const WORKER = join(import.meta.dir, "fixtures", "name-worker.ts");
const mkTemp = tempDirs();

let store: TestStore;
let handle: StoreHandle;
const channels: PulseWakeChannel[] = [];
const children: Array<ReturnType<typeof Bun.spawn>> = [];

beforeEach(() => {
  store = makeTestStore("o2b-pulse-names-write-");
  handle = openStore({ root: store.root, device: DEVICE });
});
afterEach(async () => {
  for (const c of channels.splice(0)) c.close();
  const running = children.splice(0);
  for (const child of running) child.kill("SIGKILL");
  await Promise.all(running.map((child) => child.exited));
  store.cleanup();
});

const ctx = {
  vault: null,
  agent: "owner-agent",
  settings: PULSE_SETTINGS,
  configPath: defaultConfigPath(),
} as const;
const asDevice = <T>(fn: () => T): T => withDeviceId(DEVICE, fn);

function raise(project: string, summary: string): void {
  const answer = asDevice(() =>
    pulseWrite(
      {
        view: PULSE_VIEW_OPERATIONS,
        caller: {
          project: repoProject(project),
          agent: "agent-1",
          session: null,
          authority: "agent",
        },
        configPath: defaultConfigPath(),
      },
      withChangeText({ changes: [{ action: "raise", kind: "notice", summary }] }),
    ),
  );
  if (answer.status !== "ok") throw new Error(`raise refused: ${JSON.stringify(answer)}`);
}

const settings = (root = store.root): ReadonlyArray<StoreRecord> =>
  readStreamRecords(root, "shared", { stream: "settings" }).records;
const nameRecords = (root = store.root) =>
  settings(root).filter((r) => r.body["key"] === "pulse.project_names");
const names = () => Object.fromEntries(pulseProjectNamesOf(settings()));

/** Make the first shard of `stream` unreadable: its file moved aside, a folder in its place. */
function breakShard(stream: "settings" | typeof PULSE_STREAM): string {
  const shard = listShards(partitionDir(store.root, "shared"), { stream })[0]!;
  renameSync(shard.path, `${shard.path}.aside`);
  mkdirSync(shard.path);
  return shard.path;
}

describe("a name is one entry record of the owner", () => {
  test("the write appends one setting-entry with human authority and the writer's name, and wakes the service", async () => {
    raise("my-app", "first of my-app");
    let heard = 0;
    const channel = listenPulseWake(handle.deviceStateDir, () => {
      heard += 1;
    });
    if (channel !== null) channels.push(channel);
    const written = asDevice(() => writePulseProjectName(handle, "my-app", "  My App  ", ctx));
    expect(written).toEqual({ kind: "saved", key: "my-app", name: "My App" });
    const records = nameRecords();
    expect(records).toHaveLength(1);
    expect(records[0]!.kind).toBe("setting-entry");
    expect(records[0]!.agent).toBe("owner-agent");
    expect(records[0]!.body).toMatchObject({
      authority: "human",
      key: "pulse.project_names",
      entry: "my-app My App",
      present: true,
    });
    expect(names()).toEqual({ "my-app": "My App" });
    if (channel !== null) {
      const end = Date.now() + 1000;
      // oxlint-disable-next-line no-await-in-loop -- a poll
      while (heard === 0 && Date.now() < end) await Bun.sleep(10);
      expect(heard).toBeGreaterThan(0);
    }
  });

  test("the name in force again, and a clear of a project with no name, write nothing", () => {
    raise("my-app", "first of my-app");
    expect(asDevice(() => clearPulseProjectName(handle, "my-app", ctx))).toEqual({
      kind: "unchanged",
      key: "my-app",
      name: null,
    });
    asDevice(() => writePulseProjectName(handle, "my-app", "My App", ctx));
    expect(asDevice(() => writePulseProjectName(handle, "my-app", "My App ", ctx))).toEqual({
      kind: "unchanged",
      key: "my-app",
      name: "My App",
    });
    expect(nameRecords()).toHaveLength(1);
    expect(asDevice(() => clearPulseProjectName(handle, "my-app", ctx))).toEqual({
      kind: "cleared",
      key: "my-app",
    });
    expect(nameRecords().at(-1)!.body).toMatchObject({ entry: "my-app", present: false });
    expect(names()).toEqual({});
  });

  for (const stream of ["settings", PULSE_STREAM] as const) {
    test(`an unreadable ${stream} shard refuses incomplete-read, and nothing is written`, () => {
      raise("my-app", "first of my-app");
      asDevice(() => writePulseProjectName(handle, "my-app", "Shop", ctx));
      const before = nameRecords().length;
      const broken = breakShard(stream);
      const written = asDevice(() => writePulseProjectName(handle, "my-app", "My App", ctx));
      expect(written.kind).toBe("incomplete");
      breakShardBack(broken);
      expect(nameRecords()).toHaveLength(before);
    });
  }

  test("a store the configuration no longer names refuses other-store, and neither store is written", () => {
    raise("my-app", "first of my-app");
    const other = makeTestStore("o2b-pulse-names-other-");
    try {
      const written = asDevice(() => writePulseProjectName(handle, "my-app", "My App", ctx));
      expect(written).toEqual({ kind: "other-store" });
      for (const root of [store.root, other.root]) expect(nameRecords(root)).toEqual([]);
    } finally {
      other.cleanup();
    }
  });

  for (const name of ["<private>x</private> App", "My ***PRIVATE*** App"]) {
    test(`a name with a private region (${name}) is refused naming name, and nothing is written`, () => {
      raise("my-app", "first of my-app");
      const written = asDevice(() => writePulseProjectName(handle, "my-app", name, ctx));
      expect(written.kind).toBe("invalid");
      expect(written.kind === "invalid" ? written.field : null).toBe("name");
      expect(settings()).toEqual([]);
      expect(readStreamRecords(store.root, "private", { stream: "settings" }).records).toEqual([]);
    });
  }

  test("a write whose privacy verdict is private is refused private_setting_value, in no partition", () => {
    raise("my-app", "first of my-app");
    const vault = join(mkTemp("o2b-pulse-names-vault-"), "vault");
    mkdirSync(join(vault, "Notes"), { recursive: true });
    bootstrapBrain(vault, markerOperation());
    writeFileSync(join(vault, "Notes", "secret.md"), "---\nvisibility: [private]\n---\n\nbody\n");
    const written = asDevice(() =>
      writePulseProjectName(handle, "my-app", "See [[Notes/secret]]", {
        vault,
        agent: "owner-agent",
        settings: PULSE_SETTINGS,
        configPath: defaultConfigPath(),
      }),
    );
    expect(written.kind).toBe("private");
    expect(nameRecords()).toEqual([]);
    expect(readStreamRecords(store.root, "private", { stream: "settings" }).records).toEqual([]);
  });

  test("a name that breaks the rule is refused naming the rule, and nothing is written", () => {
    raise("my-app", "first of my-app");
    const written = asDevice(() => writePulseProjectName(handle, "my-app", "n".repeat(65), ctx));
    expect(written).toEqual({
      kind: "invalid",
      field: "name",
      problem: "a name must be at most 64 code points, not 65",
    });
    expect(settings()).toEqual([]);
  });
});

describe("two processes of one machine", () => {
  test("naming two projects at once both hold, each with one record", async () => {
    raise("my-app", "first of my-app");
    raise("site", "first of site");
    const scratch = mkTemp("o2b-pulse-names-procs-");
    const go = join(scratch, "go");
    const started = [
      ["my-app", "My App"],
      ["site", "Site"],
    ].map(([key, name]) => {
      const ready = join(scratch, `${key}.ready`);
      const child = Bun.spawn([process.execPath, WORKER, key!, name!, ready, go], {
        env: { ...process.env, O2B_DEVICE_ID: DEVICE, [STORE_ROOT_ENV]: store.root },
        stdout: "pipe",
        stderr: "pipe",
      });
      children.push(child);
      return { child, ready };
    });
    const deadline = Date.now() + 30_000;
    while (!started.every((s) => existsSync(s.ready))) {
      if (Date.now() > deadline) throw new Error("a worker did not start");
      // oxlint-disable-next-line no-await-in-loop -- polls the workers' ready files
      await Bun.sleep(5);
    }
    writeFileSync(go, "go\n");
    for (const { child } of started) {
      // oxlint-disable-next-line no-await-in-loop -- each worker in turn
      const [code, out, err] = await Promise.all([
        child.exited,
        new Response(child.stdout as ReadableStream).text(),
        new Response(child.stderr as ReadableStream).text(),
      ]);
      expect({ code, err }).toEqual({ code: 0, err: "" });
      expect(JSON.parse(out.trim())).toMatchObject({ kind: "saved" });
    }
    expect(names()).toEqual({ "my-app": "My App", site: "Site" });
    expect(nameRecords()).toHaveLength(2);
    // The poll for the workers' start alone may take 30 seconds; their writes come after it.
  }, 60_000);
});

/** Put back the shard {@link breakShard} moved aside. */
function breakShardBack(path: string): void {
  rmSync(path, { recursive: true, force: true });
  renameSync(`${path}.aside`, path);
}
