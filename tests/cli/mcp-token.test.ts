/**
 * `o2b mcp token` sub-dispatcher (write-side-trust, Task 14).
 *
 * mint | rotate | revoke | list over the named per-agent store. The
 * material of a mint or rotation is printed exactly once with a
 * shown-once notice; `list` prints metadata only (names, agents,
 * statuses, non-secret prefixes) and can never be talked into printing
 * material, because the store does not hold it. Every credential-shaped
 * literal here is assembled by `fakeCredential`.
 */

import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runCli } from "../helpers/run-cli.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { plantAgentToken } from "../helpers/mcp-tokens.ts";
import { listAgentTokens, resolveAgentForToken } from "../../src/core/brain/secrets/token-store.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { defaultConfigPath } from "../../src/core/config.ts";

// Tests here spawn processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-mcp-token-"));
  // The legacy layout: the custody audit is read from `Brain/log/` (a bare
  // vault is store-only).
  mkdirSync(join(vault, "Brain"), { recursive: true });
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

/** The verb comes straight after `token`; flags follow it. */
function tokenArgs(extra: ReadonlyArray<string>): string[] {
  return ["mcp", "token", ...extra, "--vault", vault];
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/** The single o2bt-shaped line a mint or rotate prints, trimmed. */
function printedMaterial(stdout: string): string {
  const start = stdout.indexOf("o2bt_");
  expect(start).toBeGreaterThanOrEqual(0);
  return stdout.slice(start, stdout.indexOf("\n", start)).trim();
}

function custodyAuditRows(): Array<Record<string, any>> {
  const dir = join(vault, "Brain", "log", "secret-custody");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) =>
    readFileSync(join(dir, f), "utf8")
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as Record<string, any>),
  );
}

describe("o2b mcp token mint", () => {
  test("prints the material exactly once with the shown-once notice and stores only the hash", async () => {
    const r = await runCli(tokenArgs(["mint", "--agent", "bob"]));
    expect(r.returncode).toBe(0);
    expect(r.stdout).toContain("mcp_token_bob");
    expect(r.stdout).toContain("shown exactly once");
    // The identity boundary: the material authenticates hand-configured
    // HTTP clients; a stdio server presents no token.
    expect(r.stdout).toContain("config-derived identity");

    const tokenMaterial = printedMaterial(r.stdout);
    expect(countOccurrences(r.stdout, tokenMaterial)).toBe(1);
    expect(r.stderr).not.toContain(tokenMaterial);

    const store = listAgentTokens(vault, defaultConfigPath(), restrictToOwner);
    expect(store).toHaveLength(1);
    expect(store[0]!.name).toBe("mcp_token_bob");
    expect(store[0]!.agent).toBe("bob");
    expect(store[0]!.status).toBe("active");
    expect(
      resolveAgentForToken(vault, tokenMaterial, defaultConfigPath(), restrictToOwner, Date.now),
    ).toEqual({
      agent: "bob",
      name: "mcp_token_bob",
      mayWrite: true,
    });
    // The audit records the mint with no values.
    const rows = custodyAuditRows().filter((row) => row["action"] === "mcp_token_minted");
    expect(rows).toHaveLength(1);
  });

  test("derives the name from the agent slug", async () => {
    const r = await runCli(tokenArgs(["mint", "--agent", "grok"]));
    expect(r.returncode).toBe(0);
    expect(r.stdout).toContain("mcp_token_grok");
    expect(listAgentTokens(vault, defaultConfigPath(), restrictToOwner).map((t) => t.name)).toEqual(
      ["mcp_token_grok"],
    );
  });

  test("an explicit --name that breaks the grammar is a usage refusal", async () => {
    const r = await runCli(tokenArgs(["mint", "--agent", "bob", "--name", "mcp_token_Bob"]));
    expect(r.returncode).toBe(2);
    expect(r.stderr).toContain("mcp_token_");
  });

  test("minting over a live name refuses and names rotate", async () => {
    const first = await runCli(tokenArgs(["mint", "--agent", "bob"]));
    expect(first.returncode).toBe(0);
    const second = await runCli(tokenArgs(["mint", "--agent", "bob"]));
    expect(second.returncode).toBe(1);
    expect(second.stderr).toContain("rotate");
  });

  test("a missing --agent is a usage refusal", async () => {
    const r = await runCli(tokenArgs(["mint"]));
    expect(r.returncode).toBe(2);
  });

  test("a placeholder agent name is a usage refusal with the reason bootstrap gives", async () => {
    const r = await runCli(tokenArgs(["mint", "--agent", "codex"]));
    expect(r.returncode).toBe(2);
    expect(r.stderr).toContain(
      'minting mcp_token_codex requires a real agent identity: "codex" is a placeholder name ' +
        "the identity layer treats as absent. Re-run with --agent <name>.",
    );
    // Nothing was minted: no material on stdout, no record, no audit row.
    expect(r.stdout).not.toContain("o2bt_");
    expect(listAgentTokens(vault, defaultConfigPath(), restrictToOwner)).toEqual([]);
    expect(custodyAuditRows()).toEqual([]);
  });
});

