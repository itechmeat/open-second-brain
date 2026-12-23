/**
 * What an install promises about the files of a host, for every adapter
 * that writes them itself. The remaining promises are held elsewhere and
 * are not repeated here:
 *
 * - a frozen vault stops an apply and an uninstall before the first host
 *   write: `tests/core/install/adapters/frozen-vault.test.ts`;
 * - a plan shows no secret of another server:
 *   `tests/core/install/adapters/json-mcp-smoke.test.ts`;
 * - text outside the managed block is kept:
 *   `tests/core/install/managed-block.test.ts` and
 *   `tests/core/install/instruction-block.test.ts`;
 * - the adapters that may start the tool of their host:
 *   `tests/core/install/adapters/codex.test.ts` and `copilot-cli.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { JsonMergeError } from "../../src/core/install/json-merge.ts";
import { manifestPath } from "../../src/core/install/manifest.ts";
import {
  FILE_ADAPTERS,
  hostRun,
  install,
  quietOpts,
  seedHome,
  treeOf,
  USER_CONFIG,
  type HostRun,
} from "../helpers/host-install-fixture.ts";

let root: string;
let run: HostRun;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-install-promise-"));
  run = hostRun(root);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/**
 * A text that does not parse, for each host whose file is not judged: the
 * parsers of this program refuse files these hosts load, so a refusal of
 * theirs proves nothing. Every other host with a file of the user's is
 * JSON, and there a text that does not parse is refused.
 */
const UNJUDGED: Readonly<Record<string, string>> = {
  aider: 'model: "small\n',
  grok: "[cli\ninstaller = 1\n",
};

/** The tree with the time of each install record taken out. */
function withoutTimes(tree: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(tree).map(([path, text]) => [
      path,
      text.replace(/"applied_at": "[^"]*"/g, '"applied_at": ""'),
    ]),
  );
}

describe("what the install adapters promise", () => {
  test("the walk covers the adapters that write files, and every host file has a user's version", () => {
    const targets = FILE_ADAPTERS.map((adapter) => adapter.target as string);
    expect(targets.toSorted()).toEqual([...Object.keys(USER_CONFIG), "generic", "pi"].toSorted());
  });

  for (const adapter of FILE_ADAPTERS) {
    test(`${adapter.target}: a second apply leaves every host file as it was`, () => {
      const user = USER_CONFIG[adapter.target];
      if (user !== undefined) seedHome(run, user.path, user.text);
      install(adapter, run);
      const home = treeOf(run.home);
      const vault = treeOf(run.vault);
      install(adapter, run, new Date("2026-05-21T12:00:00.000Z"));
      expect(treeOf(run.home)).toEqual(home);
      // The record in the vault may take the time of the second run.
      expect(withoutTimes(treeOf(run.vault))).toEqual(withoutTimes(vault));
    });

    test(`${adapter.target}: a detection, a plan and a check write nothing`, () => {
      const look = (): void => {
        const before = treeOf(root);
        adapter.detect(run.env);
        adapter.plan(run.payload, run.env);
        adapter.verify(run.env);
        expect(treeOf(root)).toEqual(before);
      };
      look();
      install(adapter, run);
      look();
    });
  }

  for (const adapter of FILE_ADAPTERS) {
    const user = USER_CONFIG[adapter.target];
    if (user === undefined) continue;

    test(`${adapter.target}: the user's own entries survive an apply and an uninstall`, () => {
      const file = seedHome(run, user.path, user.text);
      const own = (): unknown =>
        user.path.endsWith(".json")
          ? ownEntries(JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>)
          : readFileSync(file, "utf8").startsWith(user.text);
      const before = own();
      install(adapter, run);
      expect(readFileSync(file, "utf8")).not.toBe(user.text);
      expect(own()).toEqual(before);
      adapter.uninstall(run.env, quietOpts());
      expect(own()).toEqual(before);
      expect(readFileSync(file, "utf8")).not.toContain("open-second-brain");
    });

    const unread = UNJUDGED[adapter.target];
    if (unread !== undefined) {
      test(`${adapter.target}: a configuration that does not parse is kept, and given back by the uninstall`, () => {
        const file = seedHome(run, user.path, unread);
        install(adapter, run);
        const installed = readFileSync(file, "utf8");
        expect(installed.startsWith(unread)).toBe(true);
        expect(installed.length).toBeGreaterThan(unread.length);
        adapter.uninstall(run.env, quietOpts());
        expect(readFileSync(file, "utf8")).toBe(unread);
      });
      continue;
    }

    test(`${adapter.target}: a configuration that does not parse is refused and kept`, () => {
      const broken = '{ "mcpServers": { broken\n';
      const file = seedHome(run, user.path, broken);
      const before = treeOf(run.home);
      expect(() => install(adapter, run)).toThrow(JsonMergeError);
      expect(readFileSync(file, "utf8")).toBe(broken);
      expect(treeOf(run.home)).toEqual(before);
      expect(existsSync(manifestPath(run.vault))).toBe(false);
    });
  }
});

/** The unrelated key and the other server of a host's JSON configuration. */
function ownEntries(config: Record<string, unknown>): unknown {
  const block = (config["mcpServers"] ?? config["mcp"]) as Record<string, unknown>;
  return [config["theme"], block["other"]];
}
