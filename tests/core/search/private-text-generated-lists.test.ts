/**
 * Pages the product writes over the whole vault name notes, whichever of them
 * are private, and carry no visibility that could say so. They are for this
 * machine: none is sent to an embedding provider, and no remote reader gets one.
 */

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setDefaultTimeout,
  test,
  type Mock,
} from "bun:test";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { DEFAULT_BRAIN_CONFIG_YAML } from "../../../src/core/brain/config-template.ts";
import { openLinkGraph } from "../../../src/core/brain/link-graph/index.ts";
import { openSearch } from "../../../src/core/search/index.ts";
import {
  isPathReadableAtReach,
  pageTextForRemote,
  sendableVisibility,
} from "../../../src/core/sources/provenance/reach-read.ts";
import { listVaultPages } from "../../../src/core/vault.ts";
import { MCPServer } from "../../../src/mcp/server.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { recordEmbeddingRequests } from "../../helpers/embedding-recorder.ts";
import { FAKE_PROVIDER_KEY } from "../../helpers/fake-credentials.ts";
import { toolOutcome } from "../../helpers/in-process-mcp.ts";
import { runCli } from "../../helpers/run-cli.ts";
import { makeConfig, writeMd } from "../../helpers/search-fixtures.ts";
import { sqliteVecLoadable } from "../../helpers/sqlite-vec.ts";
import { makeTestVault, type TestVault } from "../../helpers/test-vault.ts";
import { switchDevice } from "../brain/store-only/fixtures.ts";
import { makeStoreEnv } from "../store/fixtures/store-env.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const { indexVault } = await openSearch().groups("index");
const { writeBridgeProposals } = await openLinkGraph().bridges();

const PRIVATE_NAME = "secretseed";

let made: TestVault;
let sent: string[];
let fetchDouble: Mock<typeof fetch>;

beforeEach(() => {
  made = makeTestVault("o2b-generated-lists-");
  ({ sent, fetchDouble } = recordEmbeddingRequests());
  // Linked by the private note alone, so no open note names it.
  writeMd(
    made.vault,
    `notes/${PRIVATE_NAME}.md`,
    "---\nvisibility: private\n---\n[[alpha]] [[bravo]] [[charlie]]\n",
  );
  writeMd(made.vault, "notes/alpha.md", "openmark [[bravo]]\n");
  writeMd(made.vault, "notes/bravo.md", "openmark [[charlie]]\n");
  writeMd(made.vault, "notes/charlie.md", "openmark [[alpha]]\n");
});

afterEach(() => {
  fetchDouble.mockRestore();
  made.cleanup();
});

async function cli(...args: string[]): Promise<void> {
  const env = { OPEN_SECOND_BRAIN_CONFIG: made.configPath };
  const run = await runCli(args, { cwd: made.vault, env });
  expect([args, run.returncode, run.stderr]).toEqual([args, 0, expect.any(String)]);
}

/** Every generated page, by the command or writer that makes it. */
async function writeGeneratedPages(): Promise<string[]> {
  writeMd(made.vault, "Brain/_brain.yaml", DEFAULT_BRAIN_CONFIG_YAML);
  await cli("search", "index");
  await cli("brain", "clusters", "run");
  await cli("brain", "foresight", "--write");
  await cli("brain", "dream", "stage");
  writeBridgeProposals(
    made.vault,
    {
      vecAvailable: true,
      scannedCandidates: 1,
      proposals: [
        {
          source: `notes/${PRIVATE_NAME}.md`,
          target: "notes/alpha.md",
          similarity: 0.9,
          sourceInbound: 0,
          targetInbound: 2,
        },
      ],
    },
    { now: new Date("2026-06-03T12:00:00Z") },
  );
  await cli("index");
  return readdirSync(join(made.vault, "Brain"), { recursive: true, encoding: "utf8" })
    .map((rel) => `Brain/${rel.replaceAll("\\", "/")}`)
    .filter((rel) =>
      /^Brain\/(_INDEX\.md|(clusters|foresight|dream|proposals)\/.*\.md)$/u.test(rel),
    )
    .toSorted();
}