describe("o2b mcp token rotate", () => {
  test("replaces the material under the same name; the previous material stays live through the grace window named in the output", async () => {
    const first = await runCli(tokenArgs(["mint", "--agent", "bob"]));
    const oldMaterial = printedMaterial(first.stdout);
    const before = listAgentTokens(vault, defaultConfigPath(), restrictToOwner)[0]!;

    const second = await runCli(tokenArgs(["rotate", "--name", "mcp_token_bob"]));
    expect(second.returncode).toBe(0);
    const newMaterial = printedMaterial(second.stdout);
    expect(newMaterial).not.toBe(oldMaterial);
    expect(countOccurrences(second.stdout, newMaterial)).toBe(1);
    expect(second.stdout).toContain("shown exactly once");
    // The rotation output names the placement window, so an operator
    // holding the old material knows it keeps working briefly.
    expect(second.stdout).toContain("keeps authenticating");
    expect(second.stdout).toContain("minutes");

    const after = listAgentTokens(vault, defaultConfigPath(), restrictToOwner)[0]!;
    expect(after.name).toBe("mcp_token_bob");
    expect(after.token_hash).not.toBe(before.token_hash);
    expect(after.rotated_at).toBeDefined();
    // Placement grace: the old material still authenticates right after
    // the rotation (the store suite walks its expiry with an injected
    // clock); the new one authenticates beside it.
    expect(
      resolveAgentForToken(vault, oldMaterial, defaultConfigPath(), restrictToOwner, Date.now),
    ).toEqual({
      agent: "bob",
      name: "mcp_token_bob",
      mayWrite: true,
    });
    expect(
      resolveAgentForToken(vault, newMaterial, defaultConfigPath(), restrictToOwner, Date.now),
    ).toEqual({
      agent: "bob",
      name: "mcp_token_bob",
      mayWrite: true,
    });

    const rows = custodyAuditRows().filter((row) => row["action"] === "mcp_token_rotated");
    expect(rows).toHaveLength(1);
    expect(rows[0]!["details"]["replaced"]).toBe(true);
  });

  test("rotating an unknown name is a runtime error; a missing --name is usage", async () => {
    const unknown = await runCli(tokenArgs(["rotate", "--name", "mcp_token_nobody"]));
    expect(unknown.returncode).toBe(1);
    const noName = await runCli(tokenArgs(["rotate"]));
    expect(noName.returncode).toBe(2);
  });
});

