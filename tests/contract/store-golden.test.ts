/**
 * The golden store (`tests/contract/snapshots/store-golden.txt`): every
 * file of a store and of its view folder, as the fixed scenario of
 * `scripts/store-golden.ts` writes them, compared with the recorded text.
 *
 * The first case is the gate. The others show that the scenario is what
 * it claims to be (every stream, a rendered view, no project, true sums,
 * no machine path, the same text from any directory) and, on synthetic
 * inputs, that the three replacements change what they should and nothing
 * else, and that the check form fails when it should. No case edits a
 * tracked file and none starts a process.
 */

import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

import {
  GOLDEN_STORE_ID,
  STORE_GOLDEN_PATH,
  STORE_GOLDEN_UPDATE_COMMAND,
  replaceGenerated,
  runGoldenScenario,
  runStoreGolden,
  storeGoldenMain,
  type GoldenRun,
} from "../../scripts/store-golden.ts";
import { REPO_ROOT } from "../../scripts/surface-snapshot.ts";
import { STORE_STREAMS } from "../../src/core/store-engine/index.ts";
import { PINNED_PROJECT_SET_KIND } from "../../src/core/store/constants.ts";
import { readShard } from "../../src/core/store/reader.ts";
import { parseArchive } from "../helpers/tree-archive.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const mkTemp = tempDirs();

/** A scenario run takes well under a second; the budget leaves room for a loaded machine. */
const SCENARIO_TIMEOUT_MS = 60_000;

const STORE_ID = GOLDEN_STORE_ID;

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function captured(
  run: (sinks: { stdout: (text: string) => void; stderr: (text: string) => void }) => number,
): { code: number; stdout: string; stderr: string } {
  let stdout = "";
  let stderr = "";
  const code = run({ stdout: (t) => (stdout += t), stderr: (t) => (stderr += t) });
  return { code, stdout, stderr };
}

/** One scenario run, kept for the cases that read what it observed. */
let observed: { run: GoldenRun; shardProblems: string[]; shardRecords: number } | null = null;

async function observedRun(): Promise<NonNullable<typeof observed>> {
  if (observed !== null) return observed;
  const shardProblems: string[] = [];
  let shardRecords = 0;
  const run = await runGoldenScenario({
    inspect: (places) => {
      // The store as written, read through the product's reader before any replacement.
      const walk = (dir: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const full = join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.name.endsWith(".jsonl")) {
            const rel = relative(places.store, full).split("\\").join("/");
            const partitionRoot = join(places.store, rel.split("/")[0]!);
            const read = readShard(full, { partitionRoot });
            const lines = readFileSync(full, "utf8")
              .split("\n")
              .filter((l) => l !== "").length;
            shardRecords += read.records.length;
            if (read.records.length !== lines) {
              shardProblems.push(`${rel}: ${read.records.length} records of ${lines} lines`);
            }
            for (const d of read.diagnostics) shardProblems.push(`${rel}: ${JSON.stringify(d)}`);
            for (const r of read.records) {
              if (r.bodyState === "pending") shardProblems.push(`${rel}: ${r.record.id} pending`);
            }
          }
        }
      };
      walk(places.store);
    },
  });
  observed = { run, shardProblems, shardRecords };
  return observed;
}

