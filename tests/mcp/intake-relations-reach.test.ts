/**
 * An edge an agent chooses names no private entity on an open page, whoever the
 * agent is. Through the tool.
 */

import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { TRANSPORT_REACH, type TransportReach } from "../../src/core/paths/index.ts";
import { readLaneText, writeLaneText } from "../../src/core/store/lane-pages.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { mcpHarness } from "../helpers/in-process-mcp.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const temp = tempDirs();
const { local, remote } = TRANSPORT_REACH;
const MARKS = ["visibility: private", '"visibility": private'];

/** Take in `from` with an edge to `to`; the whole answer as it goes over the wire. */
async function intake(
  at: { readonly vault: string; readonly configPath: string },
  reach: TransportReach,
  from: string,
  to: string | null,
): Promise<string> {
  const server = new MCPServer({ vault: at.vault, configPath: at.configPath }, { reach });
  const params = {
    name: "brain_intake_entities",
    arguments: {
      entities: [from, ...(to === null ? [] : [to])].map((name) => ({ category: "people", name })),
      relations: to === null ? [] : [{ from, relation: "related", to }],
      source: "notes/open.md",
    },
  };
  return JSON.stringify(
    await server.handleRequest({ jsonrpc: "2.0", id: 1, method: "tools/call", params }),
  );
}

const pageOf = (vault: string, slug: string): string =>
  join(vault, "Brain", "entities", "people", `ent-people-${slug}.md`);

async function people(mark: string): Promise<{ vault: string; configPath: string }> {
  const at = mcpHarness(temp);
  mkdirSync(join(at.vault, "notes"));
  writeFileSync(join(at.vault, "notes", "open.md"), "open text\n");
  await intake(at, local, "Open One", null);
  for (const slug of ["held-one", "held-two"]) {
    // oxlint-disable-next-line no-await-in-loop -- the registry is written one by one
    await intake(at, local, slug.replace("-", " "), null);
    const page = pageOf(at.vault, slug);
    const text = readLaneText(at.vault, page)!;
    writeLaneText(
      at.vault,
      page,
      text.replace("---\n", () => `---\n${mark}\n`),
    );
  }
  return at;
}

test.each(MARKS.flatMap((mark) => [local, remote].map((reach) => [mark, reach] as const)))(
  "only a private page names a private entity (%s, asked at %s reach)",
  async (mark, reach) => {
    const at = await people(mark);
    expect(await intake(at, reach, "Open One", "held one")).toContain('\\"relations_applied\\": 0');
    expect(readLaneText(at.vault, pageOf(at.vault, "open-one"))).not.toContain("held-one");

    expect(await intake(at, local, "held two", "held one")).toContain('\\"relations_applied\\": 1');
    expect(readLaneText(at.vault, pageOf(at.vault, "held-two"))).toContain("held-one");
  },
);
