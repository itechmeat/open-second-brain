/**
 * The limits of a token by example: a map an earlier version wrote, the
 * instant of the end, the version of the map, what an earlier reader makes of
 * it, and the count of tokens after the only limited one is gone.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

import {
  hasAnyAgentTokenAt,
  hasLimitedAgentTokenAt,
  limitAgentToken,
  listAgentTokensAt,
  mintAgentToken,
  resolveAgentForTokenAt,
  revokeAgentToken,
  rotateAgentToken,
  ROTATION_GRACE_MS,
  tokenStorePath,
} from "../../../../src/core/brain/secrets/index.ts";
import { restrictToOwner } from "../../../../src/core/runtime/index.ts";
import { fakeCredential } from "../../../helpers/fake-credentials.ts";

const NAME = "mcp_token_ada";
const END = "2099-06-01T12:00:00Z";
const AT_END = Date.parse(END);

let root = "";
let vault = "";
let config = "";
let path = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-token-limit-"));
  vault = join(root, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  config = join(root, "config.yaml");
  path = tokenStorePath(vault, restrictToOwner);
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const mint = (name = NAME, limits?: Parameters<typeof mintAgentToken>[5]) =>
  mintAgentToken(vault, name, name.slice("mcp_token_".length), config, restrictToOwner, limits);
const limit = (change: Parameters<typeof limitAgentToken>[2], name = NAME) =>
  limitAgentToken(vault, name, change, config, restrictToOwner);
const answer = (material: string, now: number = Date.now()) =>
  resolveAgentForTokenAt(path, material, restrictToOwner, () => now);
const stored = () =>
  JSON.parse(readFileSync(path, "utf8")) as {
    version: number;
    tokens: Record<string, Record<string, unknown>>;
  };
const hashOf = (material: string): string => createHash("sha256").update(material).digest("hex");

/** The text a release without limits writes for these records: its members, in its order. */
function releasedText(records: ReadonlyArray<ReadonlyArray<readonly [string, string]>>): string {
  const blocks = records.map((members) => {
    const lines = members.map(
      ([key, value]) => `      ${JSON.stringify(key)}: ${JSON.stringify(value)}`,
    );
    return `    ${JSON.stringify(members[0]![1])}: {\n${lines.join(",\n")}\n    }`;
  });
  return `{\n  "version": 1,\n  "tokens": {\n${blocks.join(",\n")}\n  }\n}\n`;
}

/** The named members of a record, in the order given. */
const members = (record: Record<string, unknown>, keys: ReadonlyArray<string>) =>
  keys.map((key) => [key, String(record[key])] as const);

/** The one rule a reader without limits has about the version of a map. */
function readerWithoutLimitsAccepts(text: string): boolean {
  return (JSON.parse(text) as { version?: unknown }).version === 1;
}

describe("a map written before limits existed", () => {
  const active = fakeCredential("o2bt_", "released-active-", "material-0001");
  const rotated = fakeCredential("o2bt_", "released-rotated-", "material-0002");
  const replaced = fakeCredential("o2bt_", "released-replaced-", "material-0003");
  const revoked = fakeCredential("o2bt_", "released-revoked-", "material-0004");
  const ROTATED_AT = "2026-12-01T10:00:00Z";
  const text = releasedText([
    [
      ["name", "mcp_token_ada"],
      ["agent", "ada"],
      ["status", "active"],
      ["token_hash", hashOf(active)],
      ["token_prefix", active.slice(0, 12)],
      ["created_at", "2026-11-01T10:00:00Z"],
    ],
    [
      ["name", "mcp_token_bob"],
      ["agent", "bob"],
      ["status", "active"],
      ["token_hash", hashOf(rotated)],
      ["token_prefix", rotated.slice(0, 12)],
      ["created_at", "2026-11-01T10:00:00Z"],
      ["rotated_at", ROTATED_AT],
      ["rotated_from_hash", hashOf(replaced)],
    ],
    [
      ["name", "mcp_token_cy"],
      ["agent", "cy"],
      ["status", "revoked"],
      ["token_hash", hashOf(revoked)],
      ["token_prefix", revoked.slice(0, 12)],
      ["created_at", "2026-11-01T10:00:00Z"],
    ],
  ]);
  const inGrace = Date.parse(ROTATED_AT) + ROTATION_GRACE_MS - 1;
  const FAR = Date.parse("2199-01-01T00:00:00Z");

  beforeEach(() => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text, { mode: 0o600 });
  });

  test("gives each active token full access without an end, and keeps its bytes", () => {
    expect(answer(active, FAR)).toEqual({ agent: "ada", name: "mcp_token_ada", mayWrite: true });
    expect(answer(rotated, FAR)).toEqual({ agent: "bob", name: "mcp_token_bob", mayWrite: true });
    expect(answer(replaced, inGrace)).toEqual({
      agent: "bob",
      name: "mcp_token_bob",
      mayWrite: true,
    });
    expect(answer(replaced, inGrace + 1)).toBeNull();
    expect(answer(revoked, FAR)).toBeNull();
    expect(hasAnyAgentTokenAt(path, restrictToOwner)).toBe(true);
    expect(hasLimitedAgentTokenAt(path, restrictToOwner)).toBe(false);
    expect(readFileSync(path, "utf8")).toBe(text);
  });

  test("stays in the text of that release through a mint, a rotation and a revocation", () => {
    const before = stored().tokens;
    const { record } = mint("mcp_token_dee");
    const second = rotateAgentToken(vault, "mcp_token_ada", config, restrictToOwner).record;
    revokeAgentToken(vault, "mcp_token_bob", config, restrictToOwner);
    const plain = ["name", "agent", "status", "token_hash", "token_prefix", "created_at"];
    const afterRotation = [...plain, "rotated_at", "rotated_from_hash"];
    expect(readFileSync(path, "utf8")).toBe(
      releasedText([
        members({ ...second, rotated_from_hash: hashOf(active) }, afterRotation),
        members({ ...before["mcp_token_bob"], status: "revoked" }, afterRotation),
        members(before["mcp_token_cy"]!, plain),
        members({ ...record }, plain),
      ]),
    );
  });
});