describe("the golden store", () => {
  test(
    "the recorded golden is current",
    async () => {
      const { run } = await observedRun();
      const result = captured((sinks) =>
        runStoreGolden({ root: REPO_ROOT, check: true, text: run.text, ...sinks }),
      );
      if (result.code !== 0) throw new Error(result.stderr);
      expect(result.code).toBe(0);
    },
    SCENARIO_TIMEOUT_MS,
  );

  test(
    "two runs give the same text, the second from a directory in no repository",
    async () => {
      const { run } = await observedRun();
      const elsewhere = mkTemp("o2b-store-golden-cwd-");
      const before = process.cwd();
      process.chdir(elsewhere);
      let second: GoldenRun;
      try {
        second = await runGoldenScenario();
      } finally {
        process.chdir(before);
      }
      expect(second.text).toBe(run.text);
    },
    SCENARIO_TIMEOUT_MS,
  );

  test(
    "every stream is recorded, with a blob and the view",
    async () => {
      const { run } = await observedRun();
      const paths = [...parseArchive(run.text).files.keys()];
      for (const stream of STORE_STREAMS) {
        const held = paths.some((path) => new RegExp(`^store/[^/]+/${stream}/`).test(path));
        expect(held, `no shard of the stream ${stream}`).toBe(true);
      }
      expect(paths.some((path) => /^store\/[^/]+\/blobs\//.test(path))).toBe(true);
      expect(paths.some((path) => path.startsWith("view/"))).toBe(true);
    },
    SCENARIO_TIMEOUT_MS,
  );

  test(
    "the view pass rendered, and fails naming no-writer without a claimed writer",
    async () => {
      const { run } = await observedRun();
      expect(run.viewStatuses).toEqual(["waiting-for-claim", "rendered"]);
      await expect(runGoldenScenario({ claim: false })).rejects.toThrow("no-writer");
    },
    SCENARIO_TIMEOUT_MS,
  );

  test(
    "no project is recorded but the one a pinned note belongs to",
    async () => {
      const { run } = await observedRun();
      for (const [path, bytes] of parseArchive(run.text).files) {
        if (!path.endsWith(".jsonl")) continue;
        for (const line of bytes.toString("utf8").split("\n")) {
          if (line === "") continue;
          const { kind, body } = JSON.parse(line) as {
            kind: string;
            body: Record<string, unknown>;
          };
          if (kind !== PINNED_PROJECT_SET_KIND) {
            expect(Object.keys(body), path).not.toContain("project");
          }
          expect(Object.keys(body), path).not.toContain("session");
        }
      }
    },
    SCENARIO_TIMEOUT_MS,
  );

  test(
    "the sums are true before replacement",
    async () => {
      const { shardProblems, shardRecords } = await observedRun();
      expect(shardProblems).toEqual([]);
      expect(shardRecords).toBeGreaterThan(STORE_STREAMS.length);
    },
    SCENARIO_TIMEOUT_MS,
  );

  test(
    "no machine path is recorded",
    async () => {
      const { run } = await observedRun();
      expect(run.text).not.toContain(run.root);
      expect(run.text).not.toContain(run.root.split("\\").join("/"));
    },
    SCENARIO_TIMEOUT_MS,
  );
});

/** ULIDs of one millisecond, in creation order. */
const ID_1 = "01M6R4T1800000000000000001";
const ID_2 = "01M6R4T1800000000000000002";
const ID_3 = "01M6R4T18000000000000000Z3";

function textOf(files: Map<string, Buffer>, path: string): string {
  const bytes = files.get(path);
  if (bytes === undefined) throw new Error(`no file ${path}`);
  return bytes.toString("utf8");
}

function tree(files: Record<string, string>): Map<string, Buffer> {
  return new Map(Object.entries(files).map(([path, text]) => [path, Buffer.from(text, "utf8")]));
}

/** A shard line with a true `sum` of its body. */
function shardLine(id: string, kind: string, body: Record<string, unknown>): string {
  const canonical = JSON.stringify(body, Object.keys(body).toSorted());
  return JSON.stringify({ v: 1, id, kind, sum: sha256(canonical), body });
}

/** A tree with a blob that holds an id, a blob that holds none, and the lines that name them. */
function digestTree(random: string): Map<string, Buffer> {
  const id = `01M6R4T180${random}`;
  const lineId = `01M6R4T180${random.slice(0, 15)}Z`;
  const heldId = `{"keys":["rec:${id}"],"page":"p.md"}`;
  const noId = `{"keys":["#id"],"page":"q.md"}`;
  const heldSum = sha256(heldId);
  const noSum = sha256(noId);
  const named = shardLine(lineId, "view-render", {
    page: "p.md",
    sum: "0".repeat(64),
    base: heldSum,
  });
  const plain = shardLine(`01M6R4T180${random.slice(0, 15)}Y`, "view-render", {
    page: "q.md",
    sum: "1".repeat(64),
    base: noSum,
  });
  return tree({
    [`store/shared/blobs/${heldSum.slice(0, 2)}/${heldSum}`]: heldId,
    [`store/shared/blobs/${noSum.slice(0, 2)}/${noSum}`]: noId,
    "store/shared/log/dev-a/2026-11.jsonl": `${named}\n${plain}\n`,
  });
}

describe("the replacements", () => {
  test("ids are replaced by rank, and the store id stays", () => {
    const out = replaceGenerated(
      tree({ "store/notes.txt": `${ID_3} ${ID_1} ${ID_2} ${ID_1} ${STORE_ID}\n` }),
      STORE_ID,
    );
    expect(textOf(out, "store/notes.txt")).toBe(`<id:3> <id:1> <id:2> <id:1> ${STORE_ID}\n`);
  });

  test("a sum is replaced only beside an id", () => {
    const withId = shardLine(ID_1, "log-event", { text: `see ${ID_2}` });
    const without = shardLine(ID_3, "log-event", { text: "no id here" });
    const out = replaceGenerated(
      tree({ "store/shared/log/dev-a/2026-11.jsonl": `${withId}\n${without}\n` }),
      STORE_ID,
    );
    const [first, second] = textOf(out, "store/shared/log/dev-a/2026-11.jsonl").split("\n");
    expect(JSON.parse(first!).sum).toBe("<sum>");
    expect(JSON.parse(second!).sum).toBe(JSON.parse(without).sum);
  });

  test("a digest follows its content", () => {
    const first = replaceGenerated(digestTree("AAAAAAAAAAAAAAAA"), STORE_ID);
    const second = replaceGenerated(digestTree("BBBBBBBBBBBBBBBB"), STORE_ID);
    expect([...second]).toEqual([...first]);

    const replacedHeld = sha256(`{"keys":["rec:<id:1>"],"page":"p.md"}`);
    const noId = `{"keys":["#id"],"page":"q.md"}`;
    const noSum = sha256(noId);
    expect(first.has(`store/shared/blobs/${replacedHeld.slice(0, 2)}/${replacedHeld}`)).toBe(true);
    expect(first.has(`store/shared/blobs/${noSum.slice(0, 2)}/${noSum}`)).toBe(true);

    const [named, plain] = textOf(first, "store/shared/log/dev-a/2026-11.jsonl").split("\n");
    const namedLine = JSON.parse(named!) as { sum: string; body: { base: string } };
    expect(namedLine.body.base).toBe(replacedHeld);
    expect(namedLine.sum).toBe("<sum>");
    const plainLine = JSON.parse(plain!) as { sum: string; body: { base: string } };
    expect(plainLine.body.base).toBe(noSum);
    const original = textOf(digestTree("AAAAAAAAAAAAAAAA"), "store/shared/log/dev-a/2026-11.jsonl");
    expect(plainLine.sum).toBe((JSON.parse(original.split("\n")[1]!) as { sum: string }).sum);
  });

  test("a digest of a digest is refused, naming the file", () => {
    const heldId = `{"keys":["rec:${ID_1}"]}`;
    const heldSum = sha256(heldId);
    const second = `{"names":"${heldSum}"}`;
    const secondSum = sha256(second);
    const secondPath = `store/shared/blobs/${secondSum.slice(0, 2)}/${secondSum}`;
    expect(() =>
      replaceGenerated(
        tree({
          [`store/shared/blobs/${heldSum.slice(0, 2)}/${heldSum}`]: heldId,
          [secondPath]: second,
        }),
        STORE_ID,
      ),
    ).toThrow(secondPath);
  });
});

describe("the check form", () => {
  const recorded = "# line one\n# line two\n# line three\n";

  function check(root: string): { code: number; stdout: string; stderr: string } {
    return captured((sinks) => runStoreGolden({ root, check: true, text: recorded, ...sinks }));
  }

  test("a recorded file that differs in one character fails with its line", () => {
    const root = mkTemp("o2b-store-golden-check-");
    const file = join(root, ...STORE_GOLDEN_PATH.split("/"));
    expect(captured((s) => runStoreGolden({ root, check: false, text: recorded, ...s })).code).toBe(
      0,
    );
    writeFileSync(file, recorded.replace("two", "twO"));
    const result = check(root);
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`${STORE_GOLDEN_PATH}: differs at line 2\n`);
    expect(result.stderr).toContain("  recorded: # line twO\n");
    expect(result.stderr).toContain("  rendered: # line two\n");
    expect(result.stderr).toContain(STORE_GOLDEN_UPDATE_COMMAND);
    expect(readFileSync(file, "utf8")).toBe(recorded.replace("two", "twO"));
  });

  test("a missing recorded file fails as missing", () => {
    const result = check(mkTemp("o2b-store-golden-check-"));
    expect(result.code).toBe(1);
    expect(result.stderr).toContain(`${STORE_GOLDEN_PATH}: missing\n`);
  });

  test("an equal recorded file passes", () => {
    const root = mkTemp("o2b-store-golden-check-");
    captured((s) => runStoreGolden({ root, check: false, text: recorded, ...s }));
    expect(check(root).code).toBe(0);
  });

  test("an unknown argument is a usage error", async () => {
    expect(await storeGoldenMain(["--frobnicate"])).toBe(2);
  });
});
