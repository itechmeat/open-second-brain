import { PULSE_SETTINGS } from "../../helpers/pulse-settings.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * The owner's order of the projects (change pulse-project-order, design
 * D1 and D2; spec `pulse-board` "The owner's order of the projects is a
 * shared setting" and "Every reader of the board follows the owner's
 * order"): the shared setting `pulse.project_order`, the one ordering
 * rule, and every reader of the board in that order.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  BrainSettingError,
  setBrainSetting,
} from "../../../src/core/brain/policy/settings-write.ts";
import { pulseRead, pulseWrite } from "../../../src/core/pulse/handler.ts";
import {
  orderPulseGroups,
  writePulseProjectOrder,
  type PulseOrderContext,
} from "../../../src/core/pulse/project-order.ts";
import { PULSE_STREAM } from "../../../src/core/pulse/constants.ts";
import {
  pulseSnapshotPath,
  readPulseSnapshot,
  refreshPulse,
} from "../../../src/core/pulse/snapshot.ts";
import { appendRecord } from "../../../src/core/store/appender.ts";
import { foldSettings, settingValue } from "../../../src/core/store/fold-settings.ts";
import { parseHlc } from "../../../src/core/store-engine/index.ts";
import { listShards } from "../../../src/core/store/shard-list.ts";
import { partitionDir } from "../../../src/core/store-engine/index.ts";
import { boardForBrowser } from "../../../src/core/pages/pulse/web-board.ts";
import { readStreamRecords } from "../../../src/core/store/read/stream-read.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { makeTestStore, type TestStore } from "../../helpers/test-store.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { repoProject } from "./fixtures/project.ts";
import { claimAndItem } from "./fixtures/records.ts";
import { readPulseSnapshot230 } from "./fixtures/snapshot-230-reader.ts";
import {
  foldSettings as foldSettings230,
  settingValue as settingValue230,
} from "../store/fixtures/settings-230/fold-settings.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";
import { renderPulsePage } from "../../helpers/pulse-page.ts";

const DEVICE = "dev-a";
let store: TestStore;
let handle: StoreHandle;

beforeEach(() => {
  store = makeTestStore("o2b-pulse-order-");
  handle = openStore({ root: store.root, device: DEVICE });
});
afterEach(() => store.cleanup());

const callerOf = (project: string | "outside") =>
  ({
    project: project === "outside" ? "outside" : repoProject(project),
    agent: "agent-1",
    session: null,
    authority: "agent",
  }) as const;

function raise(project: string, summary: string): void {
  const answer = withDeviceId(DEVICE, () =>
    pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller: callerOf(project), configPath: defaultConfigPath() },
      withChangeText({ changes: [{ action: "raise", kind: "notice", summary }] }),
    ),
  );
  if (answer.status !== "ok") throw new Error(`raise refused: ${JSON.stringify(answer)}`);
}

/** Projects alpha, beta and gamma in that order of first appearance, and one item outside. */
function threeProjects(): Record<string, string> {
  raise("alpha", "first of alpha");
  raise("beta", "first of beta");
  raise("gamma", "first of gamma");
  raise("outside", "one outside");
  const snapshot = withDeviceId(
    DEVICE,
    () => refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: Date.now }).snapshot,
  );
  return Object.fromEntries(snapshot.groups.map((g) => [g.name ?? g.project, g.id ?? ""] as const));
}

/** Run `fn` as this machine's device, as every entry point does. */
const asDevice = <T>(fn: () => T): T => withDeviceId(DEVICE, fn);

const settingsCtx = (authority: "human" | "agent") => ({
  vault: null,
  authority,
  agent: "owner",
  settings: PULSE_SETTINGS,
  forgetDreamOwnerCheck: () => {},
  configPath: defaultConfigPath(),
});

const namesOf = (
  groups: ReadonlyArray<{ readonly name: string | null; readonly project: string }>,
) => groups.map((g) => g.name ?? g.project);

