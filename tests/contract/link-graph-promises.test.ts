/**
 * The promises of the link graph contract page but the one on rows and chains
 * (`link-graph-note-links.test.ts`), exercised through the door of
 * `core/brain/link-graph` only. Every vault is temporary, every instant and
 * home folder is supplied, and the property tests use a fixed seed and check
 * the graph against sets built apart from it.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import * as fc from "fast-check";

import { openLinkGraph } from "../../src/core/brain/link-graph/index.ts";
import { bootstrapBrain } from "../../src/core/install/init.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { indexVault } from "../../src/core/search/indexer.ts";
import { Store } from "../../src/core/search/store.ts";
import type { GraphStats } from "../../src/core/brain/link-graph/index.ts";
import { parseFrontmatter } from "../../src/core/vault.ts";
import { FAKE_VENDOR_KEY } from "../helpers/fake-credentials.ts";
import { testRulePolicy as policy } from "../helpers/rule-policy.ts";
import { makeConfig } from "../helpers/search-fixtures.ts";
import { pinHome, tempDirs } from "../helpers/temp-dir.ts";

setDefaultTimeout(120_000);
pinHome("o2b-link-graph-promises-home-");

const graph = await openLinkGraph().groups(
  "backlinks",
  "conceptCluster",
  "graphStats",
  "links",
  "orphanRepair",
  "repairLane",
  "sessionMining",
);

const mkTemp = tempDirs();
const SEED = 20261222;
const NOW_MS = Date.parse("2026-06-02T10:11:12.345Z");
const HOME = "/srv/o2b-link-graph-home";

/** A vault with its Brain tree. */
function newVault(): string {
  const vault = mkTemp("o2b-link-graph-promises-");
  bootstrapBrain(vault);
  return vault;
}

function put(vault: string, rel: string, text: string): string {
  const path = join(vault, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, "utf8");
  return path;
}

/** Every file under `vault`, with its bytes. */
function bytesOf(vault: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).toSorted()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else out[relative(vault, path)] = readFileSync(path).toString("base64");
    }
  };
  if (existsSync(vault)) walk(vault);
  return out;
}

/** A preference page, with an owner and aliases when they are given. */
function putPreference(
  vault: string,
  slug: string,
  body: string,
  extra: ReadonlyArray<string> = [],
): void {
  put(
    vault,
    `Brain/preferences/pref-${slug}.md`,
    [
      "---",
      "kind: brain-preference",
      `id: pref-${slug}`,
      ...extra,
      "created_at: 2026-05-01T00:00:00Z",
      "unconfirmed_until: 2026-05-08T00:00:00Z",
      "tags: []",
      `topic: ${slug}`,
      `principle: principle for ${slug}`,
      "_status: confirmed",
      "_confirmed_at: 2026-05-02T00:00:00Z",
      "_evidenced_by: []",
      "_applied_count: 0",
      "_violated_count: 0",
      "_last_evidence_at: null",
      "_confidence: low",
      "pinned: false",
      "---",
      "",
      body,
      "",
    ].join("\n"),
  );
}

/** An observation that names a session. */
function putSignal(vault: string, slug: string, sessionRef: string): string {
  return put(
    vault,
    `Brain/inbox/sig-2026-06-01-${slug}.md`,
    [
      "---",
      "kind: brain-signal",
      `id: sig-2026-06-01-${slug}`,
      "created_at: 2026-06-01T00:00:00Z",
      "tags: []",
      `topic: ${slug}`,
      "signal: positive",
      "agent: tester",
      `principle: principle for ${slug}`,
      `session_ref: ${sessionRef}`,
      "---",
      "",
      `The observation body of ${slug}.`,
      "",
    ].join("\n"),
  );
}

