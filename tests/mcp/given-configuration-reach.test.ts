/**
 * A remote caller of a server given one configuration while the environment
 * names another brain. The two rules meet: the answer is taken from the
 * given brain alone, and over the records of it the caller may read.
 */

import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { type TransportReach, TRANSPORT_REACH } from "../../src/core/graph/transport-reach.ts";
import { STORE_IDENTITY_FILE, STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import {
  notePage,
  type Pages,
  personPage,
  PRIVATE_LINE,
  type PrivateEntryPair,
  privateEntryPair,
  remoteAnswers,
  signalPage,
  toolAnswer,
} from "../helpers/private-entry-pair.ts";
import {
  buildReachLogFixture,
  maskVolatile,
  type ReachLogFixture,
} from "../helpers/reach-log-fixture.ts";

const SAVED_CONFIG = process.env["OPEN_SECOND_BRAIN_CONFIG"];
const SAVED_STORE_ROOT = process.env[STORE_ROOT_ENV];
let pair: PrivateEntryPair | null = null;
let other: ReachLogFixture | null = null;

afterEach(() => {
  pair?.remove();
  pair = null;
  if (other !== null) rmSync(other.base, { recursive: true, force: true });
  other = null;
  if (SAVED_CONFIG === undefined) delete process.env["OPEN_SECOND_BRAIN_CONFIG"];
  else process.env["OPEN_SECOND_BRAIN_CONFIG"] = SAVED_CONFIG;
  if (SAVED_STORE_ROOT === undefined) delete process.env[STORE_ROOT_ENV];
  else process.env[STORE_ROOT_ENV] = SAVED_STORE_ROOT;
});

const MISSING = `osb-payload://${createHash("sha256").update("gone").digest("hex")}`;
const INBOX = "Brain/inbox";
const PEOPLE = "Brain/entities/people";

const SHARED: Pages = {
  "Notes/open.md": notePage(MISSING),
  [`${INBOX}/sig-2026-05-01-open.md`]: signalPage("sig-2026-05-01-open"),
  [`${PEOPLE}/open.md`]: personPage("open", "Ada Open"),
};
const RESERVED: Pages = {
  "Notes/closed.md": notePage(MISSING, { reserved: true }).replace(
    PRIVATE_LINE,
    `${PRIVATE_LINE}\nschema_type: habit`,
  ),
  [`${INBOX}/sig-2026-05-01-closed.md`]: signalPage("sig-2026-05-01-closed", { reserved: true }),
  [`${PEOPLE}/closed.md`]: personPage("closed", "Ada Open", { reserved: true }),
};

/** A brain whose configuration names a damaged store, so a look at it shows in any answer. */
function brainWithDamagedStore(): ReachLogFixture {
  const brain = buildReachLogFixture(mkdtempSync(join(tmpdir(), "o2b-other-brain-")), true);
  const root = join(brain.base, "store");
  mkdirSync(join(root, "shared"), { recursive: true });
  writeFileSync(join(root, "shared", STORE_IDENTITY_FILE), "{ cut");
  appendFileSync(brain.configPath, `store_root: ${root}\n`);
  return brain;
}

/** The answer for the given brain while the environment names the other one. */
async function answerUnderOther(
  given: ReachLogFixture,
  tool: string,
  args: Record<string, unknown>,
  reach?: TransportReach,
): Promise<string> {
  process.env["OPEN_SECOND_BRAIN_CONFIG"] = other!.configPath;
  const config = { vault: given.vault, configPath: given.configPath };
  const server = reach === undefined ? new MCPServer(config) : new MCPServer(config, { reach });
  const result = (await server.callTool(tool, args)) as { structuredContent?: unknown };
  return maskVolatile(given, result.structuredContent ?? result);
}

test.each([
  ["brain_doctor", {}],
  ["brain_doctor", { repair: true }],
  ["brain_status", {}],
  ["second_brain_status", {}],
  ["brain_hygiene", {}],
  ["schema_inspect", { view: "stats" }],
] as const)("%s %o reads the given brain, private records left out", async (tool, args) => {
  // The store of each brain is the one its configuration names.
  delete process.env[STORE_ROOT_ENV];
  pair = privateEntryPair(SHARED, RESERVED);
  for (const { base, configPath } of [pair.withEntry, pair.withoutEntry]) {
    appendFileSync(configPath, `store_root: ${join(base, "store")}\n`);
  }
  other = brainWithDamagedStore();
  // The first answer of a brain mints its installation secret, which the
  // status shows as a key, so both have answered before any comparison.
  await remoteAnswers(pair, "second_brain_status");
  const remote = await answerUnderOther(pair.withEntry, tool, args);
  expect(remote).toBe(await answerUnderOther(pair.withoutEntry, tool, args));
  expect(remote).toBe(await toolAnswer(pair.withEntry, tool, args));
  expect(remote).not.toContain("closed");
  const local = await answerUnderOther(pair.withEntry, tool, args, TRANSPORT_REACH.local);
  expect(local).toBe(await toolAnswer(pair.withEntry, tool, args, true));
  expect(local).not.toBe(remote);
});
