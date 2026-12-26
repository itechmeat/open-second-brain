/**
 * `o2b brain forget-source <folder> --folder`: the preview shows what goes, what
 * stays with the reason, what a forget does not do and the hash, and writes
 * nothing; the confirmation needs that hash; each refusal is named and answers
 * with another exit code than 0. And the tool, which takes one source only.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";

import { readDeviceId } from "../../src/core/config.ts";
import { openRules } from "../../src/core/rules/index.ts";
import { processDirsEnv } from "../../src/core/runtime/index.ts";
import { lanePageExists, writeLanePage } from "../../src/core/store/lane-pages.ts";
import { INGEST_TOOLS } from "../../src/mcp/brain/ingest-tools.ts";
import { MCPServer } from "../../src/mcp/server.ts";
import { makeLaneEnv, type LaneEnv } from "../core/lanes/fixtures/lane-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { testRulePolicy } from "../helpers/rule-policy.ts";
import { runCli } from "../helpers/run-cli.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 2);

const { memoryPageExists, writeSignal } = await openRules().groups("pages", "signals");

const FOLDER = "Clients/Acme";
const A = `${FOLDER}/a.md`;
const B = `${FOLDER}/b.md`;
const OUTSIDE = "Clients/Autre/c.md";
const SUMMARY = "Brain/sources/acme.md";

let lane: LaneEnv;
const undo: Array<() => void> = [];
afterEach(() => {
  for (const step of undo.splice(0).toReversed()) step();
  lane.cleanup();
});

function start(mode: "legacy" | "store"): void {
  lane = makeLaneEnv(mode, "o2b-forget-folder-");
  for (const rel of [A, B, OUTSIDE]) {
    mkdirSync(dirname(join(lane.vault, rel)), { recursive: true });
    writeFileSync(join(lane.vault, rel), `Une note ${rel}.\n`);
  }
}

function signal(slug: string, ...files: ReadonlyArray<string>): string {
  const { id } = writeSignal(
    lane.vault,
    {
      topic: slug,
      signal: "positive",
      agent: "tester",
      principle: `Garder ${slug}.`,
      created_at: "2026-06-12T00:00:00Z",
      date: "2026-06-12",
      slug,
      source: files.map((file) => `[[${file}]]`),
    },
    { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
  );
  return `Brain/inbox/${id}.md`;
}

/** Two entries that go and one that stays. */
function filled(mode: "legacy" | "store"): { readonly goes: string[]; readonly stays: string } {
  start(mode);
  const meta = { kind: "brain-source", source_path: A };
  writeLanePage(lane.vault, join(lane.vault, SUMMARY), meta, "Une page.", { overwrite: true });
  return { goes: [signal("deux", A, B), SUMMARY], stays: signal("ailleurs", A, OUTSIDE) };
}

const held = (rel: string): boolean =>
  memoryPageExists(lane.vault, rel) || lanePageExists(lane.vault, join(lane.vault, rel));

const forget = (...args: ReadonlyArray<string>) =>
  runCli(["brain", "forget-source", ...args, "--vault", lane.vault], {
    env: { OPEN_SECOND_BRAIN_CONFIG: lane.env.configPath },
  });

async function forgetJson(
  ...args: ReadonlyArray<string>
): Promise<{ readonly code: number; readonly out: Record<string, any> }> {
  const { stdout, returncode } = await forget(...args, "--json");
  return { code: returncode, out: JSON.parse(stdout) as Record<string, any> };
}

