/**
 * The seven leaves of the `decision-model` command group in process
 * through `runCli`, against fixtures captured on the base, with the
 * temporary root and present-time values normalised by one local
 * normaliser. Also shows the handler reaches the door only through its
 * literal dynamic import.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);
const FIXTURE = join(import.meta.dir, "..", "fixtures", "decision-model", "cli", "leaves.json");
const WRITE = process.env["O2B_WRITE_DM_CLI_FIXTURES"] === "1";

interface LeafFixture {
  readonly stdout: string;
  readonly stderr: string;
  readonly returncode: number;
}

const LEAVES: Readonly<Record<string, (vault: string, configPath: string) => string[]>> = {
  check: (_v, c) => ["decision-model", "check", "--config", c, "--vault", _v],
  report: (_v, c) => ["decision-model", "report", "--config", c, "--vault", _v],
  "eval run": (_v, c) => [
    "decision-model",
    "eval",
    "run",
    "--use",
    "rerank",
    "--config",
    c,
    "--vault",
    _v,
  ],
  "eval list": (_v, c) => ["decision-model", "eval", "list", "--config", c, "--vault", _v],
  "thresholds fit": (_v, c) => [
    "decision-model",
    "thresholds",
    "fit",
    "--use",
    "rerank",
    "--config",
    c,
    "--vault",
    _v,
  ],
  "thresholds list": (_v, c) => ["decision-model", "thresholds", "list", "--config", c],
  "thresholds set": (_v, c) => [
    "decision-model",
    "thresholds",
    "set",
    "--model",
    "fake-model",
    "--use",
    "rerank",
    "--value",
    "0.5",
    "--config",
    c,
  ],
};

function runLeaf(
  name: string,
  argsOf: (vault: string, configPath: string) => string[],
): LeafFixture {
  const root = mkdtempSync(join(tmpdir(), "o2b-dm-cli-leaf-"));
  try {
    const vault = join(root, "vault");
    mkdirSync(join(vault, "Brain"), { recursive: true });
    const configPath = join(root, "config.yaml");
    writeFileSync(configPath, `vault: ${vault}\nagent_name: tester\n`, "utf8");
    const args = argsOf(vault, configPath);
    return { name, args, run: null } as never;
  } finally {
    // run synchronously in the caller before cleanup
  }
}

async function capture(name: string): Promise<LeafFixture> {
  const root = mkdtempSync(join(tmpdir(), "o2b-dm-cli-leaf-"));
  try {
    const vault = join(root, "vault");
    mkdirSync(join(vault, "Brain"), { recursive: true });
    const configPath = join(root, "config.yaml");
    writeFileSync(configPath, `vault: ${vault}\nagent_name: tester\n`, "utf8");
    const args = LEAVES[name]!(vault, configPath);
    const result = await runCli(args, { env: { OPEN_SECOND_BRAIN_CONFIG: configPath } });
    const normal = (text: string): string => text.replaceAll(root, "<root>");
    return {
      stdout: normal(result.stdout),
      stderr: normal(result.stderr),
      returncode: result.returncode,
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("the decision-model command leaves", () => {
  test("output of the seven leaves", async () => {
    const expected = WRITE
      ? ({} as Record<string, LeafFixture>)
      : (JSON.parse(readFileSync(FIXTURE, "utf8")) as Record<string, LeafFixture>);
    for (const name of Object.keys(LEAVES)) {
      const got = await capture(name);
      if (WRITE) expected[name] = got;
      else {
        const want = expected[name]!;
        expect(want).toBeDefined();
        expect([name, got]).toEqual([name, want]);
      }
    }
    if (WRITE) {
      mkdirSync(join(FIXTURE, ".."), { recursive: true });
      writeFileSync(FIXTURE, `${JSON.stringify(expected, null, 2)}\n`, "utf8");
    }
  });

  test("the handler reaches the door through its one literal dynamic import", () => {
    const source = readFileSync(
      join(import.meta.dir, "..", "..", "src", "cli", "decision-model.ts"),
      "utf8",
    );
    expect(source).toContain('await import("../core/decision-model/index.ts")');
    expect(source).toContain('await import("../core/brain/secrets/index.ts")');
    expect(source.match(/await import\("\.\.\/core\/decision-model\/index\.ts"\)/g)).toHaveLength(
      1,
    );
    expect(source).not.toMatch(/from "\.\.\/core\/decision-model\/(?!index\.ts)/);
    // Only whole type statements name the module statically: a value or
    // side-effect import of the door would load it with the dispatcher.
    expect(source).not.toMatch(
      /\bimport\s+(?!type\b)(?:[^;]*?\sfrom\s+)?"\.\.\/core\/decision-model\/[^"]+"/,
    );
  });
});
