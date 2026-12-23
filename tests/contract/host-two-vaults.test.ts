/**
 * Two vaults, two homes and two configurations in one process: an install
 * for one never reads or writes the other, and the configuration the run
 * was given decides, whatever the environment of the process names.
 * Every adapter that writes its files itself is walked.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { TOOL_PROFILE_FLAG, writtenToolProfile } from "../../src/core/install/payload-host.ts";
import { readManifest } from "../../src/core/install/manifest.ts";
import {
  FILE_ADAPTERS,
  hostRun,
  install,
  quietOpts,
  treeOf,
  type HostRun,
} from "../helpers/host-install-fixture.ts";

let base: string;
let first: HostRun;
let second: HostRun;
const NAMED = ["VAULT_DIR", "OPEN_SECOND_BRAIN_CONFIG", "OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE"];
const saved = new Map<string, string | undefined>();

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), "o2b-host-two-"));
  first = hostRun(join(base, "first"), ["mcp_tool_profile: recall"]);
  second = hostRun(join(base, "second"), ["mcp_tool_profile: minimal"]);
  for (const name of NAMED) saved.set(name, process.env[name]);
});

afterEach(() => {
  for (const [name, value] of saved) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(base, { recursive: true, force: true });
});

/** The tool profiles the files of `run` name, read as the value after the flag. */
function profilesOf(run: HostRun): string[] {
  const value = new RegExp(`${TOOL_PROFILE_FLAG}[^a-z]+([a-z]+)`, "g");
  const text = treeOfRun(run).flatMap(Object.values).join("\n");
  return [...new Set([...text.matchAll(value)].map((match) => match[1]!))];
}

const treeOfRun = (run: HostRun): Record<string, string>[] => [treeOf(run.home), treeOf(run.vault)];

describe("two brains in one process", () => {
  for (const adapter of FILE_ADAPTERS) {
    test(`${adapter.target}: an install and an uninstall of one leave the other as it was`, () => {
      install(adapter, first);
      const kept = treeOfRun(first);
      const status = adapter.verify(first.env).status;
      install(adapter, second);
      expect(treeOfRun(first)).toEqual(kept);
      expect(adapter.verify(first.env).status).toBe(status);
      if (writtenToolProfile(adapter.target, second.env) !== null) {
        expect([profilesOf(first), profilesOf(second)]).toEqual([["recall"], ["minimal"]]);
      }
      adapter.uninstall(second.env, quietOpts());
      expect(treeOfRun(first)).toEqual(kept);
      expect(Object.keys(readManifest(first.vault).installs)).toEqual([adapter.target]);
      expect(Object.keys(readManifest(second.vault).installs)).toEqual([]);
    });

    test(`${adapter.target}: the configuration of the run decides, not the one the process names`, () => {
      process.env["VAULT_DIR"] = second.vault;
      process.env["OPEN_SECOND_BRAIN_CONFIG"] = join(base, "second", "config.yaml");
      process.env["OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE"] = "minimal";
      // Built now, with the variables a command started in this process inherits.
      const inherited = Object.fromEntries(NAMED.map((name) => [name, process.env[name]!]));
      first = hostRun(join(base, "first"), ["mcp_tool_profile: recall"], inherited);
      const other = treeOf(join(base, "second"));
      install(adapter, first);
      // One separator, however often a file format or the text of the tree escapes it.
      const slashed = (text: string): string => text.replace(/\\+/g, "/");
      const written = slashed(JSON.stringify(treeOfRun(first)));
      // The generic target writes no path of the run; every other one names its own.
      if (adapter.target !== "generic") expect(written).toContain(slashed(join(base, "first")));
      expect(written).not.toContain(slashed(join(base, "second")));
      expect(treeOf(join(base, "second"))).toEqual(other);
      // An adapter that writes a tool profile writes the one of its own run.
      const profile = writtenToolProfile(adapter.target, first.env);
      expect(profile?.value ?? "recall").toBe("recall");
      expect(profilesOf(first)).toEqual(profile === null ? [] : ["recall"]);
    });
  }
});
