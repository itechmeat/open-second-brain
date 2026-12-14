/**
 * The census of process-global reads in server code (`src/core`, `src/mcp`)
 * for the shared MCP process (`docs/mcp.md` "Shared server").
 *
 * The shared process serves many sessions at once. A per-connection value
 * (a session or identity variable, the working folder) is read through
 * `callerEnv()` / `callerCwd()` (`src/core/runtime/connection-context.ts`),
 * and the shared process also routes `process.env` and `process.cwd()` by
 * connection as a backstop. This census pins every raw read that remains,
 * file by file, as audited for stage 1 (each was classified per-connection,
 * process-wide by nature, or unused by the server path): a NEW raw read
 * fails here until it is written through the accessor, or the table is
 * updated with the reason in the same change. It also pins the `Bun.spawn`
 * sites (a child started without `env` gets the native environment, not
 * the connection's), forbids `Bun.env` and module-level captures of the
 * environment, and pins which variables are process-wide.
 */

import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { SHARED_CODE_ROOT } from "../../../src/cli/mcp-shared.ts";
import {
  PROCESS_PRIVATE_ENV,
  PROCESS_WIDE_ENV,
  PROCESS_WIDE_ENV_PREFIXES,
} from "../../../src/core/serving/shared/protocol.ts";
import { lexCode } from "../../helpers/source-lexer.ts";

/** Raw `process.env` reads per file (code only, comments and strings excluded). */
const RAW_ENV_READS: Readonly<Record<string, number>> = {
  "src/core/agent-context/config.ts": 1,
  "src/core/board/dream-reads.ts": 2,
  "src/core/board/machine-settings.ts": 2,
  "src/core/board/opener.ts": 1,
  "src/core/board/show.ts": 1,
  "src/core/brain/attestation/signing.ts": 1,
  "src/core/brain/checkpoint-store.ts": 1,
  "src/core/brain/dedup-index-cache.ts": 1,
  "src/core/brain/doctor/dream-queue-check.ts": 1,
  "src/core/brain/doctor/rerank-health-check.ts": 1,
  "src/core/brain/dream-queue/agent-check.ts": 1,
  "src/core/brain/dream-queue/agent-executor.ts": 2,
  "src/core/brain/dream-queue/decision-executor.ts": 1,
  "src/core/brain/dream-queue/status-view.ts": 3,
  "src/core/brain/dream-trigger/check.ts": 3,
  "src/core/brain/dream-trigger/outcome.ts": 1,
  "src/core/brain/dream-trigger/record.ts": 3,
  "src/core/brain/dream-trigger/status.ts": 1,
  "src/core/brain/entities/label-hygiene.ts": 1,
  "src/core/brain/entities/semantic-dedup.ts": 1,
  "src/core/brain/extract-signals-prefilter.ts": 2,
  "src/core/brain/gates/durability.ts": 1,
  "src/core/brain/git/reader.ts": 1,
  "src/core/brain/lessons-promotion.ts": 1,
  "src/core/brain/lineage/identity.ts": 1,
  "src/core/brain/maintenance/custom-tasks.ts": 1,
  "src/core/brain/policy/blocks/lessons.ts": 1,
  "src/core/brain/report-snapshot.ts": 1,
  "src/core/brain/research/research.ts": 1,
  "src/core/brain/runtime-notices.ts": 1,
  "src/core/brain/safeguard.ts": 1,
  "src/core/brain/secrets/envelope.ts": 2,
  "src/core/brain/secrets/exec.ts": 1,
  "src/core/runtime/owner-acl.ts": 1,
  "src/core/brain/session-lifecycle.ts": 1,
  "src/core/brain/sessions/discover.ts": 2,
  "src/core/brain/snapshot.ts": 5,
  "src/core/brain/sync-lockfile.ts": 1,
  "src/core/brain/text/neutralize-markdown.ts": 1,
  "src/core/brain/write-disposition.ts": 3,
  "src/core/brain/write-gate.ts": 1,
  "src/core/config.ts": 30,
  "src/core/decision-model/config.ts": 2,
  "src/core/decision-model/diagnostics.ts": 1,
  "src/core/decision-model/provider.ts": 2,
  "src/core/decision-model/run.ts": 1,
  "src/core/discipline/legacy-jobs.ts": 2,
  "src/core/discipline/transcripts/claude-code.ts": 1,
  "src/core/discipline/transcripts/codex.ts": 1,
  "src/core/discipline/transcripts/cursor.ts": 2,
  "src/core/doctor-hermes-parity.ts": 2,
  "src/core/doctor-readiness.ts": 8,
  "src/core/egress/consent-stamp.ts": 1,
  "src/core/identity-reminder.ts": 1,
  "src/core/install/adapters/codex.ts": 1,
  "src/core/install/adapters/copilot-cli.ts": 1,
  "src/core/install/adapters/pi.ts": 1,
  "src/core/install/command-probe.ts": 1,
  "src/core/install/env.ts": 1,
  "src/core/install/integrations.ts": 1,
  "src/core/install/ownership-measure.ts": 3,
  "src/core/install/payload.ts": 1,
  "src/core/maintenance/ensure-current.ts": 2,
  "src/core/maintenance/o2b-command.ts": 3,
  "src/core/partner/codegraph.ts": 1,
  "src/core/platform-dirs.ts": 1,
  "src/core/process/run-program.ts": 1,
  "src/core/pulse/handler.ts": 1,
  "src/core/pulse/trigger.ts": 1,
  "src/core/pulse/watch.ts": 1,
  "src/core/reliability/command-bridge.ts": 1,
  "src/core/search/brain-store/catch-up.ts": 1,
  "src/core/search/embeddings/provider-resolve.ts": 1,
  "src/core/search/index.ts": 2,
  "src/core/search/indexer.ts": 2,
  "src/core/search/paths.ts": 1,
  "src/core/search/pipeline/relational-arm.ts": 3,
  "src/core/search/provider-consent.ts": 1,
  "src/core/search/semantic-phase.ts": 1,
  "src/core/search/store/writer-lock.ts": 1,
  "src/core/secret-ref.ts": 3,
  "src/core/secret-resolver.ts": 4,
  "src/core/store-migration/auto-removal.ts": 1,
  "src/core/store-migration/auto-state.ts": 2,
  "src/core/store-migration/process-identity.ts": 2,
  "src/core/store/store-location.ts": 1,
  "src/core/store/store-paths.ts": 1,
  "src/core/store/store-relocation.ts": 1,
  // Process-wide by nature: whether this process is a test runner without
  // the suite's preload (its entry file, NODE_ENV and the preload's mark).
  "src/core/store/test-isolation.ts": 2,
  "src/core/view/target.ts": 2,
  "src/core/serving/http.ts": 2,
  "src/core/serving/stdio.ts": 1,
};

