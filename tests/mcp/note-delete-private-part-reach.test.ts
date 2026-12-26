/**
 * A caller below local reach is shown a placeholder where a note holds a
 * private part. It does not delete such a note, nor a derived page with such
 * a part along with a note, and a hidden note reads as a missing one.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { atomicWriteFileSync } from "../../src/core/fs-atomic.ts";
import { openInstall } from "../../src/core/install/index.ts";
import { PRIVATE_PARTS_HELD_CODE, TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { MCPServer } from "../../src/mcp/server.ts";

const { bootstrapBrain } = await openInstall().brain();

const TOOL = "brain_note_lifecycle";
const HELD = "Notes/held.md";
const HELD_TEXT = "# Held\nopen words\n<private>zqhiddenwords</private>\n";
const OPEN = "Notes/open.md";
const SIGNAL = "Brain/inbox/sig-derived.md";
const RULE = "Brain/preferences/pref-derived.md";
/** A rule that rests on the signal alone and names the note itself. */
const RULE_TEXT =
  '---\nid: pref-derived\nkind: brain-preference\nsource:\n  - "[[Notes/open]]"\n' +
  '_evidenced_by:\n  - "[[sig-derived]]"\n---\n\nopen\n';
const signalText = (body: string): string =>
  `---\nid: sig-derived\nkind: brain-signal\nsource:\n  - "[[Notes/open]]"\n---\n\n${body}\n`;

const bases: string[] = [];
afterEach(() => {
  for (const base of bases.splice(0)) rmSync(base, { recursive: true, force: true });
});

function vaultWith(
  files: Readonly<Record<string, string>>,
  reach?: typeof TRANSPORT_REACH.local,
): { readonly vault: string; readonly call: (args: object) => Promise<string> } {
  const base = mkdtempSync(join(tmpdir(), "o2b-delete-held-"));
  bases.push(base);
  const vault = join(base, "vault");
  mkdirSync(vault, { recursive: true });
  const configPath = join(base, "config.yaml");
  atomicWriteFileSync(configPath, `vault: ${vault}\nagent_name: claude\n`);
  bootstrapBrain(vault, { configPath });
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(vault, rel)), { recursive: true });
    writeFileSync(join(vault, rel), text);
  }
  const server = new MCPServer({ vault, configPath }, reach !== undefined ? { reach } : undefined);
  const call = async (args: object): Promise<string> => {
    try {
      return `ok: ${JSON.stringify(await server.callTool(TOOL, { action: "delete", ...args }))}`;
    } catch (err) {
      const { message, data } = err as Error & { data?: { code?: string } };
      return `error: ${data?.code} ${message}`;
    }
  };
  return { vault, call };
}

describe("a delete below local reach", () => {
  test("of a note with a private part is refused, in the plan and in the write", async () => {
    const { vault, call } = vaultWith({ [HELD]: HELD_TEXT });
    const plan = await call({ path: HELD });
    expect(plan).toStartWith(`error: ${PRIVATE_PARTS_HELD_CODE}`);
    expect(plan).not.toContain("zqhiddenwords");
    expect(await call({ path: HELD, apply: true, confirm: true })).toBe(plan);
    expect(readFileSync(join(vault, HELD), "utf8")).toBe(HELD_TEXT);
  });

  test("of a note without one goes through", async () => {
    const { vault, call } = vaultWith({ [OPEN]: "open words\n" });
    expect(await call({ path: OPEN, apply: true, confirm: true })).toStartWith("ok:");
    expect(existsSync(join(vault, OPEN))).toBe(false);
  });

  test("of a hidden note reads as of a missing one", async () => {
    const hidden = vaultWith({ [HELD]: `---\nvisibility: private\n---\n${HELD_TEXT}` });
    const missing = vaultWith({});
    for (const args of [{ path: HELD }, { path: HELD, apply: true, confirm: true }]) {
      const answer = await hidden.call(args);
      expect(answer).toStartWith("error: source_missing");
      expect(answer).toBe(await missing.call(args));
    }
  });

  test("leaves a derived page with a private part, and takes one without", async () => {
    const args = { path: OPEN, apply: true, confirm: true, delete_linked: true };
    const held = vaultWith({
      [OPEN]: "open words\n",
      [SIGNAL]: signalText("open <private>zqhiddenwords</private>"),
    });
    const answer = await held.call(args);
    expect(answer).toStartWith("ok:");
    expect(answer).not.toContain("zqhiddenwords");
    expect(existsSync(join(held.vault, OPEN))).toBe(false);
    expect(existsSync(join(held.vault, SIGNAL))).toBe(true);
    const open = vaultWith({ [OPEN]: "open words\n", [SIGNAL]: signalText("open") });
    expect(await open.call(args)).toStartWith("ok:");
    expect(existsSync(join(open.vault, SIGNAL))).toBe(false);
  });

  test("leaves the rule that rests on a signal it may not delete", async () => {
    const args = { path: OPEN, apply: true, confirm: true, delete_linked: true };
    const files = (body: string) => ({
      [OPEN]: "open words\n",
      [SIGNAL]: signalText(body),
      [RULE]: RULE_TEXT,
    });
    const held = vaultWith(files("open <private>zqhiddenwords</private>"));
    expect(await held.call(args)).toStartWith("ok:");
    expect(existsSync(join(held.vault, SIGNAL))).toBe(true);
    expect(existsSync(join(held.vault, RULE))).toBe(true);
    const open = vaultWith(files("open"));
    expect(await open.call(args)).toStartWith("ok:");
    expect(existsSync(join(open.vault, RULE))).toBe(false);
  });
});

test("the owner's machine deletes a note with a private part", async () => {
  const { vault, call } = vaultWith({ [HELD]: HELD_TEXT }, TRANSPORT_REACH.local);
  expect(await call({ path: HELD, apply: true, confirm: true })).toStartWith("ok:");
  expect(existsSync(join(vault, HELD))).toBe(false);
});