test.skipIf(!sqliteVecLoadable())("no generated list is sent or readable elsewhere", async () => {
  const pages = await writeGeneratedPages();
  expect(pages).toHaveLength(5);
  const naming = pages.filter((rel) =>
    readFileSync(join(made.vault, rel), "utf8").includes(PRIVATE_NAME),
  );
  expect(naming.map((rel) => rel.split("/")[1])).toEqual(["_INDEX.md", "clusters", "proposals"]);

  const semantic = {
    enabled: true,
    provider: "openai-compat" as const,
    baseUrl: "https://embeddings.invalid/v1",
    model: "fake-model",
    apiKey: FAKE_PROVIDER_KEY,
    dimension: 4,
  };
  const dbPath = join(made.vault, "..", "index.sqlite");
  await indexVault(makeConfig({ vault: made.vault, dbPath, semantic }), { embeddings: true });
  expect(sent.join("\n")).toContain("openmark");
  expect(sent.join("\n")).not.toContain(PRIVATE_NAME);
  for (const heading of ["# Vault Index", "# Cluster", "# Dream stage", "# Foresight"]) {
    expect(sent.join("\n")).not.toContain(heading);
  }

  const readable = (reach: "local" | "remote"): string[] =>
    pages.filter((rel) => isPathReadableAtReach(made.vault, rel, reach, new Map()));
  expect(readable("remote")).toEqual([]);
  expect(readable("local")).toEqual(pages);
  const listed = JSON.stringify(listVaultPages(made.vault, { reach: "remote" }));
  expect(listed).toContain("alpha");
  expect(listed).not.toContain(PRIVATE_NAME);
  expect(JSON.stringify(listVaultPages(made.vault, { reach: "local" }))).toContain("clusters");
});

test("another spelling of a generated page is the same page", () => {
  for (const rel of ["brain/_index.md", "Brain\\_INDEX.md", "./Brain/CLUSTERS/cluster-x.md"]) {
    writeMd(made.vault, rel.replaceAll("\\", "/"), "listmark\n");
    expect(isPathReadableAtReach(made.vault, rel, "remote", new Map())).toBe(false);
  }
  writeMd(made.vault, "notes/clusters/mine.md", "openmark\n");
  expect(isPathReadableAtReach(made.vault, "notes/clusters/mine.md", "remote", new Map())).toBe(
    true,
  );
});

test("no model on another machine is told of a page the product compiles", () => {
  for (const rel of ["Brain/_INDEX.md", "Brain/active.md", "Brain/log/2026-01-01.md"]) {
    writeMd(made.vault, rel, "listmark\n");
    const told = (leavesMachine: boolean) =>
      sendableVisibility(made.vault, rel, new Map(), leavesMachine);
    expect([rel, told(true), told(false)]).toEqual([rel, null, []]);
    const refused = pageTextForRemote(made.vault, rel, [], new Map());
    expect(refused).toEqual({ refusal: "internal" });
  }
});

describe("the list tools answer a remote caller note by note", () => {
  async function clusters(reach: "local" | "remote"): Promise<unknown> {
    const at = { vault: made.vault, configPath: made.configPath };
    const answer = await new MCPServer(at, { reach }).handleRequest({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "brain_clusters", arguments: { operation: "list" } },
    });
    if (answer === null) throw new Error("no answer");
    return (toolOutcome(answer).structured as { clusters: unknown[] }).clusters.length;
  }

  test("a cluster with a private member is not told, one of open notes is", async () => {
    await cli("search", "index");
    await cli("brain", "clusters", "run");
    expect([await clusters("local"), await clusters("remote")]).toEqual([1, 0]);
    writeMd(made.vault, `notes/${PRIVATE_NAME}.md`, "[[alpha]] [[bravo]] [[charlie]]\n");
    expect(await clusters("remote")).toBe(1);
  });
});

test("the page index of a machine that keeps its brain in the store names no record", async () => {
  const env = makeStoreEnv("o2b-generated-store-", { legacyTree: false });
  try {
    switchDevice(env.storeRoot);
    const at = {
      cwd: env.parent,
      env: { OPEN_SECOND_BRAIN_CONFIG: env.configPath },
    };
    const args = ["--topic", "naming", "--signal", "positive", "--principle", "Rulemark first."];
    expect((await runCli(["brain", "feedback", ...args], at)).returncode).toBe(0);
    writeMd(env.vault, "notes/locked.md", "---\nvisibility: private\n---\nbody\n");
    // Without the folder the command writes no page at all.
    mkdirSync(join(env.vault, "Brain"), { recursive: true });
    expect((await runCli(["index"], at)).returncode).toBe(0);
    const page = readFileSync(join(env.vault, "Brain", "_INDEX.md"), "utf8");
    expect(page).toContain("notes/locked.md");
    expect(page).toContain("index of 1 pages");
    expect(page).not.toContain("Rulemark");
    for (const reach of ["remote", "local"] as const) {
      const shown = isPathReadableAtReach(env.vault, "Brain/_INDEX.md", reach, new Map());
      expect(shown).toBe(reach === "local");
    }
  } finally {
    env.cleanup();
  }
});