const orderAs = (ids: ReadonlyArray<string>, ctx: PulseOrderContext) =>
  asDevice(() => writePulseProjectOrder(handle, ids, ctx));

const refreshed = () =>
  withDeviceId(
    DEVICE,
    () => refreshPulse(handle, { view: PULSE_VIEW_OPERATIONS, now: Date.now }).snapshot,
  );

describe("the setting", () => {
  test("an agent cannot set it; the owner can, and a value of the wrong shape is refused", () => {
    const ids = threeProjects();
    const agent = () =>
      asDevice(() => setBrainSetting(settingsCtx("agent"), "pulse.project_order", [ids["gamma"]!]));
    expect(agent).toThrow(BrainSettingError);
    try {
      agent();
    } catch (err) {
      expect((err as BrainSettingError).code).toBe("operator_only_setting");
    }
    for (const bad of [
      [],
      ["outside", "outside"],
      ["old:Notes"],
      ["old:"],
      ["x:notes"],
      ["a".repeat(65)],
      Array.from({ length: 65 }, (_, i) => `p${i}`),
      "outside",
      [7],
    ]) {
      let code: string | null = null;
      try {
        asDevice(() => setBrainSetting(settingsCtx("human"), "pulse.project_order", bad));
      } catch (err) {
        code = (err as BrainSettingError).code;
      }
      expect({ bad, code }).toEqual({ bad, code: "invalid_setting_value" });
    }
    const set = asDevice(() =>
      setBrainSetting(settingsCtx("human"), "pulse.project_order", [ids["gamma"]!, "outside"]),
    );
    expect(set.changed).toBe(true);
  });

  // What an older release makes of the record is not run here: the frozen
  // copies of the 2.3.0 settings fold and snapshot reader below check their
  // checks, and the installed 2.3.0 command was run by hand on such a store.
  test("it is stored as one setting-set record with a list value and human authority", () => {
    const ids = threeProjects();
    asDevice(() => setBrainSetting(settingsCtx("human"), "pulse.project_order", [ids["beta"]!]));
    const records = readStreamRecords(store.root, "shared", { stream: "settings" }).records;
    const order = records.filter((r) => r.body["key"] === "pulse.project_order");
    expect(order).toHaveLength(1);
    expect(order[0]?.kind).toBe("setting-set");
    expect(order[0]?.body).toMatchObject({ value: [ids["beta"]], authority: "human" });
  });
});

const g = (id: string | null, kind = "project") => ({ id, kind, name: id });
const idsOf = (groups: ReadonlyArray<{ readonly id: string | null }>) => groups.map((x) => x.id);

describe("the ordering rule", () => {
  const today = [g("a"), g("b"), g("c"), g(null, "old"), g("outside", "outside")];

  test("no order keeps today's order", () => {
    expect(idsOf(orderPulseGroups(today, null))).toEqual(["a", "b", "c", null, "outside"]);
  });

  test("named first in the order, then the others as they were, outside last unless named", () => {
    expect(idsOf(orderPulseGroups(today, ["c", "a"]))).toEqual(["c", "a", "b", null, "outside"]);
    expect(idsOf(orderPulseGroups(today, ["c", "outside", "a"]))).toEqual([
      "c",
      "outside",
      "a",
      "b",
      null,
    ]);
  });

  test("an unknown id is skipped; an unadopted 2.2.0 group is named old:<key>", () => {
    const withOld = [g("a"), g(null, "old"), g("outside", "outside")].map((x, i) =>
      i === 1 ? { ...x, project: "notes" } : x,
    );
    expect(idsOf(orderPulseGroups(today, ["zz", "b"]))).toEqual(["b", "a", "c", null, "outside"]);
    expect(orderPulseGroups(withOld, ["old:notes"]).map((x) => x.kind)).toEqual([
      "old",
      "project",
      "outside",
    ]);
  });
});

