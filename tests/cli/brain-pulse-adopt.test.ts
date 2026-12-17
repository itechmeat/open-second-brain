import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * `o2b brain pulse adopt` (change pulse-project-names, design D10; spec
 * `pulse-board` "The owner binds a 2.2.0 key with adopt", "Adopt refuses
 * what it cannot place", "After adopt the readers show the key's items
 * where the fold places them"): the owner places a group 2.2.0 wrote in a
 * project, or allows its move into "Outside projects", with one
 * `pulse-adopt` of human authority; what the fold makes of that record is
 * pinned here as the readers show it, not restated; and the concrete case
 * of the design runs end to end.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  PULSE_ADOPT_KIND,
  PULSE_STREAM,
  SESSION_ROLE_ENV,
} from "../../src/core/pulse/constants.ts";
import { adoptPulseGroup } from "../../src/core/pulse/adopt.ts";
import {
  pulseWrite,
  type PulseCaller,
  type PulseWriteInput,
} from "../../src/core/pulse/handler.ts";
import { refreshPulse } from "../../src/core/pulse/snapshot.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { readStreamRecords } from "../../src/core/store/read/stream-read.ts";
import { listShards } from "../../src/core/store/shard-list.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { partitionDir } from "../../src/core/store/store-paths.ts";
import { renderPulsePage } from "../../src/core/view/pulse-page.ts";
import { PULSE_VIEW_OPERATIONS } from "../../src/core/maintenance/pulse-operations.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import type { TestStore } from "../helpers/test-store.ts";
import { withChangeText } from "../core/pulse/fixtures/change-text.ts";
import { foldPulse as fold220 } from "../core/pulse/fixtures/fold-220/fold.ts";
import {
  deliver,
  foldOn,
  itemOf,
  machines,
  putRecords,
  recordsOn,
  writeOn,
  type Machine,
} from "../core/pulse/fixtures/machines.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { answerRec, closeRec, itemRec, ref, slotRec } from "../core/pulse/fixtures/records.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();
const DEVICE = "dev-a";
const HOUR = 3_600_000;
let parent: string;
let env: Record<string, string>;
beforeEach(() => {
  parent = mkTemp("o2b-pulse-adopt-cli-");
  const config = join(parent, "config.yaml");
  writeFileSync(config, "agent_name: owner-agent\n");
  env = {
    [STORE_ROOT_ENV]: join(parent, "store"),
    O2B_DEVICE_ID: DEVICE,
    HOME: join(parent, "home"),
    XDG_STATE_HOME: join(parent, "state"),
    LOCALAPPDATA: join(parent, "state"),
    OPEN_SECOND_BRAIN_CONFIG: config,
  };
});
afterEach(() => rmSync(parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const o2b = (args: ReadonlyArray<string>, extra: Record<string, string> = {}) =>
  runCli(["brain", "pulse", ...args], { env: { ...env, ...extra } });

/** Run `fn` with this test's machine environment, as an agent's server would. */
function onMachine<T>(fn: () => T): T {
  const saved = new Map(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    return fn();
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const root = (): string => env[STORE_ROOT_ENV]!;
const machine = (): Machine => ({ root: root(), device: DEVICE });
const adoptions = () =>
  readStreamRecords(root(), "shared", { stream: PULSE_STREAM }).records.filter(
    (r) => r.kind === PULSE_ADOPT_KIND,
  );

/** A caller in the repository `my-app`, or in the plain folder of key `zz`. */
const inMyApp: PulseCaller = {
  project: repoProject("my-app"),
  agent: "agent-1",
  session: "my-app-session",
  authority: "agent",
};
const inMistakenFolder: PulseCaller = {
  project: "outside",
  folderKey: "zz",
  agent: "agent-1",
  session: "mistaken-session",
  authority: "agent",
};
const owner: PulseCaller = { project: null, session: null, authority: "human" };

function write(caller: PulseCaller, input: PulseWriteInput) {
  return onMachine(() =>
    pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
      withChangeText(input),
    ),
  );
}

function raise(caller: PulseCaller, summary: string): string {
  const answer = write(caller, { changes: [{ action: "raise", kind: "notice", summary }] });
  if (answer.status !== "ok") throw new Error(`raise refused: ${JSON.stringify(answer)}`);
  return answer.results[0]!.token!;
}

/** 2.2.0 notices of the group `key` under one slot claim of `device`, an hour ago. */
function oldGroup(key: string, summaries: ReadonlyArray<string>, device = "dev-old") {
  const at = Date.now() - HOUR;
  const claim = ref(at - 1000);
  const items = summaries.map((summary, i) =>
    itemRec({
      ref: ref(at + i),
      claim,
      n: i + 1,
      at: at + i,
      device,
      project: key,
      summary,
      kind: "notice",
    }),
  );
  putRecords(machine(), [slotRec({ ref: claim, at: at - 1000, device }), ...items]);
  return items;
}

/** The Markdown page of this machine's board now. */
const page = (): string =>
  renderPulsePage(
    onMachine(() =>
      refreshPulse(openStore({ root: root(), device: DEVICE }), {
        view: PULSE_VIEW_OPERATIONS,
        now: Date.now,
      }),
    ).snapshot,
  );
const headings = (text: string): string[] =>
  text
    .split("\n")
    .filter((l) => l.startsWith("## "))
    .map((l) => l.slice(3));
function groupOfLine(text: string, summary: string): string {
  let heading = "";
  for (const line of text.split("\n")) {
    if (line.startsWith("## ")) heading = line.slice(3);
    if (line.endsWith(`: ${summary}`)) return heading;
  }
  throw new Error(`no line for ${summary} in\n${text}`);
}

async function init(): Promise<void> {
  const result = await runCli(["store", "init", "--partitions", "shared,private", "--json"], {
    env,
  });
  expect(result.returncode).toBe(0);
}

describe("o2b brain pulse adopt", () => {
  test("binds zz to my-app with one human adoption, and every reader shows the items there", async () => {
    await init();
    raise(inMyApp, "First of my app");
    oldGroup("zz", ["Mistaken one", "Mistaken two"]);
    expect((await o2b(["name", "my-app", "My App"])).returncode).toBe(0);
    const result = await o2b(["adopt", "zz", "my-app"]);
    expect({ code: result.returncode, stderr: result.stderr }).toEqual({ code: 0, stderr: "" });
    expect(result.stdout).toBe("Group zz now belongs to My App (2 items).\n");
    const [record] = adoptions();
    expect(adoptions()).toHaveLength(1);
    expect(record?.body).toMatchObject({ old_key: "zz", authority: "human" });
    expect(record?.body["project_id"]).toBeString();
    // The trigger's change of the adoption is one project change, naming the
    // project and its display name, and none per item it carried (change
    // pulse-causal-scope).
    const { changes, project_changes } = onMachine(() =>
      refreshPulse(openStore({ root: root(), device: DEVICE }), {
        view: PULSE_VIEW_OPERATIONS,
        now: Date.now,
      }),
    ).changes;
    expect(changes.filter((c) => c.op === "adopted")).toEqual([]);
    expect(
      project_changes.map((c) => [c.op, c.project, c.project_name, c.group, c.actor, c.spoken]),
    ).toEqual([["group_adopted", "my-app", "My App", "zz", "owner", null]]);
    const shown = page();
    expect(headings(shown)).toEqual(["My App", "Outside projects"]);
    expect(groupOfLine(shown, "Mistaken one")).toBe("My App");
    const listing = (await o2b([])).stdout;
    expect(listing).not.toContain("\nzz\n");
    expect(listing).toContain("Mistaken two");
  });

  test("q allows the move into Outside projects; --json names the target and the count", async () => {
    await init();
    oldGroup("zz", ["Mistaken one"]);
    const result = await o2b(["adopt", "zz", "q", "--json"]);
    expect(result.returncode).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({
      status: "ok",
      key: "zz",
      target: "outside",
      items: 1,
    });
    expect(JSON.parse(result.stdout)).not.toHaveProperty("language");
    expect(adoptions()[0]?.body).toMatchObject({
      old_key: "zz",
      outside: true,
      authority: "human",
    });
    expect(groupOfLine(page(), "Mistaken one")).toBe("Outside projects");
  });

  test("a key whose items stand under the project of that key is bound to it, and nothing moves", async () => {
    await init();
    raise(inMyApp, "First of my app");
    oldGroup("my-app", ["An old item of my app"]);
    const before = page();
    expect(groupOfLine(before, "An old item of my app")).toBe("my-app");
    expect((await o2b(["adopt", "my-app", "my-app"])).returncode).toBe(0);
    expect(page()).toBe(before);
    // A later write from an outside folder of that key has nothing due: it lands outside.
    const outside = write(
      { ...inMistakenFolder, folderKey: "my-app" },
      {
        changes: [{ action: "raise", kind: "notice", summary: "From outside" }],
      },
    );
    expect(outside.status).toBe("ok");
    expect(adoptions()).toHaveLength(1);
    expect(groupOfLine(page(), "From outside")).toBe("Outside projects");
  });

  test("refusals exit 1 with their reason and write nothing", async () => {
    await init();
    raise(inMyApp, "First of my app");
    oldGroup("zz", ["Mistaken one"]);
    oldGroup("yy", ["Other mistake"], "dev-old2");
    expect((await o2b(["adopt", "yy", "my-app"])).returncode).toBe(0);
    const cases: ReadonlyArray<readonly [ReadonlyArray<string>, string, string]> = [
      [["adopt", "nosuch", "my-app"], "unknown-group", "nosuch"],
      [["adopt", "yy", "q"], "already-adopted", "belongs to my-app already"],
      [["adopt", "zz", "nosuch"], "unknown-project", "nosuch"],
    ];
    for (const [args, reason, words] of cases) {
      const result = await o2b(args);
      expect({ args, code: result.returncode }).toEqual({ args, code: 1 });
      expect(result.stderr).toContain(reason);
      expect(result.stderr).toContain(words);
    }
    expect(adoptions()).toHaveLength(1);
    expect((await o2b(["adopt", "zz"])).returncode).toBe(2);
  });

  test("a shard of the board that cannot be read whole refuses incomplete-read", async () => {
    await init();
    raise(inMyApp, "First of my app");
    oldGroup("zz", ["Mistaken one"]);
    const shard = listShards(partitionDir(root(), "shared"), { stream: PULSE_STREAM }).find(
      (s) => s.device === DEVICE,
    )!;
    renameSync(shard.path, `${shard.path}.aside`);
    mkdirSync(shard.path);
    const result = await o2b(["adopt", "zz", "my-app"]);
    rmSync(shard.path, { recursive: true });
    renameSync(`${shard.path}.aside`, shard.path);
    expect(result.returncode).toBe(1);
    expect(result.stderr).toContain("incomplete-read");
    expect(adoptions()).toEqual([]);
  });

  test("a child session is refused with exit 1 and nothing is written", async () => {
    await init();
    oldGroup("zz", ["Mistaken one"]);
    const child = await o2b(["adopt", "zz", "q"], { [SESSION_ROLE_ENV]: "child" });
    expect(child.returncode).toBe(1);
    expect(child.stderr).toContain("child-session");
    expect(adoptions()).toEqual([]);
  });

  test("a display name is never an address: a project named outside and ma leave q and the letters as they were", async () => {
    await init();
    raise(inMyApp, "First of my app");
    raise({ ...inMyApp, project: repoProject("site") }, "First of site");
    oldGroup("zz", ["Mistaken one"]);
    expect((await o2b(["name", "site", "outside"])).returncode).toBe(0);
    expect((await o2b(["adopt", "zz", "outside"])).returncode).toBe(0);
    expect(adoptions()[0]?.body).toMatchObject({ outside: true });
    expect((await o2b(["name", "site", "ma"])).returncode).toBe(0);
    const letters = raise(inMyApp, "Second of my app").replace(/\d+$/, "");
    expect(letters).toBe("ma");
    const declared = await o2b(["checkpoint", "release 3", "--project", "ma"]);
    expect(declared.returncode).toBe(0);
  });
});

describe("what the fold makes of an owner's adoption, as the readers show it", () => {
  const stores: TestStore[] = [];
  afterEach(() => {
    for (const s of stores.splice(0).toReversed()) s.cleanup();
  });

  const at = (minutes: number) => Date.now() - 2 * HOUR + minutes * 60_000;

  function zzOn(m: Machine): { first: string; second: string } {
    const claim = ref(at(0));
    const first = ref(at(1));
    const second = ref(at(2));
    putRecords(m, [
      slotRec({ ref: claim, at: at(0), device: "dev-old" }),
      itemRec({
        ref: first,
        claim,
        n: 1,
        at: at(1),
        device: "dev-old",
        project: "zz",
        summary: "Old one",
        kind: "notice",
      }),
      itemRec({
        ref: second,
        claim,
        n: 2,
        at: at(2),
        device: "dev-old",
        project: "zz",
        summary: "Old two",
      }),
    ]);
    return { first, second };
  }

  test("an item answered in the rebuild of the adoption reports answered; an archived one reports no adoption", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const { first, second } = zzOn(m);
    // Closed with a retention that ended yesterday: archived, on no page.
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    putRecords(m, [
      closeRec({
        item: first,
        ref: ref(at(4)),
        at: at(4),
        device: "dev-old",
        keep_until: yesterday,
      }),
    ]);
    const store = openStore({ root: m.root, device: m.device });
    refreshPulse(store, { view: PULSE_VIEW_OPERATIONS, now: Date.now });
    expect(ownerAdoptsOn(m, "outside")).toMatchObject({ kind: "adopted", target: "outside" });
    putRecords(m, [answerRec({ item: second, text: "Yes", at: at(6), device: "dev-c" })]);
    const changes = refreshPulse(store, { view: PULSE_VIEW_OPERATIONS, now: Date.now }).changes
      .changes;
    expect(changes.filter((c) => c.item === first)).toEqual([]);
    expect(changes.filter((c) => c.item === second).map((c) => c.op)).toEqual(["answered"]);
  });

  test("two machines adopting zz into different targets before they sync keep the first in record order", () => {
    const [a, b] = machines(stores, "dev-a", "dev-b") as [Machine, Machine];
    zzOn(a);
    zzOn(b);
    expect(ownerAdoptsOn(a, "outside")).toMatchObject({ kind: "adopted" });
    // b's own project first, then its adoption, later than a's.
    const answer = writeOn(
      b,
      inMyApp,
      withChangeText({
        changes: [{ action: "raise", kind: "notice", summary: "First of my app on b" }],
      }),
    );
    expect(answer.status).toBe("ok");
    const id = foldOn(b).projects.get("my-app")!.id;
    expect(ownerAdoptsOn(b, id)).toMatchObject({ kind: "adopted" });
    deliver(a, b);
    deliver(b, a);
    for (const m of [a, b]) {
      const fold = foldOn(m);
      expect(itemOf(fold, "Old one").project).toBe("outside projects");
      expect(fold.rejected.filter((r) => r.kind === PULSE_ADOPT_KIND)).toHaveLength(1);
    }
  });

  function ownerAdoptsOn(m: Machine, target: string) {
    const saved = { root: process.env[STORE_ROOT_ENV], device: process.env["O2B_DEVICE_ID"] };
    process.env[STORE_ROOT_ENV] = m.root;
    process.env["O2B_DEVICE_ID"] = m.device;
    try {
      return adoptPulseGroup(openStore({ root: m.root, device: m.device }), "zz", target, {
        agent: "owner",
      });
    } finally {
      process.env[STORE_ROOT_ENV] = saved.root;
      process.env["O2B_DEVICE_ID"] = saved.device;
    }
  }

  test("a 2.2.0 record of zz written after the adoption shows under the target; 2.2.0 skips the adoption", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    zzOn(m);
    expect(ownerAdoptsOn(m, "outside")).toMatchObject({ kind: "adopted" });
    const claim = ref(Date.now() + 1000);
    putRecords(m, [
      slotRec({ ref: claim, at: Date.now() + 1000, slot: 2, device: "dev-old" }),
      itemRec({
        ref: ref(Date.now() + 2000),
        claim,
        n: 3,
        at: Date.now() + 2000,
        device: "dev-old",
        project: "zz",
        summary: "Old three",
        kind: "notice",
      }),
    ]);
    const fold = foldOn(m, Date.now() + 3000);
    expect(itemOf(fold, "Old three").project).toBe("outside projects");
    const old = fold220(recordsOn(m), { now: Date.now() + 3000 });
    expect([...old.items.values()].find((i) => i.fields.summary === "Old one")?.project).toBe("zz");
  });
});

describe("the concrete case of design D10", () => {
  test("adopt, a duplicate pair withdrawn where it may be, and the next write from the mistaken folder lands outside", async () => {
    await init();
    oldGroup("zz", ["Which host?", "Which port?"]);
    // Asks, which an agent of their project may withdraw: a notice is ended by the owner alone.
    const ask = (summary: string): string => {
      const answer = write(inMyApp, {
        changes: [{ action: "raise", kind: "question", summary, waiting: "blocked" }],
      });
      if (answer.status !== "ok") throw new Error(`raise refused: ${JSON.stringify(answer)}`);
      return answer.results[0]!.token!;
    };
    const host = ask("Which host?");
    const port = ask("Which port?");
    expect((await o2b(["name", "my-app", "My App"])).returncode).toBe(0);
    expect((await o2b(["adopt", "zz", "my-app"])).stdout).toBe(
      "Group zz now belongs to My App (2 items).\n",
    );
    const shown = page();
    expect(headings(shown)).toEqual(["My App", "Outside projects"]);
    for (const summary of ["Which host?", "Which port?"]) {
      expect(shown.split("\n").filter((l) => l.endsWith(`: ${summary}`))).toHaveLength(2);
    }
    const fromMistake = write(inMistakenFolder, {
      changes: [{ action: "withdraw", number: host }],
    });
    expect(fromMistake).toMatchObject({ status: "refused", reason: "other-project" });
    expect(write(inMyApp, { changes: [{ action: "withdraw", number: host }] })).toMatchObject({
      status: "ok",
    });
    expect(write(owner, { changes: [{ action: "withdraw", number: port }] })).toMatchObject({
      status: "ok",
    });
    const before = adoptions().length;
    const next = write(inMistakenFolder, {
      changes: [{ action: "raise", kind: "notice", summary: "Now from the right place" }],
    });
    expect(next.status).toBe("ok");
    expect(adoptions()).toHaveLength(before);
    expect(groupOfLine(page(), "Now from the right place")).toBe("Outside projects");
  });
});
