/**
 * Test helper: a brain with one of everything a reading call reads, and the
 * bytes a call for a token that may only read must leave as they are.
 *
 * Shared by the tests of the declared reads and of the tools registered as
 * reading (`tests/mcp/token-access-*.test.ts`): the vault, the brain store
 * and the configuration, the caches left out, compared before and after.
 */
import { afterEach } from "bun:test";
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { INSTALLATION_SECRET_CONFIG_KEY } from "../../src/core/config.ts";
import { importSessionRecall } from "../../src/core/brain/session-recall.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { DEVICE_ID_ENV, stateRootDir, type TransportReach } from "../../src/core/paths/index.ts";
import { processDirsEnv, restrictToOwner } from "../../src/core/runtime/index.ts";
import { openSearch } from "../../src/core/search/index.ts";
import type { JsonRpcResponse, RequestIdentity } from "../../src/core/serving/index.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { repository } from "./pinned-note.ts";
import { brainPinnedPath } from "../../src/core/brain/paths.ts";
import { writePinnedContext } from "../../src/core/delivery/pinned-project.ts";
import { mcpHarness, type McpHarness } from "./in-process-mcp.ts";
import { searchOperations } from "./search-ports.ts";
import { markerOperation } from "./store-migration-site.ts";
import { tempDirs } from "./temp-dir.ts";
import { makeTestStore, type TestStore } from "./test-store.ts";
import { treeEntries } from "./vault-digest.ts";

export const READER: RequestIdentity = { agent: "ada", via: "token", readOnly: true };
export const WRITER: RequestIdentity = { agent: "ada", via: "token" };

export const RULE = "prefer-lattice-widgets";

/**
 * What the comparison leaves out: caches any reader may fill. Each is made
 * from the pages and the records, or holds an answer already given, and is
 * rebuilt when it is gone.
 */
const CACHES: ReadonlyArray<{ readonly path: RegExp; readonly why: string }> = [
  {
    path: /^state\/stores\/[^/]+\/index(\/|$)/u,
    why: "the search index, built from the pages and the records",
  },
  {
    path: /^state\/stores\/[^/]+\/pulse(\/|$)/u,
    why: "the snapshot of the pulse board, folded from its records",
  },
  {
    path: /^state\/stores\/[^/]+\/seen-shards-[0-9a-f]+\.json$/u,
    why: "which record files this machine has already read",
  },
  {
    path: /^state\/stores\/[^/]+\/digests(\/|$)/u,
    why: "the digests of a machine that keeps its brain in the store, rendered from the records",
  },
  {
    path: /\/Brain\/\.artifacts(\/|$)/u,
    why: "the full text of an answer that was cut to its preview, fetched by brain_artifact_get",
  },
];

export type Args = Record<string, unknown>;

/** Ids the seed got from the tools, for the calls that need one. */
export interface Seeded {
  readonly topic: string;
  readonly session: string;
  readonly open: string;
  /** The receipt of a context pack. */
  readonly receipt: string;
  /** A chunk of the search index. */
  readonly chunk: number;
  /** A summary of the recorded session. */
  readonly recalled: string;
}

export interface SeededBrain {
  readonly h: McpHarness;
  readonly seeded: Seeded;
  /** Every entry of the vault, the configuration and the store, the caches left out. */
  readonly bytes: () => ReadonlyMap<string, string>;
}

/** The recorded session and the skill every seeded brain holds. */
export const SESSION = "sess-recall";
export const SKILL = "lattice-care";

/** Every switch under which a call records something about itself or its answer. */
const RECORDING = [
  "agent_name: ada",
  "mcp_route_metrics_enabled: true",
  "recall_gate_telemetry: true",
  "token_impact_ledger_enabled: true",
  "context_pack_outcome_enabled: true",
  "generation_reports_enabled: true",
  "skill_auto_attach: true",
  "skills_attach_usage_ordering: true",
].join("\n");

const isCache = (path: string): boolean => CACHES.some((cache) => cache.path.test(path));