describe("o2b mcp token revoke", () => {
  test("stops the material; a second revoke refuses", async () => {
    const minted = await runCli(tokenArgs(["mint", "--agent", "bob"]));
    const tokenMaterial = printedMaterial(minted.stdout);

    const revoked = await runCli(tokenArgs(["revoke", "--name", "mcp_token_bob"]));
    expect(revoked.returncode).toBe(0);
    expect(revoked.stdout).toContain("revoked");
    expect(
      resolveAgentForToken(vault, tokenMaterial, defaultConfigPath(), restrictToOwner, Date.now),
    ).toBeNull();

    const again = await runCli(tokenArgs(["revoke", "--name", "mcp_token_bob"]));
    expect(again.returncode).toBe(1);
  });
});

describe("o2b mcp token list", () => {
  test("shows every record sorted, with prefixes, and never the material", async () => {
    const bob = await runCli(tokenArgs(["mint", "--agent", "bob"]));
    const bobMaterial = printedMaterial(bob.stdout);
    const aider = await runCli(tokenArgs(["mint", "--agent", "aider"]));
    const aiderMaterial = printedMaterial(aider.stdout);

    const r = await runCli(tokenArgs(["list"]));
    expect(r.returncode).toBe(0);
    const bobAt = r.stdout.indexOf("mcp_token_bob");
    const aiderAt = r.stdout.indexOf("mcp_token_aider");
    expect(bobAt).toBeGreaterThanOrEqual(0);
    expect(aiderAt).toBeGreaterThanOrEqual(0);
    expect(aiderAt).toBeLessThan(bobAt);
    expect(r.stdout).toContain("active");
    expect(r.stdout).toContain("o2bt_"); // the non-secret prefixes
    expect(r.stdout).not.toContain(bobMaterial);
    expect(r.stdout).not.toContain(aiderMaterial);
  });

  test("flags a token minted under a placeholder agent name, and only that one", async () => {
    plantAgentToken(vault, "mcp_token_bob", "bob");
    plantAgentToken(vault, "mcp_token_codex", "codex");
    const r = await runCli(tokenArgs(["list"]));
    expect(r.returncode).toBe(0);
    const lines = r.stdout.split("\n");
    // The flag sits under the row it is about: the row of the token under
    // a real name is followed by the other row or by nothing.
    const codexRow = lines.findIndex((line) => line.includes("mcp_token_codex"));
    const bobRow = lines.findIndex((line) => line.includes("mcp_token_bob"));
    expect(codexRow).toBeGreaterThanOrEqual(0);
    expect(bobRow).toBeGreaterThanOrEqual(0);
    expect(lines[codexRow + 1]).toContain("placeholder agent name");
    expect(lines[codexRow + 1]).toContain("revoke");
    expect(lines[bobRow + 1]).not.toContain("placeholder");
  });

  test("an empty store answers with zero records", async () => {
    const r = await runCli(tokenArgs(["list"]));
    expect(r.returncode).toBe(0);
    expect(r.stdout).toContain("no tokens");
  });
});

describe("o2b mcp token dispatch", () => {
  test("a missing or unknown verb is a usage refusal naming the five verbs", async () => {
    const bare = await runCli(["mcp", "token"]);
    const unknown = await runCli(tokenArgs(["frobnicate"]));
    for (const refused of [bare, unknown]) {
      expect(refused.returncode).toBe(2);
      for (const verb of ["mint", "limit", "rotate", "revoke", "list"]) {
        expect(refused.stderr).toContain(verb);
      }
    }
    expect(bare.stderr).toContain("requires a verb");
    expect(unknown.stderr).toContain("frobnicate");
  });

  test("an unconfigured vault is the named usage refusal", async () => {
    const r = await runCli(["mcp", "token", "mint", "--agent", "bob"]);
    expect(r.returncode).toBe(2);
    expect(r.stderr).toContain("vault not configured");
  });

  test("an unresolvable presented material still answers null after all of the above", () => {
    expect(
      resolveAgentForToken(
        vault,
        fakeCredential("o2bt_", "absent-material-value"),
        defaultConfigPath(),
        restrictToOwner,
        Date.now,
      ),
    ).toBeNull();
  });
});
