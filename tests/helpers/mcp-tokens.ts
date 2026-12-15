/**
 * A per-agent MCP token planted the way a release that did not yet
 * refuse placeholder agent names left it: the store file written
 * directly, hash at rest, so a test can hold a live credential the mint
 * no longer issues. Returns the material. Every credential-shaped value
 * is assembled at runtime (`fakeCredential`).
 */

import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

import { tokenStorePath } from "../../src/core/brain/secrets/store.ts";
import {
  MCP_TOKENS_SCHEMA_VERSION,
  TOKEN_PREFIX_LENGTH,
  type McpTokenRecord,
  type McpTokenStatus,
} from "../../src/core/brain/secrets/token-store.ts";
import { fakeCredential } from "./fake-credentials.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";

/** The material of a planted token: the store's prefix and a 32-byte body. */
function plantedMaterial(): string {
  return fakeCredential("o2bt_", randomBytes(32).toString("base64url"));
}

/**
 * Add `name` to the token store of `vault` as a record minted for
 * `agent` (the default status is the one a mint leaves), beside the
 * records already there.
 */
export function plantAgentToken(
  vault: string,
  name: string,
  agent: string,
  status: McpTokenStatus = "active",
): string {
  const tokenMaterial = plantedMaterial();
  const path = tokenStorePath(vault, restrictToOwner);
  const file = existsSync(path)
    ? (JSON.parse(readFileSync(path, "utf8")) as { tokens: Record<string, McpTokenRecord> })
    : { tokens: {} };
  const record: McpTokenRecord = {
    name,
    agent,
    status,
    token_hash: createHash("sha256").update(tokenMaterial).digest("hex"),
    token_prefix: tokenMaterial.slice(0, TOKEN_PREFIX_LENGTH),
    created_at: "2026-12-01T00:00:00Z",
  };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    `${JSON.stringify(
      { version: MCP_TOKENS_SCHEMA_VERSION, tokens: { ...file.tokens, [name]: record } },
      null,
      2,
    )}\n`,
    { mode: 0o600 },
  );
  return tokenMaterial;
}
