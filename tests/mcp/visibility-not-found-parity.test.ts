import { defaultConfigPath, readDeviceId } from "../../src/core/config.ts";
/**
 * Root C: a withheld read answers exactly as an absent one
 * (private-is-not-a-suggestion, unit 5).
 *
 * The third root is the pair of primitives that take a caller-supplied
 * KEY rather than a query: a chunk id (`expandHit`) and a Brain artifact
 * id (the templated `o2b://` resources). Both hand back a page's path,
 * title and body, and neither ever consulted `visibility:`.
 *
 * What this file pins is not only that the page is withheld but that the
 * REFUSAL is indistinguishable from the answer an absent key produces.
 * A distinguishable refusal is an existence oracle over exactly the
 * population the boundary exists to hide, and both key spaces are
 * enumerable: a chunk id is a sequential integer, and a preference id is
 * `pref-<topic-slug>`.
 *
 * The reachability half is not optional. A probe that never saw the
 * marker at local reach would be a clean sweep over an empty fixture.
 */

import { testRulePolicy } from "../helpers/rule-policy.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { appendLogEvent } from "../../src/core/brain/log.ts";
import { brainDirs } from "../../src/core/brain/paths.ts";
import { writePreference } from "../../src/core/rules/preference.ts";
import { writeSignal } from "../../src/core/rules/signal.ts";
import { BRAIN_LOG_EVENT_KIND } from "../../src/core/paths/index.ts";
import { BRAIN_PREFERENCE_STATUS } from "../../src/core/brain/types.ts";
import { TRANSPORT_REACH, type TransportReach } from "../../src/core/paths/index.ts";
import { REMOTE_DENY_VISIBILITY_TOKEN } from "../../src/core/paths/index.ts";
import { expandHit } from "../../src/core/search/cards.ts";
import { indexVault } from "../../src/core/search/indexer.ts";
import { search } from "../../src/core/search/search.ts";
import { makeConfig } from "../helpers/search-fixtures.ts";
import { readResource } from "../../src/mcp/resources.ts";
import type { ResourceContext } from "../../src/mcp/resources-shared.ts";
import { BRAIN_TOOLS } from "../../src/mcp/brain-tools.ts";
import { listRecallTelemetry } from "../../src/core/search/recall-telemetry.ts";
import type { ServerContext, ToolDefinition } from "../../src/mcp/tool-contract.ts";
import { pinHome, tempDirs } from "../helpers/temp-dir.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { hostReindexStartInput } from "../helpers/reindex-start-input.ts";

const mkTemp = tempDirs();

/** HOME is pinned per file by convention; nothing pins it globally. */
pinHome("o2b-vis-parity-home-");

/** Appears only inside artifacts carrying the reserved token. */
const MARKER = "zzreservedmarkerzz";
const LOG_DATE = "2026-05-04";
const SHARED_TOPIC = "shared";
/** The topic whose only rule is the reserved preference. */
const RESERVED_TOPIC = `${MARKER}-topic`;
const QUERY = "lattice widgets";

let vault: string;
let dbPath: string;

