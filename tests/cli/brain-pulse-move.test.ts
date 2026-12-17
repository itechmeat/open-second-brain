import { defaultConfigPath } from "../../src/core/config.ts";
/**
 * `o2b brain pulse move <token> <project> [--json]` (change pulse-notices,
 * design D10.1): moves one item to another project (or Outside projects),
 * from a project of this release or an unadopted 2.2.0 group, prints old
 * and new tokens, and refuses unknown, ambiguous, archived or invalid
 * targets without writing anything.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { PULSE_MOVE_KIND, PULSE_STREAM, SESSION_ROLE_ENV } from "../../src/core/pulse/constants.ts";
import { foldPulse, readPulseRecords } from "../../src/core/pulse/fold.ts";
import {
  pulseWrite,
  type PulseCaller,
  type PulseWriteInput,
} from "../../src/core/pulse/handler.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { readStreamRecords } from "../../src/core/store/read/stream-read.ts";
import { listShards } from "../../src/core/store/shard-list.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { partitionDir } from "../../src/core/store/store-paths.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { withChangeText } from "../core/pulse/fixtures/change-text.ts";
import { putRecords, type Machine } from "../core/pulse/fixtures/machines.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { closeRec, itemRec, ref, slotRec } from "../core/pulse/fixtures/records.ts";
import { PULSE_VIEW_OPERATIONS } from "../../src/core/maintenance/pulse-operations.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();
const DEVICE = "dev-a";
const HOUR = 3_600_000;
let parent: string;
let env: Record<string, string>;

beforeEach(() => {
  parent = mkTemp("o2b-pulse-move-cli-");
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
const moves = () =>
  readStreamRecords(root(), "shared", { stream: PULSE_STREAM }).records.filter(
    (r) => r.kind === PULSE_MOVE_KIND,
  );

const inProject = (name: string): PulseCaller => ({
  project: repoProject(name),
  agent: "agent-1",
  session: `${name}-s`,
  authority: "agent",
});

function write(caller: PulseCaller, input: PulseWriteInput) {
  return onMachine(() =>
    pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
      withChangeText(input),
    ),
  );
}

function raise(caller: PulseCaller, summary: string, kind: "notice" | "question" = "notice") {
  const waiting = kind === "notice" ? {} : { waiting: "blocked" };
  const answer = write(caller, { changes: [{ action: "raise", kind, summary, ...waiting }] });
  if (answer.status !== "ok") throw new Error(`raise refused: ${JSON.stringify(answer)}`);
  return answer.results[0]!.token!;
}

async function init(): Promise<void> {
  const result = await runCli(["store", "init", "--partitions", "shared,private", "--json"], {
    env,
  });
  expect(result.returncode).toBe(0);
}

function oldGroup(key: string, summaries: ReadonlyArray<string>, device = "dev-old", slot = 2) {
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
  putRecords(machine(), [slotRec({ ref: claim, slot, at: at - 1000, device }), ...items]);
  return items;
}

describe("o2b brain pulse move", () => {
  test("moves an item from a 2.2.0 group and prints old and new tokens", async () => {
    await init();
    const targetToken = raise(inProject("fx-app"), "Existing fx item");
    expect(targetToken).toBe("fa1");
    oldGroup("legacy-zz", ["First legacy", "Second legacy"], "dev-old", 2);

    const res = await o2b(["move", "2.1", "fa"]);
    expect({ code: res.returncode, stderr: res.stderr }).toEqual({ code: 0, stderr: "" });
    expect(res.stdout).toBe("=2.1 move: recorded, now =fa2\n");
    expect(moves()).toHaveLength(1);
    expect(moves()[0]?.body).toMatchObject({ authority: "human", claim: { n: 2 } });

    // Rest of legacy group is untouched; moved item is reachable by both tokens.
    const listing = (await o2b([])).stdout;
    expect(listing).toContain("legacy-zz");
    expect(listing).toContain("Second legacy");
    expect(listing).toContain("=fa2");
    expect((await o2b(["show", "2.1"])).stdout).toContain("=fa2");
  });

  test("accepts folder name, project id and q/outside; rejects display name", async () => {
    await init();
    const a1 = raise(inProject("alpha-app"), "Item one");
    const a2 = raise(inProject("alpha-app"), "Item two");
    const b1 = raise(inProject("beta-app"), "Beta seed");
    expect([a1, a2, b1]).toEqual(["aa1", "aa2", "ba1"]);
    expect((await o2b(["name", "beta-app", "Pretty Beta"])).returncode).toBe(0);

    // Display name is rejected.
    const byDisplay = await o2b(["move", a1, "Pretty Beta"]);
    expect(byDisplay.returncode).toBe(1);
    expect(byDisplay.stderr).toContain("unknown-project");

    // Folder name works.
    const byFolder = await o2b(["move", a1, "beta-app", "--json"]);
    expect(byFolder.returncode).toBe(0);
    expect(JSON.parse(byFolder.stdout)).toMatchObject({
      status: "ok",
      outcome: "recorded",
      previous_token: "aa1",
      token: "ba2",
      target: "beta-app",
    });

    // Moving into Outside projects with q works.
    const toQ = await o2b(["move", a2, "q"]);
    expect(toQ.returncode).toBe(0);
    expect(toQ.stdout).toBe("=aa2 move: recorded, now =q1\n");

    // Moving back by canonical project id works even when alpha-app has no items left.
    const alphaId = onMachine(() => {
      const store = openStore({ root: root(), device: DEVICE });
      return foldPulse(readPulseRecords(store).records, { now: Date.now() }).projects.get(
        "alpha-app",
      )!.id;
    });
    const byId = await o2b(["move", "q1", alphaId]);
    expect(byId.returncode).toBe(0);
    expect(byId.stdout).toBe("=q1 move: recorded, now =aa3\n");
  });

  test("moving to the project it already belongs to exits 0 with nothing to move", async () => {
    await init();
    const a1 = raise(inProject("alpha-app"), "Already here");
    const res = await o2b(["move", a1, "aa"]);
    expect({ code: res.returncode, stderr: res.stderr }).toEqual({ code: 0, stderr: "" });
    expect(res.stdout).toContain("nothing to move");
    expect(moves()).toHaveLength(0);

    const resJson = await o2b(["move", a1, "aa", "--json"]);
    expect(resJson.returncode).toBe(0);
    expect(JSON.parse(resJson.stdout)).toMatchObject({
      status: "ok",
      outcome: "already_recorded",
      token: "aa1",
      previous_token: "aa1",
    });
  });

  test("refusals exit 1 with no record written; bad usage exits 2", async () => {
    await init();
    const a1 = raise(inProject("alpha-app"), "Existing item");
    const b1 = raise(inProject("beta-app"), "Beta item");
    expect([a1, b1]).toEqual(["aa1", "ba1"]);

    // Archived item
    const archItems = oldGroup("arch-g", ["Archived item"], "dev-old", 3);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    putRecords(machine(), [
      closeRec({
        item: archItems[0]!.body["ref"] as string,
        ref: ref(Date.now() - 30 * 60_000),
        at: Date.now() - 30 * 60_000,
        device: "dev-old",
        keep_until: yesterday,
      }),
    ]);

    // Ambiguous token: two items with the same 2.2.0 number 4.1 (settled collision within 7 days)
    const now = Date.now() - 10 * 60_000;
    const claimA = ref(now - 5000);
    const claimB = ref(now - 4000);
    const dupA = ref(now - 3000);
    const dupB = ref(now - 2000);
    putRecords(machine(), [
      slotRec({ ref: claimA, slot: 4, at: now - 5000, device: "dev-x" }),
      slotRec({ ref: claimB, slot: 4, at: now - 4000, device: "dev-y" }),
      itemRec({
        ref: dupA,
        claim: claimA,
        n: 1,
        at: now - 3000,
        device: "dev-x",
        project: "dup-g",
        summary: "Dup holder",
        kind: "notice",
      }),
      itemRec({
        ref: dupB,
        claim: claimB,
        n: 1,
        at: now - 2000,
        device: "dev-y",
        project: "dup-g",
        summary: "Dup displaced",
        kind: "notice",
      }),
    ]);
    // Trigger renumber so 4.1 names both dupA (holder) and dupB (was 4.1)
    expect(raise(inProject("alpha-app"), "Trigger renumber")).toBe("aa2");

    // Unknown token
    const unknownTok = await o2b(["move", "zz99", "ba"]);
    expect(unknownTok.returncode).toBe(1);
    expect(unknownTok.stderr).toContain("unknown-number");

    // Ambiguous token lists candidates
    const ambig = await o2b(["move", "4.1", "ba"]);
    expect(ambig.returncode).toBe(1);
    expect(ambig.stderr).toContain("Dup holder");
    expect(ambig.stderr).toContain("Dup displaced");

    // Unknown project
    const unknownProj = await o2b(["move", a1, "nosuch"]);
    expect(unknownProj.returncode).toBe(1);
    expect(unknownProj.stderr).toContain("unknown-project");

    // Archived item
    const arch = await o2b(["move", "3.1", "ba"]);
    expect(arch.returncode).toBe(1);
    expect(arch.stderr).toContain("archived");

    // Child session
    const child = await o2b(["move", a1, "ba"], { [SESSION_ROLE_ENV]: "child" });
    expect(child.returncode).toBe(1);
    expect(child.stderr).toContain("child-session");

    // Wrong arg count
    expect((await o2b(["move", a1])).returncode).toBe(2);
    expect((await o2b(["move", a1, "ba", "extra"])).returncode).toBe(2);

    // Incomplete read
    const shard = listShards(partitionDir(root(), "shared"), { stream: PULSE_STREAM }).find(
      (s) => s.device === DEVICE,
    )!;
    renameSync(shard.path, `${shard.path}.aside`);
    mkdirSync(shard.path);
    const incomplete = await o2b(["move", a1, "ba"]);
    rmSync(shard.path, { recursive: true });
    renameSync(`${shard.path}.aside`, shard.path);
    expect(incomplete.returncode).toBe(1);
    expect(incomplete.stderr).toContain("incomplete-read");

    expect(moves()).toHaveLength(0);
  });
});