describe("1. backlinks keep identity and visibility", () => {
  test("two spellings of one heading are one reference, another heading a second one", () => {
    const vault = newVault();
    putPreference(vault, "target", "Text.", ["aliases: [Shared Rule]"]);
    putPreference(
      vault,
      "source",
      "See [[Shared Rule#One]], [[pref-target#One]] and [[pref-target#Two]], and [[pref-source]].",
    );
    const index = graph.buildBacklinkIndex(vault, undefined, { policy });
    const refs = (index.get("pref-target") ?? []).filter((ref) => ref.source === "pref-source");
    expect(refs.map((ref) => ref.targetAnchor)).toEqual(["One", "Two"]);
    expect(refs[0]!.aliasSource).toBe("Shared Rule");
    expect(refs[1]!.aliasSource).toBeUndefined();
    // A page never links to itself.
    expect(index.get("pref-source") ?? []).toEqual([]);
  });

  test("a hidden source adds no link and no failure, and a cluster passes its scope on", () => {
    const vault = newVault();
    putPreference(vault, "target", "Text.", ["title: Shared target"]);
    putPreference(vault, "own", "See [[pref-target]].", ["owner: agent-a"]);
    putPreference(vault, "other", "See [[pref-target]] and Shared target.", ["owner: agent-b"]);
    const sourcesFor = (owner: string | null): string[] =>
      (graph.buildBacklinkIndex(vault, owner, { policy }).get("pref-target") ?? []).map(
        (ref) => ref.source,
      );
    expect(sourcesFor(null).toSorted()).toEqual(["pref-other", "pref-own"]);
    expect(sourcesFor("agent-a")).toEqual(["pref-own"]);
    const cluster = graph.buildConceptCluster(vault, "pref-target", {
      policy,
      ownerScope: "agent-a",
      includeUnlinked: true,
      nowMs: NOW_MS,
    });
    expect(JSON.stringify(cluster)).not.toContain("pref-other");
    expect(JSON.stringify(cluster)).toContain("pref-own");
    expect(cluster.generatedAt).toBe("2026-06-02T10:11:12Z");
  });
});

describe("2. normalization changes only a uniquely resolved path", () => {
  const KNOWN = ["alpha/unique.md", "alpha/twin.md", "beta/twin.md"];
  const TEXT = [
    "[[unique|Label]] and [[unique#Heading]] and ![[unique]] and [[unknown]].",
    "[[twin]] and [[twin]] again, and `[[unique]]` in code.",
  ].join("\n");

  test("a unique target is rewritten with its decorations, an ambiguous one is reported once", () => {
    const { content, changed, ambiguous } = graph.normalizeWikilinks(TEXT, "full", KNOWN);
    expect(content).toContain("[[alpha/unique|Label]] and [[alpha/unique#Heading]]");
    expect(content).toContain("[[unknown]]");
    expect(content).toContain("`[[unique]]`");
    expect(content).toContain("[[twin]] and [[twin]]");
    expect(changed).toBeGreaterThanOrEqual(2);
    expect(ambiguous).toEqual(["twin"]);
    expect(graph.normalizeWikilinks(TEXT, "preserve", KNOWN)).toEqual({
      content: TEXT,
      changed: 0,
      ambiguous: [],
    });
  });

  test("a short path keeps the segments that identify it, and one index serves many texts", async () => {
    const index = graph.buildWikilinkIndex(KNOWN);
    const short = graph.normalizeWikilinks("[[alpha/twin]] [[alpha/unique]]", "short", index);
    expect(short.content).toBe("[[alpha/twin]] [[unique]]");
    await fc.assert(
      fc.property(
        fc.array(fc.constantFrom("unique", "twin", "unknown", "alpha/twin"), { maxLength: 6 }),
        (targets) => {
          const text = targets.map((target) => `[[${target}]]`).join(" ");
          for (const mode of ["preserve", "full", "short"] as const) {
            const once = graph.normalizeWikilinks(text, mode, index);
            expect(once).toEqual(graph.normalizeWikilinks(text, mode, KNOWN));
            expect(graph.normalizeWikilinks(once.content, mode, index).changed).toBe(0);
          }
        },
      ),
      { seed: SEED },
    );
  });
});

/** One indexed vault of `edges` over notes named by number, open for writing. */
async function indexed(
  count: number,
  edges: ReadonlyArray<readonly [number, number]>,
): Promise<Store> {
  const vault = mkTemp("o2b-link-graph-index-");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  for (let i = 0; i < count; i++) {
    const links = edges.filter(([from]) => from === i).map(([, to]) => `[[n${to}]]`);
    writeFileSync(join(vault, `n${i}.md`), `# n${i}\n\n${links.join(" ")} text\n`);
  }
  const config = makeConfig({ vault, dbPath: join(vault, "index.sqlite") });
  await indexVault(config);
  return Store.open(config, { mode: "write" });
}

/** The totals of the undirected graph of `edges`, counted by hand. */
function totalsOf(
  count: number,
  edges: ReadonlyArray<readonly [number, number]>,
): Pick<GraphStats, "documentCount" | "nodeCount" | "edgeCount"> {
  const pairs = new Set(
    edges
      .filter(([from, to]) => from !== to && to < count)
      .map(([from, to]) => `${Math.min(from, to)}-${Math.max(from, to)}`),
  );
  const nodes = new Set([...pairs].flatMap((pair) => pair.split("-")));
  return { documentCount: count, nodeCount: nodes.size, edgeCount: pairs.size };
}

