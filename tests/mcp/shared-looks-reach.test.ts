/**
 * A read of the digest, the status, the freshness scan or the doctor looks
 * at the store and the settings once and works from that look. Such a look
 * belongs to one call: in one process that answers a local and a remote
 * reader in turn, and both at once, each reader gets the answer it gets
 * alone. The remote answer is the one given before the private record
 * existed; the local answers name the record.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { laneEntryInPrivate, writeLanePage } from "../../src/core/store/lane-pages.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { type LaneEnv, makeLaneEnv } from "../core/lanes/fixtures/lane-env.ts";
import { notePage, personPage, preferencePage } from "../helpers/private-entry-pair.ts";
import { maskVolatile } from "../helpers/reach-log-fixture.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";

const { writePreference } = await openRules().groups("preferences");

let lane: LaneEnv | null = null;
afterEach(() => {
  lane?.cleanup();
  lane = null;
});

/** A region that keeps the record holding it on this machine. */
const REGION = "<private>kept here</private>";
const RECENT = `${new Date(Date.now() - 3_600_000).toISOString().slice(0, 19)}Z`;
const LATER = `${new Date(Date.now() + 86_400_000).toISOString().slice(0, 19)}Z`;
const GONE = "source_paths: [Notes/gone.md]\nsource_hashes: [abc]";

type Seed = (env: LaneEnv, name: string, reserved: boolean) => void;

function writePage(env: LaneEnv, rel: string, text: string): void {
  const path = join(env.vault, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** A rule waiting for confirmation: the digest lists it, the status counts it. */
const seedRule: Seed = (env, name, reserved) => {
  const path = `Brain/preferences/pref-${name}.md`;
  if (env.mode === "legacy") {
    const text = preferencePage(`pref-${name}`, { reserved, createdAt: RECENT })
      .replace("_status: confirmed", "_status: unconfirmed")
      .replace(/_confirmed_at: .*\n/, "")
      .replace(/unconfirmed_until: .*/, `unconfirmed_until: ${LATER}`);
    writePage(env, path, text);
    return;
  }
  writePreference(
    env.vault,
    {
      slug: name,
      topic: name,
      principle: `Rule ${name}.${reserved ? ` ${REGION}` : ""}`,
      created_at: RECENT,
      unconfirmed_until: LATER,
      status: "unconfirmed",
      evidenced_by: [],
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: env.env.configPath,
    },
  );
};

/** A page the brain derived from a source that is gone: the freshness scan names it. */
const seedDerived: Seed = (env, name, reserved) => {
  const rel = `Brain/handoffs/${name}.md`;
  if (env.mode === "legacy") {
    const text = reserved ? notePage("Text.", { reserved }) : "---\n---\nText.\n";
    writePage(env, rel, text.replace("---\n", `---\n${GONE}\n`));
    return;
  }
  const path = join(env.vault, rel);
  writeLanePage(
    env.vault,
    path,
    { source_paths: ["Notes/gone.md"], source_hashes: ["abc"] },
    `Text. ${reserved ? REGION : ""}\n`,
  );
  expect(laneEntryInPrivate(env.vault, path)).toBe(reserved);
};

/** A person two pages name alike: the doctor compares them. */
const seedPerson: Seed = (env, name, reserved) => {
  const rel = `Brain/entities/people/${name}.md`;
  if (env.mode === "legacy") {
    writePage(env, rel, personPage(name, "Ada Alike", { reserved }));
    return;
  }
  writeLanePage(
    env.vault,
    join(env.vault, rel),
    {
      kind: "brain-entity",
      entity_id: name,
      category: "people",
      name: "Ada Alike",
      status: "active",
      created_at: "2026-06-02T12:30:00Z",
      updated_at: "2026-06-02T12:30:00Z",
    },
    `# Ada Alike\n${reserved ? `\n${REGION}\n` : ""}`,
  );
};

const seedAll: Seed = (env, name, reserved) => {
  for (const seed of [seedRule, seedDerived, seedPerson]) seed(env, name, reserved);
};

const PLACES = [
  ["digest", "brain_brief", { view: "digest", format: "json" }],
  ["status", "brain_status", {}],
  ["status counts", "second_brain_status", {}],
  ["freshness", "brain_hygiene", { mode: "scan", detectors: ["freshness"] }],
  ["doctor", "brain_doctor", {}],
] as const;

describe.each(["legacy", "store"] as const)("a %s brain, two readers in one process", (mode) => {
  test.each(PLACES)("%s: %s %o", async (_place, tool, args) => {
    const env = makeLaneEnv(mode, "o2b-shared-looks-");
    lane = env;
    const fixture = { base: env.env.parent, vault: env.vault } as Parameters<
      typeof maskVolatile
    >[0];
    const config = { vault: env.vault, configPath: env.env.configPath };
    const remoteServer = new MCPServer(config);
    const localServer = new MCPServer(config, { reach: TRANSPORT_REACH.local });
    const answerOf = async (server: MCPServer): Promise<string> => {
      const result = (await server.callTool(tool, args)) as { structuredContent?: unknown };
      return maskVolatile(fixture, result.structuredContent ?? result);
    };
    seedAll(env, "open", false);
    seedAll(env, "beside", false);
    // The first answer of a brain mints the secret its handle is made with.
    await answerOf(remoteServer);
    const alone = await answerOf(remoteServer);
    const localBefore = await answerOf(localServer);

    seedAll(env, "hidden", true);
    const local = await answerOf(localServer);
    expect(local).not.toBe(localBefore);
    expect(await answerOf(remoteServer)).toBe(alone);
    expect(await answerOf(localServer)).toBe(local);
    const together = await Promise.all(
      [localServer, remoteServer, localServer, remoteServer].map(answerOf),
    );
    expect(together).toEqual([local, alone, local, alone]);
    expect(alone).not.toContain("hidden");
  });
});