describe("every reader follows the order", () => {
  test("the snapshot, the Markdown page, the board JSON and the read answer", () => {
    const ids = threeProjects();
    expect(namesOf(refreshed().groups)).toEqual(["alpha", "beta", "gamma", "outside projects"]);
    orderAs([ids["gamma"]!, "outside", ids["alpha"]!], {
      vault: null,
      agent: "owner",
      settings: PULSE_SETTINGS,
      configPath: defaultConfigPath(),
    });
    const snapshot = refreshed();
    expect(snapshot.project_order).toEqual([ids["gamma"]!, "outside", ids["alpha"]!]);
    expect(namesOf(snapshot.groups)).toEqual(["gamma", "outside projects", "alpha", "beta"]);
    expect(readPulseSnapshot(handle)?.project_order).toEqual(snapshot.project_order);

    const page = renderPulsePage(snapshot);
    const headings = page.split("\n").filter((line) => line.startsWith("## "));
    expect(headings).toEqual(["## gamma", "## Outside projects", "## alpha", "## beta"]);

    const web = boardForBrowser(snapshot, { markdownPage: null });
    expect(web.groups.map((x) => x.name)).toEqual(["gamma", "Outside projects", "alpha", "beta"]);

    const read = withDeviceId(DEVICE, () =>
      pulseRead(
        { view: PULSE_VIEW_OPERATIONS, caller: callerOf("alpha"), configPath: defaultConfigPath() },
        { scope: "all" },
      ),
    );
    expect(read.status).toBe("ok");
    if (read.status === "ok" && "groups" in read) {
      expect(read.groups.map((x) => x.project)).toEqual([
        "gamma",
        "outside projects",
        "alpha",
        "beta",
      ]);
    }
  });

  test("an empty Outside projects named first stands first on the page and in the board JSON", () => {
    raise("alpha", "first of alpha");
    raise("beta", "first of beta");
    const ids = Object.fromEntries(refreshed().groups.map((x) => [x.name, x.id] as const));
    orderAs(["outside", ids["beta"]!], {
      vault: null,
      agent: "owner",
      settings: PULSE_SETTINGS,
      configPath: defaultConfigPath(),
    });
    const snapshot = refreshed();
    const headings = renderPulsePage(snapshot)
      .split("\n")
      .filter((line) => line.startsWith("## "));
    expect(headings).toEqual(["## Outside projects", "## beta", "## alpha"]);
    expect(boardForBrowser(snapshot, { markdownPage: null }).groups.map((x) => x.name)).toEqual([
      "Outside projects",
      "beta",
      "alpha",
    ]);
  });

  test("a new project goes after the named ones; unknown ids are dropped from the write", () => {
    const ids = threeProjects();
    const written = orderAs(["unknown-id", ids["beta"]!, ids["beta"]!], {
      vault: null,
      agent: "owner",
      settings: PULSE_SETTINGS,
      configPath: defaultConfigPath(),
    });
    expect(written).toEqual({ kind: "saved", order: [ids["beta"]!] });
    raise("delta", "first of delta");
    expect(namesOf(refreshed().groups)).toEqual([
      "beta",
      "alpha",
      "gamma",
      "delta",
      "outside projects",
    ]);
  });

  test("a list that keeps no known id writes nothing", () => {
    threeProjects();
    expect(
      orderAs(["unknown-id"], {
        vault: null,
        agent: "owner",
        settings: PULSE_SETTINGS,
        configPath: defaultConfigPath(),
      }),
    ).toEqual({
      kind: "empty",
    });
    const records = readStreamRecords(store.root, "shared", { stream: "settings" }).records;
    expect(records.filter((r) => r.body["key"] === "pulse.project_order")).toEqual([]);
  });

  test("this release reads a snapshot file without project_order (the shape 2.3.0 writes) whole, with the default places", () => {
    const ids = threeProjects();
    orderAs(["outside", ids["gamma"]!], {
      vault: null,
      agent: "owner",
      settings: PULSE_SETTINGS,
      configPath: defaultConfigPath(),
    });
    const written = refreshed();
    expect(written.project_order).toEqual(["outside", ids["gamma"]!]);
    // The same document as 2.3.0 writes it: no `project_order` key.
    const { project_order: _dropped, ...legacy } = written;
    writeFileSync(pulseSnapshotPath(handle), `${JSON.stringify(legacy, null, 2)}\n`);
    const read = readPulseSnapshot(handle);
    expect(read).not.toBeNull();
    expect(read?.project_order).toBeUndefined();
    // Without the field, "Outside projects" goes back to its default place, last.
    const headings = renderPulsePage(read!)
      .split("\n")
      .filter((line) => line.startsWith("## "));
    expect(headings.at(-1)).toBe("## Outside projects");
    expect(boardForBrowser(read!, { markdownPage: null }).groups.at(-1)?.name).toBe(
      "Outside projects",
    );
  });

  test("frozen copies of the 2.3.0 settings fold and snapshot reader take the new records and snapshot", () => {
    const ids = threeProjects();
    legacyGroup("notes", "dev-old1");
    orderAs(["old:notes", ids["gamma"]!], {
      vault: null,
      agent: "owner",
      settings: PULSE_SETTINGS,
      configPath: defaultConfigPath(),
    });
    const records = readStreamRecords(store.root, "shared", { stream: "settings" }).records;
    // 2.3.0 knows no rule for the key: it keeps the value as it is and rejects nothing.
    const fold = foldSettings230(records);
    expect(fold.rejected).toEqual([]);
    expect(settingValue230(fold, "pulse.project_order")).toEqual(["old:notes", ids["gamma"]!]);
    refreshed();
    expect(readPulseSnapshot230(handle)).not.toBeNull();
  });
});