describe("the end of a token", () => {
  test("answers immediately before it and as an unknown token exactly at it", () => {
    const { tokenMaterial } = mint(NAME, { expiresAt: END });
    expect(answer(tokenMaterial, AT_END - 1)).toEqual({ agent: "ada", name: NAME, mayWrite: true });
    expect(answer(tokenMaterial, AT_END)).toBeNull();
    expect(answer(`${tokenMaterial}x`, AT_END - 1)).toBeNull();
  });

  test("an instant with an offset is the same instant", () => {
    const { tokenMaterial } = mint();
    limit({ expiresAt: "2099-06-01T14:00:00+02:00" });
    expect(answer(tokenMaterial, AT_END - 1)?.name).toBe(NAME);
    expect(answer(tokenMaterial, AT_END)).toBeNull();
  });
});

describe("the access of a token", () => {
  test("a read token may read and not write; the one beside it is as before", () => {
    const ada = mint();
    const bob = mint("mcp_token_bob");
    const before = JSON.stringify(stored().tokens["mcp_token_bob"]);
    limit({ access: "read" });
    expect(answer(ada.tokenMaterial)).toEqual({ agent: "ada", name: NAME, mayWrite: false });
    expect(answer(bob.tokenMaterial)?.mayWrite).toBe(true);
    expect(JSON.stringify(stored().tokens["mcp_token_bob"])).toBe(before);
  });

  test("rotation keeps both limits, and the replaced material is held to them in its grace window", () => {
    const first = mint(NAME, { access: "read", expiresAt: END });
    const second = rotateAgentToken(vault, NAME, config, restrictToOwner);
    expect([second.record.access, second.record.expires_at]).toEqual(["read", END]);
    expect(answer(second.tokenMaterial)?.mayWrite).toBe(false);
    expect(answer(first.tokenMaterial)?.mayWrite).toBe(false);
    limit({ expiresAt: new Date(Date.now() + 60_000).toISOString() });
    // Inside the grace window of the rotation, past the end of the token.
    expect(answer(first.tokenMaterial, Date.now() + 61_000)).toBeNull();
    expect(answer(second.tokenMaterial, Date.now() + 61_000)).toBeNull();
  });

  test("a limit that is no limit is refused by name and writes nothing", () => {
    mint();
    const before = readFileSync(path, "utf8");
    expect(() => limit({ access: "admin" as never })).toThrow(/"admin"/);
    expect(() => limit({ expiresAt: "2099-06-01" })).toThrow(/2099-06-01/);
    expect(() => limit({ expiresAt: "2099-02-30T00:00:00Z" })).toThrow(/2099-02-30/);
    expect(() => limit({ access: "read" }, "mcp_token_nobody")).toThrow(/unknown token/);
    expect(() => mint("mcp_token_bob", { access: "admin" as never })).toThrow(/"admin"/);
    expect(readFileSync(path, "utf8")).toBe(before);
    revokeAgentToken(vault, NAME, config, restrictToOwner);
    expect(() => limit({ access: "read" })).toThrow(/revoked/);
  });
});

