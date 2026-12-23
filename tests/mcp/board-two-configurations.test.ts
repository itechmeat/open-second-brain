/**
 * Two brains on one machine: a server started for one configuration while
 * the environment names another. Every read and write of the board tool
 * stays with the server's own brain: nothing of the other is shown, and
 * nothing is written to it.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { openInstall } from "../../src/core/install/index.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { initStore } from "../../src/core/store/store-init.ts";
import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { changedPaths, treeEntries } from "../helpers/vault-digest.ts";
import { card, milestone, pledge, topic, writeSource } from "../core/board/fixtures/projection.ts";
import { switchDevice } from "../core/brain/store-only/fixtures.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

const { bootstrapBrain } = await openInstall().brain();

interface Brain {
  readonly dir: string;
  readonly vault: string;
  readonly config: string;
}

let env: StoreEnv;
afterEach(() => env.cleanup());

/** A brain with its own vault, store and configuration; the environment names it. */
function brain(name: string, switched: boolean): Brain {
  const dir = join(env.parent, name);
  const vault = join(dir, "vault");
  const root = join(dir, "store");
  const config = join(dir, "config.yaml");
  mkdirSync(vault, { recursive: true });
  writeFileSync(
    config,
    `vault: ${vault}\nstore_root: ${root}\ndevice_id: dev-a\nagent_name: agent-${name}\n`,
  );
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = config;
  if (!switched) bootstrapBrain(vault);
  initStore({ root, partitions: ["shared", "private"] });
  writeSource(vault);
  if (switched) switchDevice(root);
  return { dir, vault, config };
}

describe("a board served for one configuration while the environment names another", () => {
  for (const switched of [false, true]) {
    test(`shows and writes its own brain only (${switched ? "served from the store" : "keeping its pages"})`, async () => {
      env = makeStoreEnv("o2b-board-two-", { legacyTree: false, partitions: [] });
      // Each configuration names its own store and device.
      delete process.env[STORE_ROOT_ENV];
      delete process.env["O2B_DEVICE_ID"];
      const own = brain("own", switched);
      const slug = pledge(own.vault, "Send the draft", "2026-12-30");
      const kept = card(own.vault, "Card of the served brain");
      const owner = topic("A house", "personal");
      milestone(owner, "m1", "first step of the served brain");
      const other = brain("other", switched);
      // The same pledge there: a close that reached the wrong brain would find it.
      pledge(other.vault, "Send the draft", "2026-12-30");
      pledge(other.vault, "Pledge of the other brain", "2026-12-29");
      card(other.vault, "Card of the other brain");

      const server = new MCPServer(
        { vault: own.vault, configPath: own.config },
        { reach: TRANSPORT_REACH.local },
      );
      const call = async (args: Record<string, unknown>) =>
        JSON.stringify(
          await server.callTool("brain_board", {
            workspace: env.parent,
            agent: "agent-own",
            ...args,
          }),
        );
      const before = treeEntries(other.dir);

      const shown = await call({ action: "show" });
      expect(shown).toContain("Card of the served brain");
      expect(shown).not.toContain("of the other brain");

      for (const request of [
        { action: "close", id: kept, reason: "done", relay: "please close it now" },
        { action: "close", id: `milestone:${owner}/m1`, reason: "done", evidence: "it is done" },
        { action: "close", id: `pledge:${slug}`, reason: "done", evidence: "it was sent" },
      ]) {
        const ownBefore = treeEntries(own.dir);
        // oxlint-disable-next-line no-await-in-loop -- one write at a time, each compared
        const answer = await call(request);
        expect(answer).not.toContain("of the other brain");
        expect([request.id, changedPaths(ownBefore, treeEntries(own.dir)).length > 0]).toEqual([
          request.id,
          true,
        ]);
      }
      expect(changedPaths(before, treeEntries(other.dir))).toEqual([]);
    });
  }
});