/** A brain with one of everything the reads read, written through the tools themselves. */
async function seedBrain(
  store: TestStore,
  mkTemp: (prefix: string) => string,
  files: boolean,
): Promise<SeededBrain> {
  const h = mcpHarness(mkTemp, { brain: files, config: RECORDING });
  const { bootstrapBrain } = await openInstall().brain();
  if (files) {
    bootstrapBrain(h.vault, { configPath: h.configPath, ...markerOperation(h.configPath) });
  }
  const skills = join(h.root, "skills");
  mkdirSync(join(skills, SKILL), { recursive: true });
  writeFileSync(
    join(skills, SKILL, "SKILL.md"),
    `---\nname: ${SKILL}\ndescription: Repair lattice widgets and count them.\n---\n\nCount first.\n`,
  );
  appendFileSync(h.configPath, `skills_dir: ${JSON.stringify(skills)}\n`);
  const write = async (tool: string, args: Args): Promise<Args> => {
    const outcome = await h.call(tool, args);
    if (outcome.isError) throw new Error(`the seed's ${tool} was refused: ${outcome.text}`);
    return (outcome.structured ?? {}) as Args;
  };
  await write("brain_create_note", {
    path: "notes/lattice.md",
    frontmatter: { title: "Lattice widgets" },
    content: "Lattice widgets hold. Ada will deliver the widgets by Friday. See [[missing-page]].",
  });
  await write("brain_feedback", {
    topic: RULE,
    signal: "positive",
    principle: "Prefer lattice widgets over plain ones",
    about: "environment",
    force_confirmed: true,
  });
  for (const title of ["Use lattice widgets", "Use plain widgets"]) {
    await write("brain_decision", { action: "record", title, chosen: "yes", rating: 4 });
  }
  const parked = await write("brain_decision", {
    action: "open",
    title: "Which widget",
    question: "Which widget is next?",
    options: ["lattice", "plain"],
  });
  await write("brain_obligation", { operation: "add", title: "count widgets", cadence: "weekly" });
  await write("brain_pledge", {
    operation: "add",
    title: "deliver widgets",
    due: "2026-12-30",
    source: "notes/lattice.md",
    evidence: ["Ada will deliver the widgets by Friday."],
  });
  await write("brain_intention", { operation: "set", scope: "widgets", text: "ship them" });
  await write("brain_dead_ends", {
    operation: "record",
    approach: "gluing widgets",
    reason: "they fell apart",
  });
  // A note of a project on the store, the shared one of an earlier version in the files.
  if (files) writeFileSync(brainPinnedPath(h.vault), "widgets first\n");
  else {
    writePinnedContext(
      { vault: h.vault, workspaceDir: repository(join(h.root, "alpha")), configPath: h.configPath },
      "widgets first",
    );
  }
  await write("brain_session_summary", {
    operation: "write",
    session_id: "sess-1",
    decisions: ["lattice widgets"],
  });
  await write("brain_truth", {
    operation: "ingest",
    entity: "widget",
    aspect: "weight",
    value: "9 kg",
    source: "[[notes/lattice.md]]",
  });
  await write("brain_generation_reports", {
    action: "record",
    enable: true,
    agent: "ada",
    handoff_kind: "context_pack",
    ref: "r-1",
    prompt: "p",
  });
  await write("brain_token_impact", {
    operation: "record",
    baseline_tokens: 10,
    packed_tokens: 5,
  });
  await write("brain_context_pack_outcome", {
    operation: "post",
    sample_id: "s-1",
    first_pass_success: true,
  });
  await write("brain_recurrence", {
    operation: "learn",
    content_hash: "b".repeat(64),
    scope: "widgets",
    source_id: "s-1",
  });
  await write("brain_procedural_graph", { operation: "rebuild" });
  await write("brain_intake_entities", {
    entities: [{ category: "concept", name: "Widget" }],
    source: "notes/lattice.md",
  });
  const recall = importSessionRecall(h.vault, {
    sessionId: SESSION,
    turns: [
      {
        turnId: "t1",
        role: "user",
        timestamp: "2026-12-20T17:00:01.000Z",
        text: "Which lattice widgets are left?",
      },
      {
        turnId: "t2",
        role: "assistant",
        timestamp: "2026-12-20T17:00:02.000Z",
        text: "Two lattice widgets are left.",
      },
    ],
    summaryGroupSize: 2,
    createdAt: "2026-12-20T17:00:00.000Z",
    configPath: h.configPath,
  });
  const pack = await write("brain_context_pack", { max_tokens: 500, receipt: true });
  const topic = await write("brain_topic", {
    action: "create",
    title: "Widgets",
    private: false,
  });
  const session = await write("brain_write_session", {
    op: "open",
    target: "Brain/notes/widgets.md",
  });
  const { indexVault, resolveSearchConfig } = await openSearch().groups("config", "index");
  await indexVault(
    resolveSearchConfig({
      searchOperations,
      protectToOwner: restrictToOwner,
      platformDirsEnv: processDirsEnv(),
      vault: h.vault,
      configPath: h.configPath,
    }),
    { force: true },
  );
  const found = await write("brain_search", { query: "lattice widgets", disclosure: "cards" });
  const cards = found["cards"] as ReadonlyArray<Args>;
  const seeded = {
    topic: String(topic["topic"]),
    session: String(session["session_id"]),
    open: String(parked["id"]),
    receipt: String(pack["receipt_id"]),
    chunk: Number(cards.find((card) => card["path"] === "notes/lattice.md")?.["chunk_id"]),
    recalled: recall.summaryNodes[0]!.id,
  };
  return {
    h,
    seeded,
    bytes: () =>
      new Map(
        [
          ["root", h.root],
          ["store", store.root],
          ["state", stateRootDir(processDirsEnv())],
        ]
          .flatMap(([label, dir]) =>
            [...treeEntries(dir!)].map(([path, entry]) => [`${label}/${path}`, entry] as const),
          )
          .filter(([path]) => !isCache(path)),
      ),
  };
}