/** Append one settings record for the order with `authority`. */
const record = (kind: "setting-set" | "setting-unset", authority: string, extra = {}) =>
  asDevice(() =>
    appendRecord(handle, {
      partition: "shared",
      stream: "settings",
      kind,
      agent: authority === "human" ? "owner" : "agent-1",
      body: { key: "pulse.project_order", authority, ...extra },
    }),
  );
const orderFold = () =>
  foldSettings(readStreamRecords(store.root, "shared", { stream: "settings" }).records);

/** Put 2.2.0 records of the group `key` into the store, from a machine of their own. */
function legacyGroup(key: string, device: string): void {
  const now = Date.now();
  for (const r of claimAndItem({ at: now - 3_600_000, device, project: key, kind: "notice" })
    .records) {
    const month = new Date(parseHlc(r.hlc)!.physical).toISOString().slice(0, 7);
    const dir = join(partitionDir(store.root, "shared"), PULSE_STREAM, r.device);
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, `${month}.jsonl`), `${JSON.stringify(r)}\n`);
  }
}

describe("only the owner's records set the order (finding 4)", () => {
  test("a set, a seed or an unset of another authority is ignored and counted as rejected", () => {
    const ids = threeProjects();
    record("setting-set", "agent", { value: [ids["gamma"]!] });
    record("setting-set", "agent", { value: ["outside"], seeded: true });
    let fold = orderFold();
    expect(settingValue(fold, "pulse.project_order")).toBeNull();
    expect(fold.rejected).toHaveLength(2);
    expect(namesOf(refreshed().groups)).toEqual(["alpha", "beta", "gamma", "outside projects"]);
    record("setting-set", "human", { value: [ids["beta"]!] });
    record("setting-unset", "agent");
    fold = orderFold();
    expect(settingValue(fold, "pulse.project_order")).toEqual([ids["beta"]!]);
    expect(fold.rejected).toHaveLength(3);
    expect(fold.rejected.every((r) => /owner/.test(r.reason))).toBe(true);
    expect(namesOf(refreshed().groups)[0]).toBe("beta");
  });
});

