import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * Upgrading keeps every pulse group where it was (change topics-by-project,
 * review of pull request 418): a store written by the release before the
 * project rule (a linked folder, an unlinked repository whose folder name
 * differs from its remote's repository name, and a linked worktree of it)
 * shows the same groups after the upgrade. A folder whose group the board
 * holds under the key that release gave it keeps that key; the project
 * rule names only a project that has no group yet. Nothing is moved.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { writeVaultPointer } from "../../../src/core/brain/portability/pointer.ts";
import { SESSION_ROLE_ENV } from "../../../src/core/pulse/constants.ts";
import { pulseWrite, type PulseCaller } from "../../../src/core/pulse/handler.ts";
import {
  pulseGroupOf,
  pulseKnownIn,
  type PulseProjectIdentity,
} from "../../../src/core/pulse/identity.ts";
import { readPulseSnapshot } from "../../../src/core/pulse/snapshot.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import { partitionDir } from "../../../src/core/store/store-paths.ts";
import { TRANSPORT_REACH } from "../../../src/core/graph/transport-reach.ts";
import { MCPServer } from "../../../src/mcp/server.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { PULSE_HOST_FACTS } from "../../../src/core/maintenance/pulse-operations.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

let env: StoreEnv;
beforeEach(() => {
  env = makeStoreEnv("o2b-pulse-earlier-key-", { legacyTree: false });
  delete process.env[SESSION_ROLE_ENV];
});
afterEach(() => {
  env.cleanup();
});

type Answer = Record<string, unknown>;

/** A repository at `dir` whose remote `origin` is `url`, as git lays it out on disk. */
function repository(dir: string, url: string): string {
  mkdirSync(join(dir, ".git"), { recursive: true });
  writeFileSync(join(dir, ".git", "config"), `[remote "origin"]\n\turl = ${url}\n`);
  return dir;
}

/** A linked worktree `<root>/trees/<name>` of the main repository at `main`, as git lays it out. */
function worktree(root: string, main: string, name: string): string {
  const gitdir = join(main, ".git", "worktrees", name);
  mkdirSync(gitdir, { recursive: true });
  writeFileSync(join(gitdir, "commondir"), "../..\n");
  const wt = join(root, "trees", name);
  mkdirSync(wt, { recursive: true });
  writeFileSync(join(wt, ".git"), `gitdir: ${gitdir}\n`);
  return wt;
}

/** The folders of the store's owner. */
function folders() {
  const work = join(env.parent, "work");
  const notes = join(work, "notes");
  mkdirSync(notes, { recursive: true });
  writeVaultPointer(notes, env.vault);
  const checkout = repository(join(work, "checkout-a"), "https://example.invalid/org/atlas.git");
  const feature = worktree(work, checkout, "feature");
  const fresh = repository(join(work, "checkout-b"), "git@example.invalid:org/zephyr.git");
  return { notes, checkout, feature, fresh };
}

/** A raise as the release before wrote it: the caller stamped with the key that release gave. */
function raiseAsBefore(project: PulseProjectIdentity, summary: string): void {
  const caller: PulseCaller = { project, agent: "agent-1", session: null, authority: "agent" };
  const answer = withDeviceId("dev-a", () =>
    pulseWrite(
      { view: PULSE_VIEW_OPERATIONS, caller, configPath: defaultConfigPath() },
      withChangeText({
        changes: [{ action: "raise", kind: "question", summary, waiting: "blocked" }],
      }),
    ),
  );
  expect(answer.status).toBe("ok");
}

function server(dir: string): MCPServer {
  return new MCPServer(
    { vault: env.vault, configPath: env.configPath },
    { reach: TRANSPORT_REACH.local, workspaceDir: dir },
  );
}

async function call(dir: string, args: Answer): Promise<Answer> {
  return (await server(dir).callTool("brain_pulse", withChangeText(args as never) as Answer))[
    "structuredContent"
  ] as Answer;
}

const raise = (summary: string): Answer => ({
  op: "write",
  changes: [{ action: "raise", kind: "question", summary, waiting: "blocked" }],
});

/** Every group of the board, by project key, with the summaries of its items. */
async function groups(dir: string): Promise<Record<string, string[]>> {
  const all = await call(dir, { op: "read", scope: "all" });
  const out: Record<string, string[]> = {};
  for (const group of all["groups"] as Answer[]) {
    const items = (group["items"] as Answer[] | undefined) ?? [];
    out[String(group["project"])] = items.map((i) => String(i["summary"])).toSorted();
  }
  return out;
}

describe("a store of the release before keeps its groups", () => {
  test("a linked folder, a clone named apart from its remote and its worktree keep their groups; a new repository takes its remote's name", async () => {
    const { notes, checkout, feature, fresh } = folders();
    // The store as the release before wrote it: the linked folder by its
    // name, the repository (and its worktree) by its root folder's name.
    raiseAsBefore({ origin: "association", name: "notes", key: "notes" }, "notes item");
    raiseAsBefore({ origin: "repository", name: "checkout-a", key: "checkout-a" }, "clone item");
    const before = await groups(notes);
    expect(Object.keys(before).toSorted()).toEqual(["checkout-a", "notes"]);

    // The upgraded server, in each folder.
    for (const [dir, group] of [
      [notes, "notes"],
      [checkout, "checkout-a"],
      [feature, "checkout-a"],
    ] as const) {
      // oxlint-disable-next-line no-await-in-loop -- one folder at a time, each write after its read
      const read = await call(dir, { op: "read" });
      expect([dir, read["group"]]).toEqual([dir, group]);
      expect((read["groups"] as Answer[]).map((g) => g["project"])).toEqual([group]);
      // oxlint-disable-next-line no-await-in-loop -- one folder at a time, each write after its read
      const wrote = await call(dir, raise(`after from ${basename(dir)}`));
      expect([dir, wrote["status"], wrote["group"]]).toEqual([dir, "ok", group]);
    }
    // A repository the board has no group of yet is named by the project rule.
    const wrote = await call(fresh, raise("a new project"));
    expect([wrote["status"], wrote["group"]]).toEqual(["ok", "zephyr"]);

    const after = await groups(notes);
    expect(after).toEqual({
      notes: ["after from notes", "notes item"],
      "checkout-a": ["after from checkout-a", "after from feature", "clone item"],
      zephyr: ["a new project"],
    });

    // The session start and the reply hook name the same group from the snapshot.
    const store = openStore({ root: env.storeRoot, device: "dev-a" });
    const snapshot = readPulseSnapshot(store)!;
    for (const dir of [checkout, feature]) {
      expect(pulseGroupOf(dir, env.vault, PULSE_HOST_FACTS, pulseKnownIn(snapshot))).toBe(
        "checkout-a",
      );
    }
    expect(pulseGroupOf(fresh, env.vault, PULSE_HOST_FACTS, pulseKnownIn(snapshot))).toBe("zephyr");
  });

  test("a raise from a folder with an earlier key is written when the settings cannot be listed", async () => {
    const { checkout } = folders();
    raiseAsBefore({ origin: "repository", name: "checkout-a", key: "checkout-a" }, "clone item");
    // A file where the settings folder belongs: listing the settings throws.
    const settings = join(partitionDir(env.storeRoot, "shared"), "settings");
    rmSync(settings, { recursive: true, force: true });
    writeFileSync(settings, "not a folder");
    const wrote = await call(checkout, raise("during the failure"));
    // The write commits first, in the group the board holds, and says the board was not rebuilt.
    expect([wrote["status"], wrote["group"]]).toEqual(["ok", "checkout-a"]);
    expect(String(wrote["board_error"])).toContain("recorded");
    rmSync(settings, { force: true });
    expect(await groups(checkout)).toEqual({
      "checkout-a": ["clone item", "during the failure"],
    });
  });

  test("on an empty board the clone takes its remote's name", async () => {
    const { checkout, feature } = folders();
    for (const dir of [checkout, feature]) {
      // oxlint-disable-next-line no-await-in-loop -- the second folder writes after the first
      const wrote = await call(dir, raise("first"));
      expect([wrote["status"], wrote["group"]]).toEqual(["ok", "atlas"]);
    }
  });
});