/** Raw `process.cwd()` reads per file: all three are outside the MCP serving path (doctor and install probes run from the CLI). */
const RAW_CWD_READS: Readonly<Record<string, number>> = {
  "src/core/doctor-hermes-parity.ts": 1,
  "src/core/doctor-readiness.ts": 1,
  "src/core/install/command-probe.ts": 1,
};

/**
 * `Bun.spawn` / `Bun.spawnSync` calls per file. Each passes an explicit `env`
 * (or `callerSpawnEnv()`), or runs a program that reads no session variable;
 * a new one must do the same.
 */
const BUN_SPAWN_SITES: Readonly<Record<string, number>> = {
  "src/core/board/opener.ts": 1,
  "src/core/brain/secrets/exec.ts": 1,
  "src/core/doctor-readiness.ts": 1,
  "src/core/install/adapters/codex.ts": 1,
  "src/core/install/adapters/copilot-cli.ts": 2,
  "src/core/install/host-probe.ts": 1,
  "src/core/maintenance/o2b-command.ts": 2,
  "src/core/partner/codegraph.ts": 2,
};

/**
 * The module that owns the routing: it keeps the real environment object and
 * folder reader before it installs the views, and is the one place allowed
 * to read and replace them.
 */
const ROUTING_MODULE = "src/core/runtime/connection-context.ts";

function serverFiles(): string[] {
  const listed = Bun.spawnSync({
    cmd: ["git", "-C", SHARED_CODE_ROOT, "ls-files", "src/core", "src/mcp"],
    stdout: "pipe",
  });
  return listed.stdout
    .toString()
    .split("\n")
    .filter((file) => file.endsWith(".ts") && file !== ROUTING_MODULE);
}

/** Each server file's code with comments and strings blanked, lexed once for every test. */
let lexed: Map<string, string> | null = null;
function serverCode(): Map<string, string> {
  lexed ??= new Map(
    serverFiles().map((file) => [
      file,
      lexCode(readFileSync(join(SHARED_CODE_ROOT, file), "utf8")),
    ]),
  );
  return lexed;
}