describe.each(["legacy", "store"] as const)("a folder, %s", (mode) => {
  test("the preview shows all and writes nothing, and its hash confirms it", async () => {
    const { goes, stays } = filled(mode);
    const preview = await forget(FOLDER, "--folder");
    expect([preview.returncode, preview.stderr]).toEqual([0, ""]);
    expect(preview.stdout).toContain(`forget-source --folder (DRY RUN): ${FOLDER}`);
    expect(preview.stdout).toContain("2 entries WOULD be removed: 1 signal, 1 summary");
    for (const path of goes) expect(preview.stdout).toContain(`- ${path}`);
    expect(preview.stdout).toContain("1 entry stays:");
    expect(preview.stdout).toContain(`- ${stays} (signal): it names a source outside the folder`);
    expect(preview.stdout).toContain("stay in the files of the store until it is compacted");
    expect(preview.stdout).toContain("the recovery point holds no record of the brain store");
    expect(preview.stdout).toContain("arrives later from another machine");
    expect([...goes, stays].every(held)).toBe(true);
    const hash = /--confirm --expect-hash ([0-9a-f]{64})$/m.exec(preview.stdout)?.[1];
    expect(hash).toBeDefined();

    const done = await forget(FOLDER, "--folder", "--confirm", "--expect-hash", hash!);
    expect([done.returncode, done.stderr]).toEqual([0, ""]);
    expect(done.stdout).toContain("2 entries removed: 1 signal, 1 summary");
    expect(done.stdout).toContain("1 entry stays:");
    expect(done.stdout).toContain("stay in the files of the store until it is compacted");
    expect(done.stdout).toContain("recovery point:");
    expect([goes.some(held), held(stays), existsSync(join(lane.vault, A))]).toEqual([
      false,
      true,
      true,
    ]);
  });

  test("the same as JSON, with the originals in the hash", async () => {
    const { goes, stays } = filled(mode);
    const { code, out } = await forgetJson(FOLDER, "--folder");
    expect(code).toBe(0);
    expect(out).toMatchObject({
      source: FOLDER,
      folder: true,
      confirmed: false,
      counts: { signal: 1, summary: 1 },
      staying: [{ path: stays, kind: "signal", reason: "it names a source outside the folder" }],
      manifest_rows: [],
      left: [],
    });
    expect(out["derived"].map((entry: { path: string }) => entry.path).toSorted()).toEqual(
      goes.toSorted(),
    );
    expect(out["notes"]).toHaveLength(3);
    const confirm = [FOLDER, "--folder", "--confirm", "--expect-hash", out["plan_hash"]];
    const other = await forgetJson(...confirm, "--include-originals");
    expect([other.code, other.out["ok"], other.out["code"]]).toEqual([1, false, "plan-changed"]);
    expect(goes.every(held)).toBe(true);
    const done = await forgetJson(...confirm);
    expect([done.code, done.out["deleted"].toSorted(), done.out["left"]]).toEqual([
      0,
      goes.toSorted(),
      [],
    ]);
  });

  test("with the originals only the files an entry was made from go", async () => {
    const { goes } = filled(mode);
    const other = `${FOLDER}/autre.md`;
    writeFileSync(join(lane.vault, other), "Une note sans page.\n");
    const preview = await forget(FOLDER, "--folder", "--include-originals");
    expect(preview.stdout).toContain("2 original(s) WOULD be removed:");
    const hash = /--include-originals --confirm --expect-hash (\w+)$/m.exec(preview.stdout)?.[1];
    const done = await forget(
      FOLDER,
      "--folder",
      "--include-originals",
      "--confirm",
      "--expect-hash",
      hash!,
    );
    expect(done.returncode).toBe(0);
    expect(goes.some(held)).toBe(false);
    expect([A, B, OUTSIDE, other].map((rel) => existsSync(join(lane.vault, rel)))).toEqual([
      false,
      false,
      true,
      true,
    ]);
  });

  test("a source that is a link is named with the file it leads to, and both stay", async () => {
    filled(mode);
    const by = "Clients/lien.md";
    symlinkSync(join(lane.vault, A), join(lane.vault, by));
    const only = `${FOLDER}/seul.md`;
    writeFileSync(join(lane.vault, only), "Une note.\n");
    symlinkSync(join(lane.vault, only), join(lane.vault, FOLDER, "vers.md"));
    signal("par-lien", by);
    signal("vers", `${FOLDER}/vers.md`);
    const { stdout } = await forget(FOLDER, "--folder", "--include-originals");
    for (const line of [
      `${by}: it is a link to ${A}; remove it by hand`,
      `${FOLDER}/vers.md: it is a link to ${only}; remove it by hand`,
      `${only}: only the link ${FOLDER}/vers.md leads to it; remove it by hand`,
    ])
      expect(stdout).toContain(`    - ${line}\n`);
    // A signal states this one by its own path too.
    expect(stdout).toContain(`    - ${A}\n`);
  });

  test("an original its owner locked stays and is named, also when the mark comes after the plan", async () => {
    const { goes } = filled(mode);
    const lock = (rel: string) => {
      const file = join(lane.vault, rel);
      writeFileSync(file, `---\nlocked: true\n---\n\n${readFileSync(file, "utf8")}`);
    };
    lock(A);
    const preview = await forget(FOLDER, "--folder", "--include-originals");
    expect(preview.stdout).toContain("1 original(s) WOULD be removed:");
    expect(preview.stdout).toContain(`    - ${A}: ${basename(A)} is locked by its owner`);
    const hash = /--expect-hash (\w+)$/m.exec(preview.stdout)?.[1];
    lock(B);
    const confirm = [FOLDER, "--folder", "--include-originals", "--confirm", "--expect-hash"];
    const late = await forget(...confirm, hash!);
    expect(late.returncode).not.toBe(0);
    expect(goes.every(held)).toBe(true);
    const { out } = await forgetJson(FOLDER, "--folder", "--include-originals");
    const done = await forgetJson(...confirm, out["plan_hash"]);
    expect(done.code).toBe(0);
    expect(done.out["kept_originals"].map(({ path }: { path: string }) => path)).toEqual([A, B]);
    expect([goes.some(held), ...[A, B].map((rel) => existsSync(join(lane.vault, rel)))]).toEqual([
      false,
      true,
      true,
    ]);
  });

  test("a confirmation without the hash, or with that of another set, is refused by name", async () => {
    const { goes } = filled(mode);
    const { out } = await forgetJson(FOLDER, "--folder");
    const without = await forget(FOLDER, "--folder", "--confirm");
    expect(without.returncode).not.toBe(0);
    expect(without.stderr).toContain("--expect-hash");
    const late = signal("tard", B);
    const changed = await forget(
      FOLDER,
      "--folder",
      "--confirm",
      "--expect-hash",
      out["plan_hash"],
    );
    expect(changed.returncode).toBe(1);
    expect(changed.stderr).toContain("what would be removed is not what that preview showed");
    expect([...goes, late].every(held)).toBe(true);
  });
});