beforeEach(async () => {
  vault = mkTemp("o2b-vis-parity-vault-");
  dbPath = join(mkTemp("o2b-vis-parity-db-"), "brain.sqlite");
  for (const sub of ["preferences", "retired", "inbox", "log"]) {
    mkdirSync(join(vault, "Brain", sub), { recursive: true });
  }
  makePref(SHARED_TOPIC);
  makePref(`${MARKER}-r`, RESERVED_TOPIC);
  reserve(`pref-${MARKER}-r`);
  // The reserved preference links the shared one, so a backlinks read the
  // caller IS entitled to fans out to a reserved source artifact.
  const path = join(brainDirs(vault).preferences, `pref-${MARKER}-r.md`);
  writeFileSync(path, `${readFileSync(path, "utf8")}\nSee [[pref-${SHARED_TOPIC}]].\n`);
  appendLogEvent(
    vault,
    {
      timestamp: `${LOG_DATE}T00:00:00Z`,
      eventType: BRAIN_LOG_EVENT_KIND.applyEvidence,
      body: {
        path: `Brain/preferences/pref-${MARKER}-r.md`,
        preference: `[[pref-${MARKER}-r]]`,
        result: "applied",
      },
    },
    { deviceId: "" },
  );
  // Two signals on the shared topic, one of them reserved: the topic
  // read is entitled, so the reserved ROW has to disappear from it - and
  // from the count the telemetry writes about it.
  for (const [slug, reserved] of [
    [`${SHARED_TOPIC}-open`, false],
    [`${MARKER}-sig`, true],
  ] as ReadonlyArray<readonly [string, boolean]>) {
    const res = writeSignal(
      vault,
      {
        topic: SHARED_TOPIC,
        signal: "positive",
        agent: "tester",
        principle: `principle for ${slug}`,
        created_at: "2026-05-01T00:00:00Z",
        date: "2026-05-01",
        slug,
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
    );
    if (reserved) reserveFile(res.path);
  }
  // A vault page for the chunk-id half, and an ordinary one beside it so
  // the query has something to match either way.
  writeFileSync(join(vault, "open.md"), `# Open\n\nshared ${QUERY} here`);
  writeFileSync(
    join(vault, `${MARKER}.md`),
    `---\nvisibility: [${REMOTE_DENY_VISIBILITY_TOKEN}]\n---\n# ${MARKER}\n\nclassified ${QUERY} here`,
  );
  await indexVault(makeConfig({ vault, dbPath }));
});

function makePref(slug: string, topic?: string): void {
  writePreference(
    vault,
    {
      slug,
      topic: topic ?? slug,
      principle: `principle for ${slug}`,
      created_at: "2026-05-01T00:00:00Z",
      unconfirmed_until: "2026-05-08T00:00:00Z",
      status: BRAIN_PREFERENCE_STATUS.confirmed,
      evidenced_by: [`[[sig-2026-05-01-${slug}]]`],
      confirmed_at: "2026-05-02T00:00:00Z",
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    },
  );
}

/** Add the reserved token to an existing preference's frontmatter. */
function reserve(id: string): void {
  reserveFile(join(brainDirs(vault).preferences, `${id}.md`));
}

/** Add the reserved token to the frontmatter of the page at `path`. */
function reserveFile(path: string): void {
  const text = readFileSync(path, "utf8");
  const end = text.indexOf("\n---", 3);
  if (end === -1) throw new Error(`no frontmatter block in ${path}`);
  writeFileSync(
    path,
    `${text.slice(0, end)}\nvisibility: [${REMOTE_DENY_VISIBILITY_TOKEN}]${text.slice(end)}`,
  );
}

/** Read one resource at `reach`, folding a refusal into the answer. */
async function read(uri: string, reach: TransportReach): Promise<string> {
  const ctx: ResourceContext = { policy: testRulePolicy, vault, reach };
  try {
    return (await readResource(ctx, uri)).text;
  } catch (err) {
    return `threw: ${err instanceof Error ? err.message : String(err)}`;
  }
}

/**
 * Every templated resource that fans out to a reserved artifact from a
 * key the caller IS entitled to name - the shape a caller cannot be
 * refused for asking, so the page has to disappear from the answer
 * instead.
 */
const FAN_OUT_URIS: ReadonlyArray<{ readonly uri: string; readonly why: string }> = [
  { uri: `o2b://backlinks/pref-${SHARED_TOPIC}`, why: "a backlink names its source artifact" },
  { uri: `o2b://log/${LOG_DATE}`, why: "a log event names the preference it was about" },
];

describe("templated o2b:// resources", () => {
  for (const { uri, why } of FAN_OUT_URIS) {
    test(`${uri}: reaches the reserved artifact locally and withholds it remotely`, async () => {
      expect(await read(uri, TRANSPORT_REACH.local), `${uri} local (${why})`).toContain(MARKER);
      expect(await read(uri, TRANSPORT_REACH.remote), `${uri} remote (${why})`).not.toContain(
        MARKER,
      );
    });
  }

  test("o2b://topic renders the reserved rule locally and not remotely", async () => {
    // A topic whose only rule is reserved reads, at remote reach, as a
    // topic with no rule - the shape the renderer already has for a topic
    // that never reached promotion - rather than as a topic that refused.
    const uri = `o2b://topic/${RESERVED_TOPIC}`;
    expect(await read(uri, TRANSPORT_REACH.local)).toContain(`principle for ${MARKER}-r`);
    expect(await read(uri, TRANSPORT_REACH.remote)).not.toContain(`principle for ${MARKER}-r`);
  });

  test("o2b://preference returns the page locally and none of it remotely", async () => {
    const local = await read(`o2b://preference/pref-${MARKER}-r`, TRANSPORT_REACH.local);
    expect(local).toContain(`principle for ${MARKER}-r`);
    const remote = await read(`o2b://preference/pref-${MARKER}-r`, TRANSPORT_REACH.remote);
    expect(remote).not.toContain(`principle for ${MARKER}-r`);
  });

  test("o2b://preference answers no page by the id of another", async () => {
    const { preferences } = brainDirs(vault);
    const page = readFileSync(join(preferences, `pref-${MARKER}-r.md`), "utf8");
    // An open page declares the id of a private one, and that id ends like a
    // file name, so it also names an open note of the vault.
    const hidden = "pref-hidden.md";
    writeFileSync(join(preferences, `${hidden}.md`), page.replaceAll(`pref-${MARKER}-r`, hidden));
    writeFileSync(join(vault, hidden), "Open\n");
    writeFileSync(
      join(preferences, "pref-door.md"),
      page
        .replaceAll(`pref-${MARKER}-r`, hidden)
        .replaceAll(MARKER, "open")
        .replaceAll(REMOTE_DENY_VISIBILITY_TOKEN, "public"),
    );
    for (const reach of [TRANSPORT_REACH.local, TRANSPORT_REACH.remote]) {
      const door = await read("o2b://preference/pref-door", reach);
      const absent = await read("o2b://preference/pref-never-existed", reach);
      expect(door).toStartWith("threw:");
      expect(door.replace("pref-door", "ID")).toBe(absent.replace("pref-never-existed", "ID"));
    }
  });

  test("a withheld preference is reported byte for byte as an absent one", async () => {
    const withheld = await read(`o2b://preference/pref-${MARKER}-r`, TRANSPORT_REACH.remote);
    const absent = await read("o2b://preference/pref-never-existed", TRANSPORT_REACH.remote);
    expect(withheld).toStartWith("threw:");
    // The id each message echoes is the caller's own argument, so the
    // comparison is made over the message with that argument removed.
    expect(withheld.replace(`pref-${MARKER}-r`, "ID")).toBe(
      absent.replace("pref-never-existed", "ID"),
    );
  });

  test("the BARE SLUG key shape has the same parity as the prefixed one", async () => {
    // The reader accepts `pref-foo`, `ret-foo` and the bare slug, so the
    // key space a caller enumerates is the bare one too. The absent
    // branch echoes the NORMALISED id (`queryByPreference` was handed
    // it); the withheld branch echoed the raw one, so the presence of the
    // `pref-` prefix in the message answered "does this page exist" over
    // exactly the reserved population.
    const withheld = await read(`o2b://preference/${MARKER}-r`, TRANSPORT_REACH.remote);
    const absent = await read("o2b://preference/never-existed", TRANSPORT_REACH.remote);
    expect(withheld).toStartWith("threw:");
    expect(withheld.replace(`pref-${MARKER}-r`, "ID")).toBe(
      absent.replace("pref-never-existed", "ID"),
    );
  });
});

/**
 * `brain_query mode=preference` over the same key space, through the tool
 * rather than the resource. Preference ids are `pref-<slug>` and a slug
 * is a topic name, so this is the most guessable key surface the boundary
 * has.
 */
describe("brain_query mode=preference", () => {
  const brainQuery = (): ToolDefinition => BRAIN_TOOLS.find((t) => t.name === "brain_query")!;

  const ask = async (preference: string, reach: TransportReach): Promise<string> => {
    const ctx: ServerContext = {
      protectToOwner: restrictToOwner,
      vault,
      reach,
      configPath: null,
      repoRoot: null,
    };
    try {
      await brainQuery().handler(ctx, { preference });
      return "returned";
    } catch (err) {
      return `threw: ${err instanceof Error ? err.message : String(err)}`;
    }
  };

  test("a withheld preference is refused with the message an absent one produces", async () => {
    const withheld = await ask(`pref-${MARKER}-r`, TRANSPORT_REACH.remote);
    const absent = await ask("pref-never-existed", TRANSPORT_REACH.remote);
    expect(withheld).toStartWith("threw:");
    // Only the caller's own argument may differ between the two.
    expect(withheld.replace(`pref-${MARKER}-r`, "ID")).toBe(
      absent.replace("pref-never-existed", "ID"),
    );
  });

  test("the same preference is returned at local reach", async () => {
    expect(await ask(`pref-${MARKER}-r`, TRANSPORT_REACH.local)).toBe("returned");
  });

  test("topic-mode telemetry counts the rows the caller was SHOWN", async () => {
    // The count is written to the vault's recall-telemetry log and handed
    // back verbatim by `brain_recall_telemetry`, so a pre-filter number
    // is a count oracle reached through a second tool. The `since` branch
    // recounted after filtering; the topic branch did not.
    const ctx: ServerContext = {
      protectToOwner: restrictToOwner,
      vault,
      reach: TRANSPORT_REACH.remote,
      configPath: null,
      repoRoot: null,
    };
    const out = (await brainQuery().handler(ctx, {
      topic: SHARED_TOPIC,
      telemetry: true,
    })) as { signals: unknown[]; all_log_events: unknown[] };
    const shown = out.signals.length + out.all_log_events.length;
    const records = listRecallTelemetry(vault, { mode: "query" });
    expect(records.length).toBeGreaterThan(0);
    expect(records.at(-1)!.payload["result_count"]).toBe(shown);
  });

  test("that topic really does have a row to withhold, so the count above is not trivially equal", async () => {
    const rows = async (reach: TransportReach): Promise<number> => {
      const ctx: ServerContext = {
        protectToOwner: restrictToOwner,
        vault,
        reach,
        configPath: null,
        repoRoot: null,
      };
      const out = (await brainQuery().handler(ctx, { topic: SHARED_TOPIC })) as {
        signals: unknown[];
        all_log_events: unknown[];
      };
      return out.signals.length + out.all_log_events.length;
    };
    expect(await rows(TRANSPORT_REACH.local)).toBeGreaterThan(await rows(TRANSPORT_REACH.remote));
  });
});

describe("the by-chunk-id drill-down", () => {
  async function reservedChunkId(): Promise<number> {
    const outcome = await search(makeConfig({ vault, dbPath }), {
      backgroundBuild: hostReindexStartInput(),
      query: QUERY,
      limit: 20,
      // The page declares a visibility token, so the caller's own scope
      // has to name it before the reach question is even reached.
      visibility: [REMOTE_DENY_VISIBILITY_TOKEN],
      transportReach: TRANSPORT_REACH.local,
    });
    const hit = outcome.results.find((r) => r.path === `${MARKER}.md`);
    if (hit === undefined) throw new Error("the reserved page was not indexed");
    return hit.chunkId;
  }

  test("hydrates the reserved page at local reach", async () => {
    const result = await expandHit(makeConfig({ vault, dbPath }), {
      chunkId: await reservedChunkId(),
      // The drill-down repeats the scope of the search that handed out
      // the card, as that search needed it to show the page.
      visibility: [REMOTE_DENY_VISIBILITY_TOKEN],
      transportReach: TRANSPORT_REACH.local,
    });
    expect(result.note.path).toBe(`${MARKER}.md`);
  });

  test("refuses it at remote reach with the absent-chunk message", async () => {
    const chunkId = await reservedChunkId();
    const refused = await expandHit(makeConfig({ vault, dbPath }), {
      chunkId,
      transportReach: TRANSPORT_REACH.remote,
    }).then(
      () => null,
      (e: unknown) => (e as Error).message,
    );
    // The absent id is a chunk id no document can have, so the two
    // messages differ only in the caller's own argument.
    const absent = await expandHit(makeConfig({ vault, dbPath }), {
      chunkId: Number.MAX_SAFE_INTEGER,
      transportReach: TRANSPORT_REACH.remote,
    }).then(
      () => null,
      (e: unknown) => (e as Error).message,
    );
    expect(refused).not.toBeNull();
    expect(refused).toBe(`chunk not found: ${chunkId}`);
    expect(absent).toBe(`chunk not found: ${Number.MAX_SAFE_INTEGER}`);
  });

  test("still hydrates an ordinary page at remote reach", async () => {
    const outcome = await search(makeConfig({ vault, dbPath }), {
      backgroundBuild: hostReindexStartInput(),
      query: QUERY,
      limit: 20,
      transportReach: TRANSPORT_REACH.remote,
    });
    const hit = outcome.results.find((r) => r.path === "open.md");
    if (hit === undefined) throw new Error("the ordinary page was not indexed");
    const result = await expandHit(makeConfig({ vault, dbPath }), {
      chunkId: hit.chunkId,
      transportReach: TRANSPORT_REACH.remote,
    });
    expect(result.note.path).toBe("open.md");
  });
});