describe("3. graph measurements follow the index revision", () => {
  test("loops, repeats and unknown endpoints do not count, whatever the order", async () => {
    const COUNT = 4;
    await fc.assert(
      fc.property(
        // An endpoint of 4 or 5 names no note.
        fc.array(fc.tuple(fc.nat(COUNT - 1), fc.nat(COUNT + 1)), { maxLength: 10 }),
        async (edges) => {
          for (const order of [edges, edges.toReversed()]) {
            const store = await indexed(COUNT, order);
            try {
              expect(graph.graphStats(store)).toMatchObject(totalsOf(COUNT, edges));
            } finally {
              await store.close();
            }
          }
        },
      ),
      { seed: SEED, numRuns: 8 },
    );
  });

  test("a new revision is measured again, and a closed index answers nothing", async () => {
    const store = await indexed(2, [[0, 1]]);
    expect(graph.graphStats(store).edgeCount).toBe(1);
    // The links of the open index change: the measure follows at the next revision only.
    Object.assign(store, { resolvedDocLinkPairs: () => [] });
    expect(graph.graphStats(store).edgeCount).toBe(1);
    store.bumpIndexRevision();
    expect(graph.graphStats(store).edgeCount).toBe(0);
    await store.close();
    await store.close();
    expect(() => graph.graphStats(store)).toThrow();
  });
});

const turn = (text: string, turnId: string, sessionRef = "session-one") => ({
  text,
  sessionRef,
  turnId,
  turnTimestamp: "2026-06-01T00:00:00Z",
  now: new Date(NOW_MS),
});

describe("4. mining protects private input and bounds its writes", () => {
  test("a forecast writes nothing, and a repeated import adds nothing", () => {
    const vault = newVault();
    const input = turn("call `SessionStore` twice, `SessionStore`", "t1");
    const forecast = graph.openSessionMining({ vault, home: HOME });
    expect(forecast.mineAndRecordTurn({ ...input, dryRun: true })).toMatchObject({
      extracted: 0,
      withheld: 1,
    });
    forecast.close();
    const imported = graph.openSessionMining({ vault, home: HOME }).mineAndRecordTurn(input);
    expect(imported).toMatchObject({ extracted: 1, withheld: 0 });
    const again = graph.openSessionMining({ vault, home: HOME }).mineAndRecordTurn(input);
    expect(again).toMatchObject({ extracted: 0, deduped: 1 });
  });

  test("private text, a secret and the home folder never reach the ledger, and the cap is counted", () => {
    const vault = newVault();
    const run = graph.openSessionMining({ vault, home: HOME });
    expect(
      run.mineAndRecordTurn(turn("<private>`HiddenName`</private> `VisibleName`", "t1")),
    ).toMatchObject({ extracted: 0, privateWithheld: 1 });
    expect(run.mineAndRecordTurn(turn(`the key is \`${FAKE_VENDOR_KEY}\``, "t2")).extracted).toBe(
      0,
    );
    run.mineAndRecordTurn(turn(`open ${HOME}/project/file_one.ts now`, "t3"));
    const ledger = JSON.stringify(
      Object.fromEntries(
        (readdirSync(vault, { recursive: true }) as string[])
          .filter((name) => name.endsWith(".jsonl"))
          .map((name) => [name, readFileSync(join(vault, name), "utf8")]),
      ),
    );
    expect(ledger).toContain("file_one.ts");
    for (const hidden of ["HiddenName", "VisibleName", FAKE_VENDOR_KEY, HOME]) {
      expect(ledger).not.toContain(hidden);
    }
    // 520 distinct keys of one session, spread over turns below the scan limit of a turn.
    let extracted = 0;
    let overflow = 0;
    for (let part = 0; part < 26; part++) {
      const names = Array.from({ length: 20 }, (_, i) => `\`key_${part}_${i}\``).join(" ");
      const out = run.mineAndRecordTurn(turn(names, `cap-${part}`, "session-cap"));
      extracted += out.extracted;
      overflow += out.capOverflow;
    }
    expect([extracted, overflow]).toEqual([512, 8]);
  });
});

