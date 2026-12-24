import { defaultConfigPath } from "../../../core/config.ts";
import { searchConfigOperations } from "../../helpers.ts";
/**
 * `o2b brain anticipate` - inspect or refresh the anticipatory
 * context cache (continuity-hygiene-freshness suite).
 *
 *   o2b brain anticipate --session <id> [--refresh] [--signal <text>] [--json]
 *
 * Reads the warm cache for the session's lineage root (or a live
 * fallback) and reports `cache_state`. `--refresh` forces a refresh
 * first; the TTL debounce still applies.
 */

import {
  readAnticipatoryContext,
  refreshAnticipatoryCache,
} from "../../../core/delivery/anticipatory-cache.ts";
import { loadBrainConfig } from "../../../core/brain/policy/config-exports.ts";
import { brainVerbContext, packStampOperations, parse } from "../helpers.ts";
import { fail } from "../../output.ts";
import { restrictToOwner } from "../../../core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../core/runtime/platform-dirs.ts";

export async function cmdBrainAnticipate(argv: string[]): Promise<number> {
  const { flags } = parse(argv, {
    vault: { type: "string" },
    session: { type: "string" },
    refresh: { type: "boolean" },
    signal: { type: "string" },
    json: { type: "boolean" },
  });
  const sessionId = flags["session"] as string | undefined;
  if (sessionId === undefined || sessionId.trim() === "") {
    return fail("usage: o2b brain anticipate --session <id> [--refresh] [--signal <text>]");
  }
  const { vault } = brainVerbContext(flags);

  let ttlSeconds: number | undefined;
  let maxTokens: number | undefined;
  try {
    const anticipatory = loadBrainConfig(vault, defaultConfigPath()).anticipatory;
    ttlSeconds = anticipatory?.ttl_seconds;
    maxTokens = anticipatory?.max_tokens;
  } catch {
    // defaults apply
  }
  const now = new Date();
  // The live-bundle fallback builds a context pack, which reads the
  // guardrail block and raises on a `_brain.yaml` the operator wrote and
  // broke. Without this boundary that raise left the verb as a stack
  // trace naming this repo's files instead of theirs; every sibling verb
  // on the same path already reports `<verb> failed: <cause>`.
  // The loads and the refresh sit behind it too.
  let result;
  try {
    const stampReads = await packStampOperations();
    const searchOperations = await searchConfigOperations(defaultConfigPath());
    if (flags["refresh"]) {
      const signal = flags["signal"] as string | undefined;
      await refreshAnticipatoryCache(
        vault,
        {
          stampReads,
          searchOperations,
          platformDirsEnv: processDirsEnv(),
          protectToOwner: restrictToOwner,
          sessionId,
          ...(signal !== undefined && signal.trim() !== "" ? { signalText: signal } : {}),
          now,
          ...(ttlSeconds !== undefined ? { ttlSeconds } : {}),
          ...(maxTokens !== undefined ? { maxTokens } : {}),
        },
        defaultConfigPath(),
      );
    }
    result = await readAnticipatoryContext(
      vault,
      {
        stampReads,
        searchOperations,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        sessionId,
        now,
        ...(ttlSeconds !== undefined ? { ttlSeconds } : {}),
        ...(maxTokens !== undefined ? { maxTokens } : {}),
      },
      defaultConfigPath(),
    );
  } catch (exc) {
    return fail(`anticipate failed: ${(exc as Error).message ?? exc}`);
  }

  if (flags["json"]) {
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    return 0;
  }
  process.stdout.write(
    `cache: ${result.cache_state} (root ${result.root_session_id}${
      result.generated_at !== undefined ? `, generated ${result.generated_at}` : ""
    })\n`,
  );
  process.stdout.write(
    `items: ${result.context.items.length}, session hits: ${result.context.session_hits.length}\n`,
  );
  for (const item of result.context.items) {
    process.stdout.write(`- [${item.tier}] ${item.id} (${item.tokens} tokens)\n`);
  }
  return 0;
}
