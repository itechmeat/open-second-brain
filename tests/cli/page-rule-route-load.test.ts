/**
 * Two commands that ask whether a page is private load no file for a question
 * they do not ask: the architect judges the digest of a repository without the
 * git state, and a label suggestion opens the page rule only when a note is
 * about to be sent.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { DEFAULT_BRAIN_CONFIG_YAML } from "../../src/core/brain/config-template.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { traceCliRoute } from "../helpers/route-load-trace.ts";
import { makeTestVault, type TestVault } from "../helpers/test-vault.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let made: TestVault;
beforeAll(() => {
  made = makeTestVault("o2b-page-rule-load-");
  for (const dir of ["inbox/processed", "preferences", "retired", "log"]) {
    mkdirSync(join(made.vault, "Brain", dir), { recursive: true });
  }
  writeFileSync(join(made.vault, "Brain", "_brain.yaml"), DEFAULT_BRAIN_CONFIG_YAML);
  writeFileSync(join(made.vault, "a.md"), "# a\n");
});
afterAll(() => made.cleanup());

const ROUTES: ReadonlyArray<{
  readonly args: ReadonlyArray<string>;
  readonly pin: number;
  readonly without: string;
}> = [
  { args: ["architect", "."], pin: 303, without: "src/core/project-history/git/store.ts" },
  { args: ["label", "a.md", "--suggest"], pin: 324, without: "src/core/sources/reach-view.ts" },
];

test.each(ROUTES.map((route) => [route.args.join(" "), route] as const))(
  "brain %s",
  (_name, { args, pin, without }) => {
    const env = {
      OPEN_SECOND_BRAIN_CONFIG: made.configPath,
      HOME: join(made.vault, ".."),
      PATH: process.env["PATH"] ?? "",
    };
    const route = traceCliRoute(["brain", ...args], env, made.vault, "2026-12-24T10:00:00Z");
    expect(route.files.some((file) => file.endsWith("src/core/paths/privacy-markers.ts"))).toBe(
      true,
    );
    expect(route.files.filter((file) => file.endsWith(without))).toEqual([]);
    expect(route.files.length).toBeLessThanOrEqual(pin);
  },
);