describe("5. repairs need evidence and confirmation", () => {
  test("a dry run and a wrong phrase change nothing, and a confirmed repair stops at its cap", () => {
    const vault = newVault();
    const paths = Array.from({ length: 26 }, (_, i) =>
      putSignal(vault, `orphan-${String(i).padStart(2, "0")}`, `session:gone-${i}#turn-1`),
    );
    put(vault, "Notes/from.md", "---\nkind: note\n---\n\nText.\n");
    put(vault, "Notes/to.md", "---\nkind: note\n---\n\nText.\n");
    // A link a confirmed run would write.
    const candidates = [
      {
        source: "Notes/from.md",
        target: "Notes/to.md",
        strength: "explicit_reference",
        confidence: 1,
        reason: "named in the text",
      },
    ] as const;
    const lane = { policy, configPath: "unused.yaml", platformDirsEnv: processDirsEnv() };
    const before = bytesOf(vault);
    expect(graph.runOrphanRepair(vault, { policy, nowMs: NOW_MS }).mode).toBe("dry-run");
    expect(graph.runRepairLane(vault, candidates, lane).written).toBe(1);
    expect(() =>
      graph.runOrphanRepair(vault, { policy, nowMs: NOW_MS, apply: true, confirm: "yes" }),
    ).toThrow(graph.OrphanRepairConfirmationError);
    expect(() =>
      graph.runRepairLane(vault, candidates, { ...lane, apply: true, confirm: "yes" }),
    ).toThrow(graph.RepairConfirmationError);
    expect(bytesOf(vault)).toEqual(before);

    const applied = graph.runOrphanRepair(vault, {
      policy,
      nowMs: NOW_MS,
      apply: true,
      confirm: graph.ORPHAN_REPAIR_CONFIRM_PHRASE,
    });
    expect(applied.detached).toBe(25);
    const kept = paths.filter((path) => "session_ref" in parseFrontmatter(path)[0]);
    expect(kept.length).toBe(1);
    paths.forEach((path, i) => {
      const text = readFileSync(path, "utf8");
      expect(text).toContain(`The observation body of orphan-${String(i).padStart(2, "0")}.`);
      expect(text).toContain(`principle for orphan-${String(i).padStart(2, "0")}`);
    });
    // The next confirmed run takes the one the cap left, and the run after it finds nothing.
    const rescan = () =>
      graph.runOrphanRepair(vault, {
        policy,
        nowMs: NOW_MS,
        apply: true,
        confirm: graph.ORPHAN_REPAIR_CONFIRM_PHRASE,
      }).detached;
    expect([rescan(), rescan()]).toEqual([1, 0]);
  });

  test("a proposed edge that resolves to nothing, or to nothing to read, fails the gate", () => {
    const vault = newVault();
    put(vault, "Notes/anchor.md", "---\nkind: note\n---\n\nSee [[Notes/full.md]].\n");
    put(vault, "Notes/full.md", "---\nkind: note\n---\n\nText to read.\n");
    put(vault, "Notes/empty.md", "---\nkind: note\n---\n");
    const gate = (target: string): boolean =>
      graph.evaluateGraphHoldouts(vault, [{ anchor: "Notes/anchor.md", target }], policy).passed;
    expect([gate("Notes/full.md"), gate("Notes/ghost.md"), gate("Notes/empty.md")]).toEqual([
      true,
      false,
      false,
    ]);
  });
});

describe("6. state follows its owner", () => {
  test("two vaults and two open indexes of one process keep their own state", async () => {
    const [first, second] = [newVault(), newVault()];
    putPreference(first, "target", "Text.");
    putPreference(first, "source", "See [[pref-target]].");
    putPreference(second, "target", "Text.");
    const linked = (vault: string): number =>
      graph.buildBacklinkIndex(vault, undefined, { policy }).get("pref-target")?.length ?? 0;
    expect([linked(first), linked(second), linked(first)]).toEqual([1, 0, 1]);

    // The same session and turn ids in two vaults: a key seen in one is new in the other.
    const runs = [first, second].map((vault) => graph.openSessionMining({ vault, home: HOME }));
    const input = turn("call `SessionStore`", "t1");
    expect(runs.map((run) => run.mineAndRecordTurn(input).extracted)).toEqual([1, 1]);
    runs[0]!.close();
    runs[0]!.close();
    expect(() => runs[0]!.mineAndRecordTurn(turn("call `OtherStore`", "t2"))).toThrow("closed");
    expect(runs[1]!.mineAndRecordTurn(turn("call `OtherStore`", "t2")).extracted).toBe(1);

    const [chain, pair] = [
      await indexed(3, [
        [0, 1],
        [1, 2],
      ]),
      await indexed(3, [[0, 1]]),
    ];
    try {
      const edges = (): number[] => [chain, pair].map((s) => graph.graphStats(s).edgeCount);
      expect(edges()).toEqual([2, 1]);
      chain.bumpIndexRevision();
      expect(edges()).toEqual([2, 1]);
      await chain.close();
      expect(graph.graphStats(pair).edgeCount).toBe(1);
    } finally {
      await pair.close();
      await chain.close();
    }
  });

  test("a refused run leaves no state behind", () => {
    const vault = newVault();
    expect(() => graph.openSessionMining({ vault, home: "" })).toThrow(TypeError);
    const run = graph.openSessionMining({ vault, home: HOME });
    expect(run.mineAndRecordTurn(turn("call `SessionStore`", "t1")).extracted).toBe(1);
  });
});