describe("the version of the map", () => {
  test("is 2 while a record carries a limit, which a reader without limits refuses, and 1 again after", () => {
    mint();
    mint("mcp_token_bob");
    const before = readFileSync(path, "utf8");
    expect(readerWithoutLimitsAccepts(before)).toBe(true);
    limit({ access: "read" });
    expect(stored().version).toBe(2);
    expect(readerWithoutLimitsAccepts(readFileSync(path, "utf8"))).toBe(false);
    // Every other writer keeps it so while the limit stands.
    rotateAgentToken(vault, "mcp_token_bob", config, restrictToOwner);
    expect(stored().version).toBe(2);
    mint("mcp_token_cy");
    expect(stored().version).toBe(2);
    revokeAgentToken(vault, "mcp_token_cy", config, restrictToOwner);
    expect(stored().version).toBe(2);
    limit({ access: "write", expiresAt: null });
    expect(stored().version).toBe(1);
    expect(Object.keys(stored().tokens[NAME]!)).not.toContain("access");
    expect(Object.keys(stored().tokens[NAME]!)).not.toContain("expires_at");
  });

  test("a limit written by hand into a map of version 1 holds, and the next write says version 2", () => {
    const ada = mint();
    const bob = mint("mcp_token_bob");
    const map = stored();
    map.tokens[NAME]!["access"] = "read";
    map.tokens["mcp_token_bob"]!["expires_at"] = END;
    writeFileSync(path, JSON.stringify({ ...map, version: 1 }));
    expect(answer(ada.tokenMaterial)?.mayWrite).toBe(false);
    expect(answer(bob.tokenMaterial, AT_END - 1)?.mayWrite).toBe(true);
    expect(answer(bob.tokenMaterial, AT_END)).toBeNull();
    expect(hasLimitedAgentTokenAt(path, restrictToOwner)).toBe(true);
    revokeAgentToken(vault, "mcp_token_bob", config, restrictToOwner);
    expect(stored().version).toBe(2);
  });

  test("a version nobody wrote yet is refused as a whole", () => {
    const { tokenMaterial } = mint();
    writeFileSync(path, JSON.stringify({ ...stored(), version: 3 }));
    expect(() => answer(tokenMaterial)).toThrow(/newer version/);
    expect(() => listAgentTokensAt(path, restrictToOwner)).toThrow(/newer version/);
  });
});

describe("a map whose only token was revoked", () => {
  for (const [how, change] of [
    ["access", { access: "read" }],
    ["end", { expiresAt: END }],
  ] as const) {
    test(`counts as holding tokens after its only token, limited in its ${how}, was revoked`, () => {
      mint(NAME, change);
      expect(hasLimitedAgentTokenAt(path, restrictToOwner)).toBe(true);
      revokeAgentToken(vault, NAME, config, restrictToOwner);
      expect(hasAnyAgentTokenAt(path, restrictToOwner)).toBe(true);
      // The warning at the start of a server is about tokens that still act.
      expect(hasLimitedAgentTokenAt(path, restrictToOwner)).toBe(false);
    });
  }

  test("a map counts as holding tokens after its only token, without a limit, was revoked", () => {
    mint();
    revokeAgentToken(vault, NAME, config, restrictToOwner);
    expect(hasAnyAgentTokenAt(path, restrictToOwner)).toBe(true);
  });

  test("no map holds no token and no limit", () => {
    expect(hasAnyAgentTokenAt(path, restrictToOwner)).toBe(false);
    expect(hasLimitedAgentTokenAt(path, restrictToOwner)).toBe(false);
  });
});

test("the audit row of a token whose stored access is null does not say that it writes", () => {
  mint();
  const map = JSON.parse(readFileSync(path, "utf8"));
  map.version = 2;
  map.tokens[NAME].access = null;
  writeFileSync(path, JSON.stringify(map));
  limit({ expiresAt: END });
  const dir = join(vault, "Brain", "log", "secret-custody");
  const text = readdirSync(dir)
    .map((file) => readFileSync(join(dir, file), "utf8"))
    .join("");
  const row = text.split("\n").find((line) => line.includes("mcp_token_limited"))!;
  expect(row).toContain(END);
  expect(row).not.toContain("write");
});

test("a limit leaves one audit row with its values and never the material", () => {
  const { tokenMaterial } = mint();
  limit({ access: "read", expiresAt: END });
  const dir = join(vault, "Brain", "log", "secret-custody");
  const text = readdirSync(dir)
    .map((file) => readFileSync(join(dir, file), "utf8"))
    .join("");
  expect(text).not.toContain(tokenMaterial);
  const rows = text
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((row) => row["action"] === "mcp_token_limited");
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    target: NAME,
    ok: true,
    details: { agent: "ada", access: "read", expires_at: END },
  });
});