describe("a write sees the whole board of its own store (findings 2 and 5)", () => {
  test("a board that cannot be read whole refuses the write, and nothing is written", () => {
    const ids = threeProjects();
    const shard = listShards(partitionDir(store.root, "shared"), { stream: PULSE_STREAM })[0]!;
    rmSync(shard.path);
    mkdirSync(shard.path);
    const written = orderAs([ids["gamma"]!, "outside"], {
      vault: null,
      agent: "owner",
      settings: PULSE_SETTINGS,
      configPath: defaultConfigPath(),
    });
    expect(written.kind).toBe("incomplete");
    expect(readStreamRecords(store.root, "shared", { stream: "settings" }).records).toEqual([]);
  });

  test("a store the configuration no longer names refuses the write, and neither store is written", () => {
    const ids = threeProjects();
    const other = makeTestStore("o2b-pulse-order-other-");
    try {
      const written = orderAs([ids["gamma"]!], {
        vault: null,
        agent: "owner",
        settings: PULSE_SETTINGS,
        configPath: defaultConfigPath(),
      });
      expect(written.kind).toBe("other-store");
      for (const root of [store.root, other.root]) {
        expect(readStreamRecords(root, "shared", { stream: "settings" }).records).toEqual([]);
      }
    } finally {
      other.cleanup();
    }
  });
});

describe("a group written by 2.2.0 and never adopted has a place of its own", () => {
  test("old:<key> orders it like a project; the setting, the write and every reader take it", () => {
    const ids = threeProjects();
    legacyGroup("notes", "dev-old1");
    expect(namesOf(refreshed().groups)).toEqual([
      "alpha",
      "beta",
      "gamma",
      "notes",
      "outside projects",
    ]);
    const written = orderAs(["old:notes", "outside", ids["alpha"]!, "old:gone"], {
      vault: null,
      agent: "owner",
      settings: PULSE_SETTINGS,
      configPath: defaultConfigPath(),
    });
    expect(written).toEqual({ kind: "saved", order: ["old:notes", "outside", ids["alpha"]!] });
    const snapshot = refreshed();
    expect(namesOf(snapshot.groups)).toEqual([
      "notes",
      "outside projects",
      "alpha",
      "beta",
      "gamma",
    ]);
    expect(boardForBrowser(snapshot, { markdownPage: null }).groups.map((x) => x.id)[0]).toBe(
      "old:notes",
    );
  });

  test("adopted later, its place passes to the project it joins when that project has none", () => {
    const ids = threeProjects();
    legacyGroup("notes", "dev-old1");
    orderAs(["old:notes", ids["beta"]!], {
      vault: null,
      agent: "owner",
      settings: PULSE_SETTINGS,
      configPath: defaultConfigPath(),
    });
    raise("notes", "first write of the notes project");
    expect(namesOf(refreshed().groups)).toEqual([
      "notes",
      "beta",
      "alpha",
      "gamma",
      "outside projects",
    ]);
  });

  test("adopted into a project that has a place, its own place is dropped", () => {
    const ids = threeProjects();
    legacyGroup("notes", "dev-old1");
    orderAs(["old:notes", ids["beta"]!, ids["alpha"]!], {
      vault: null,
      agent: "owner",
      settings: PULSE_SETTINGS,
      configPath: defaultConfigPath(),
    });
    // A write of project alpha from the folder whose 2.2.0 key is notes adopts the group into alpha.
    const answer = withDeviceId(DEVICE, () =>
      pulseWrite(
        {
          view: PULSE_VIEW_OPERATIONS,
          caller: { ...callerOf("alpha"), folderKey: "notes" },
          configPath: defaultConfigPath(),
        },
        withChangeText({ changes: [{ action: "raise", kind: "notice", summary: "adopts notes" }] }),
      ),
    );
    expect(answer.status).toBe("ok");
    expect(namesOf(refreshed().groups)).toEqual(["beta", "alpha", "gamma", "outside projects"]);
  });
});