/** The maker of seeded brains of one test file, which removes them after each test. */
export function seededBrains(): (files: boolean) => Promise<SeededBrain> {
  const mkTemp = tempDirs();
  const stores: TestStore[] = [];
  afterEach(() => {
    for (const store of stores.splice(0)) store.cleanup();
  });
  return (files) => {
    const store = makeTestStore();
    stores.push(store);
    return seedBrain(store, mkTemp, files);
  };
}

/**
 * Runs `run` with the configuration of `h` as it is before the first call
 * that keeps something in it: it names no installation secret and no
 * device, and the environment names no device either.
 */
export async function withUntouchedConfig<T>(h: McpHarness, run: () => Promise<T>): Promise<T> {
  const kept = readFileSync(h.configPath, "utf8")
    .split("\n")
    .filter(
      (line) =>
        !line.startsWith(`${INSTALLATION_SECRET_CONFIG_KEY}:`) && !line.startsWith("device_id:"),
    );
  writeFileSync(h.configPath, kept.join("\n"));
  // A machine that never wrote to the store is bound to no id either. Left
  // bound to the id of the seed, it would refuse every record of a new one,
  // and a call that keeps a record would look like one that keeps none.
  rmSync(join(stateRootDir(processDirsEnv()), "stores", "identity.json"), { force: true });
  const device = process.env[DEVICE_ID_ENV];
  delete process.env[DEVICE_ID_ENV];
  try {
    return await run();
  } finally {
    if (device !== undefined) process.env[DEVICE_ID_ENV] = device;
  }
}

/** The entries that differ between two looks. */
export function changed(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): string[] {
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter((path) => before.get(path) !== after.get(path))
    .toSorted();
}

/** A server over the brain of `h` as a transport of `reach` builds one. */
export const serverOf = (h: McpHarness, reach: TransportReach): MCPServer =>
  new MCPServer({ vault: h.vault, configPath: h.configPath }, { reach });

export async function send(
  server: MCPServer,
  method: string,
  params: Args,
  identity: RequestIdentity | undefined,
): Promise<JsonRpcResponse> {
  const answer = await server.handleRequest({ jsonrpc: "2.0", id: 1, method, params }, identity);
  return answer!;
}