test("a hash without a folder, and what is no folder of sources, is refused", async () => {
  const { goes } = filled("store");
  const hash = await forget(A, "--confirm", "--expect-hash", "0".repeat(64));
  expect(hash.returncode).not.toBe(0);
  expect(hash.stderr).toContain("--folder");
  for (const [folder, reason] of [
    [".", "it is the vault itself"],
    ["Brain", "is the brain itself"],
    ["../ailleurs", "it lies outside the vault"],
    [A, "it is a file"],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- one command at a time.
    const said = await forget(folder, "--folder");
    expect([folder, said.returncode]).toEqual([folder, 1]);
    expect(said.stderr).toContain(reason);
  }
  expect(goes.every(held)).toBe(true);
});

test.skipIf(CHMOD_CANNOT_DENY)(
  "a partition that cannot be read is named and nothing is confirmed",
  async () => {
    const { goes } = filled("store");
    const { out } = await forgetJson(FOLDER, "--folder");
    const events = join(lane.env.storeRoot, "shared", "events");
    const shards = readdirSync(events, { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".jsonl"))
      .map((name) => join(events, name));
    for (const shard of shards) chmodSync(shard, 0o000);
    undo.push(() => {
      for (const shard of shards) chmodSync(shard, 0o644);
    });
    const preview = await forget(FOLDER, "--folder");
    expect(preview.stderr).toMatch(/could not read shared\/\S+/);
    expect(preview.stdout).toContain("cannot be confirmed");
    expect(preview.stdout).not.toContain("--expect-hash");
    const done = await forget(FOLDER, "--folder", "--confirm", "--expect-hash", out["plan_hash"]);
    expect(done.returncode).toBe(1);
    expect(done.stderr).toMatch(/could not read shared\/\S+/);
    for (const step of undo.splice(0)) step();
    expect(goes.every(held)).toBe(true);
  },
);

test("the tool takes one source and no folder", async () => {
  const { goes } = filled("store");
  const tool = INGEST_TOOLS.find(({ name }) => name === "brain_delete_by_source")!;
  const schema = tool.inputSchema as {
    properties: Record<string, unknown>;
    additionalProperties?: boolean;
  };
  expect(Object.keys(schema.properties).filter((name) => /folder|hash/u.test(name))).toEqual([]);
  expect(schema.additionalProperties).toBe(false);
  const server = new MCPServer({ vault: lane.vault, configPath: lane.env.configPath });
  const args = { source_file: FOLDER, confirm: true };
  await server.callTool(tool.name, args);
  await server.callTool(tool.name, { ...args, folder: true }).catch(() => {});
  expect(goes.every(held)).toBe(true);
});