function countsOf(pattern: RegExp): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const [file, code] of serverCode()) {
    const found = (code.match(pattern) ?? []).length;
    if (found > 0) counts[file] = found;
  }
  return counts;
}

function differences(
  actual: Record<string, number>,
  pinned: Readonly<Record<string, number>>,
): string[] {
  const out: string[] = [];
  for (const file of new Set([...Object.keys(actual), ...Object.keys(pinned)])) {
    if ((actual[file] ?? 0) !== (pinned[file] ?? 0)) {
      out.push(`${file}: ${pinned[file] ?? 0} pinned, ${actual[file] ?? 0} now`);
    }
  }
  return out.toSorted();
}

/**
 * Lexing every server file takes about a second on an idle machine and
 * several under load, longer than one test's budget: it runs once, before
 * the tests, with a budget of its own.
 */
const LEX_BUDGET_MS = 60_000;

describe("shared-process context census", () => {
  beforeAll(() => {
    serverCode();
  }, LEX_BUDGET_MS);

  test("no new raw process.env read in server code: per-connection reads use callerEnv()", () => {
    expect(differences(countsOf(/\bprocess\.env\b/g), RAW_ENV_READS)).toEqual([]);
  });

  test("no new raw process.cwd() read in server code: the caller's folder is callerCwd()", () => {
    expect(differences(countsOf(/\bprocess\.cwd\(\)/g), RAW_CWD_READS)).toEqual([]);
  });

  test("every Bun.spawn site is pinned", () => {
    expect(differences(countsOf(/\bBun\.spawn(?:Sync)?\(/g), BUN_SPAWN_SITES)).toEqual([]);
  });

  test("server code never reads Bun.env, which the shared process cannot route", () => {
    expect(countsOf(/\bBun\.env\b/g)).toEqual({});
  });

  test("no module captures the environment or the folder once, at load", () => {
    const captured: string[] = [];
    for (const [file, code] of serverCode()) {
      for (const line of code.split("\n")) {
        if (
          /^(export )?(const|let|var) [^=]*=[^;]*\b(process\.env|process\.cwd\(\)|homedir\(\))/.test(
            line,
          )
        ) {
          captured.push(`${file}: ${line.trim()}`);
        }
      }
    }
    expect(captured).toEqual([]);
  });

  test("the process-wide variables are the audited set, and no session variable is among them", () => {
    expect([...PROCESS_WIDE_ENV].toSorted()).toEqual(
      [
        "APPDATA",
        "HOME",
        "LOCALAPPDATA",
        "O2B_DEVICE_ID",
        "O2B_INSTALLATION_SECRET",
        "O2B_PLUGIN_ROOT",
        "O2B_SKIP_DEP_BOOTSTRAP",
        "OPEN_SECOND_BRAIN_DEDUP_CACHE_DIR",
        "OPEN_SECOND_BRAIN_SEARCH_DB",
        "OPEN_SECOND_BRAIN_STORE_DUAL_WRITE",
        "OPEN_SECOND_BRAIN_STORE_ROOT",
        "OPEN_SECOND_BRAIN_VAULT",
        "USERPROFILE",
        "VAULT_DIR",
        "XDG_CACHE_HOME",
        "XDG_CONFIG_HOME",
        "XDG_DATA_HOME",
        "XDG_STATE_HOME",
      ].toSorted(),
    );
    expect([...PROCESS_WIDE_ENV_PREFIXES]).toEqual([
      "OPEN_SECOND_BRAIN_EMBEDDING_",
      "OPEN_SECOND_BRAIN_SEARCH_RERANK_",
    ]);
    expect([...PROCESS_PRIVATE_ENV]).toEqual(["OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE"]);
    for (const perConnection of [
      "OPEN_SECOND_BRAIN_SESSION_ID",
      "CLAUDE_CODE_SESSION_ID",
      "OPEN_SECOND_BRAIN_SESSION_ROLE",
      "VAULT_AGENT_NAME",
      "OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE",
      "OPEN_SECOND_BRAIN_LANE_ID",
      "OPEN_SECOND_BRAIN_WORK_ID",
      "PATH",
      "TMPDIR",
    ]) {
      expect(PROCESS_WIDE_ENV).not.toContain(perConnection);
    }
  });
});
