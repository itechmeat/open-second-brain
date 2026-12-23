/**
 * What a fault beside the work may cost. The reads of the quote check's
 * settings serve only the ledger of an injection, so a session start that
 * cannot put them together delivers what it would deliver without splitting,
 * cut to the host's ceiling where it is longer. The render of the pages goes
 * with a content repair, so pages that cannot be loaded or rendered let the
 * repairs go on; an operation the check of the pass misses stops the command
 * by name before the first write.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { HOST_CONTEXT_CEILING_CHARS } from "../../hooks/lib/host-context-ceiling.ts";
import { hookStateFilePath } from "../../hooks/lib/session-state.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { fixture as leakedSamples } from "../core/repairs/fixtures/leaked-test-samples.ts";
import { repairRecords, treeBytes } from "../core/repairs/helpers.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { writeEditPreload } from "../helpers/edit-preload.ts";
import { homeEnv } from "../helpers/platform.ts";
import { waitForSelfHealChildren } from "../helpers/self-heal-children.ts";
import { makeTestStore, type TestStore } from "../helpers/test-store.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const HOOK = resolve(import.meta.dir, "../../hooks/active-inject.ts");
const CLI = resolve(import.meta.dir, "../../src/cli/main.ts");

let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-load-failures-"));
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

interface Outcome {
  readonly exit: number;
  readonly stdout: string;
  readonly stderr: string;
}

async function run(
  argv: ReadonlyArray<string>,
  preloads: ReadonlyArray<string>,
  env: Record<string, string | undefined>,
  stdin = "",
): Promise<Outcome> {
  const proc = Bun.spawn(["bun", ...preloads.flatMap((path) => ["--preload", path]), ...argv], {
    stdin: new Blob([stdin]),
    stdout: "pipe",
    stderr: "pipe",
    env,
  });
  const [stdout, stderr, exit] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exit, stdout, stderr };
}

describe("a session start that cannot put the reads of the quote check together", () => {
  const SESSION = "load-failure-session";
  const RULES = Array.from({ length: 150 }, (_, i) => `- Standing rule ${i} `.padEnd(99, "r"));
  let vault: string;

  beforeEach(() => {
    vault = join(tmp, "vault");
    mkdirSync(join(vault, "Brain"), { recursive: true });
    writeFileSync(join(vault, "Brain", "standing-rules.md"), `${RULES.join("\n")}\n`);
    writeFileSync(
      join(vault, "Brain", "_brain.yaml"),
      "schema_version: 1\nactive:\n  standing_rules_max_chars: 20000\n",
    );
  });

  afterEach(async () => {
    await waitForSelfHealChildren(vault);
  });

  const start = (preloads: ReadonlyArray<string>, parts: "true" | "false"): Promise<Outcome> =>
    run(
      [HOOK],
      preloads,
      {
        PATH: process.env["PATH"],
        ...homeEnv(join(tmp, "home")),
        OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
        OPEN_SECOND_BRAIN_REGROUND_PARTS_ENABLED: parts,
        VAULT_DIR: vault,
      },
      JSON.stringify({
        hook_event_name: "SessionStart",
        source: "startup",
        session_id: SESSION,
        transcript_path: `/home/u/.claude/projects/p/${SESSION}.jsonl`,
      }),
    );
  const contextOf = ({ stdout }: Outcome): string =>
    JSON.parse(stdout).hookSpecificOutput.additionalContext as string;
  const ledger = (): boolean => existsSync(hookStateFilePath(vault, SESSION));

  test("the unsplit injection goes out, no ledger entry is written, and the fault is named", async () => {
    const failing = writeEditPreload(
      join(tmp, "reads.ts"),
      "hooks/lib/hook-vault.ts",
      `return openPolicy({ vault: null, configPath: "unused" }).groups("settingReads");`,
      `void openPolicy; throw new Error("the settings could not be loaded");`,
    );
    const failed = await start([failing], "false");
    expect(ledger()).toBe(false);
    // A payload that would be split goes out unsplit: nothing holds its later parts.
    // Above the host's ceiling it is cut there, as any unsplit payload is.
    const unsplit = await start([failing], "true");
    expect(ledger()).toBe(false);
    for (const { exit, stderr } of [failed, unsplit]) {
      expect(exit).toBe(0);
      expect(stderr).toBe(
        "open-second-brain: injection ledger: the settings could not be loaded\n",
      );
    }

    const plain = await start([], "false");
    expect(plain).toMatchObject({ exit: 0, stderr: "" });
    expect(ledger()).toBe(true);
    expect(contextOf(plain)).toContain("Standing rule 0");
    expect(contextOf(plain).length).toBeLessThanOrEqual(HOST_CONTEXT_CEILING_CHARS);
    expect(contextOf(plain)).not.toContain(`Standing rule ${RULES.length - 1} `);
    expect(contextOf(plain)).toContain("truncated");
    expect(contextOf(failed)).toBe(contextOf(plain));
    expect(contextOf(unsplit)).toBe(contextOf(plain));
    // The control of the split: with the settings loaded the same payload is one part of several.
    expect(contextOf(await start([], "true"))).not.toBe(contextOf(plain));
  });
});

describe("a content repair whose pages cannot be rendered", () => {
  const DEVICE = "dev-a";
  let ts: TestStore;

  beforeEach(() => {
    ts = makeTestStore("o2b-load-failures-store-");
    leakedSamples.seed(openStore({ root: ts.root, device: DEVICE }));
    writeFileSync(join(tmp, "config.yaml"), "agent_name: tester\n");
  });

  afterEach(() => {
    ts.cleanup();
  });

  const repair = (preload: string, flags: ReadonlyArray<string>): Promise<Outcome> =>
    run([CLI, "brain", "repair", "run", ...flags], [preload], {
      ...process.env,
      ...homeEnv(join(tmp, "home")),
      OPEN_SECOND_BRAIN_CONFIG: join(tmp, "config.yaml"),
      O2B_DEVICE_ID: DEVICE,
      O2B_REPAIRS_OFF: "none",
    });
  const repaired = (): number => repairRecords(openStore({ root: ts.root, device: DEVICE })).length;

  const LEFT_OUT = [
    {
      name: "the loader of the board page",
      file: "src/core/maintenance/pulse-operations.ts",
      from: "const { root } = resolveConfiguredStoreRoot(configPath);",
      to:
        `throw new MissingOperationError("the board page requires the operation example");` +
        "const { root } = resolveConfiguredStoreRoot(configPath);",
      says: "the board page requires the operation example",
    },
    {
      name: "the render itself",
      file: "src/cli/brain/verbs/repair.ts",
      from: "steps: await viewSteps(),",
      to: "steps: { ...(await viewSteps()), collectGarbage: undefined } as never,",
      says: "collectGarbage",
    },
  ];
  for (const flags of [[], ["--worker"]]) {
    const form = ["run", ...flags].join(" ");
    for (const { name, file, from, to, says } of LEFT_OUT) {
      test(`${form}: an operation left out of ${name} stops it by name before the first write`, async () => {
        const before = treeBytes(ts.root);
        const outcome = await repair(writeEditPreload(join(tmp, "e.ts"), file, from, to), flags);
        expect(outcome.exit).not.toBe(0);
        expect(outcome.stderr).toContain(says);
        expect(treeBytes(ts.root)).toEqual(before);
      });
    }

    test(`${form}: any other failure of the page is named and the repairs go on`, async () => {
      expect(repaired()).toBe(0);
      const outcome = await repair(
        writeEditPreload(
          join(tmp, "e.ts"),
          "src/cli/brain/verbs/repair.ts",
          "board: await viewRenderBoard(),",
          `board: await Promise.reject(new Error("the door could not be loaded")),`,
        ),
        flags,
      );
      expect(outcome).toMatchObject({
        exit: 0,
        stderr: "the human view could not be rendered: the door could not be loaded\n",
      });
      expect(repaired()).toBeGreaterThan(0);
    });

    for (const kind of ["Error", "MissingOperationError"] as const) {
      test(`${form}: ${kind} inside a render is named and the repairs go on`, async () => {
        const outcome = await repair(
          writeEditPreload(
            join(tmp, "e.ts"),
            "src/cli/brain/verbs/repair.ts",
            "steps: await viewSteps(),",
            `steps: { ...(await viewSteps()), importLateWrites: () => {
              throw new ${kind}("the late writes could not be read");
            } },`,
          ),
          flags,
        );
        expect(outcome.exit).toBe(0);
        // Once for the render before the repairs, once for the one after them.
        expect(outcome.stderr).toBe(
          "the human view could not be rendered: the late writes could not be read\n".repeat(2),
        );
        expect(repaired()).toBeGreaterThan(0);
      });
    }
  }
});
