/**
 * Anticipatory Brain context cache
 * (continuity-hygiene-freshness suite, Task 6; kanban t_4cee9df5).
 *
 * The cache keeps a small, inspectable, turn-specific context pack
 * warm while an agent works: refreshed from existing hook events (no
 * daemon, no watcher), debounced by TTL with an injected clock, written
 * atomically, keyed by the lineage root. Reads return the warm cache
 * or fall back to a live pack, always reporting `cache_state`.
 */

import { testRulePolicy } from "../../helpers/rule-policy.ts";
import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

import { bootstrapBrain } from "../../../src/core/install/init.ts";
import { captureSessionLifecycleEvent } from "../../../src/core/brain/session-lifecycle.ts";
import { recordLineageObservation } from "../../../src/core/audit/lineage/ledger.ts";
import {
  ANTICIPATORY_SCHEMA_VERSION,
  anticipatoryCachePath,
  readAnticipatoryContext,
  refreshAnticipatoryCache,
} from "../../../src/core/delivery/anticipatory-cache.ts";
import { PACK_STAMP_FIELD } from "../../../src/core/brain/pack-stamp.ts";
import {
  acquireDirLock,
  STORE_LOCK_STALE_MS,
  withLocalLock,
} from "../../../src/core/store/local-lock.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { stampReads, searchOperations } from "../../helpers/search-ports.ts";

/** The host inputs entry code supplies: owner protection and the platform directories. */
const host = () => ({ protectToOwner: restrictToOwner, platformDirsEnv: processDirsEnv() });

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-anticipatory-"));
  bootstrapBrain(vault);
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

const T0 = new Date("2026-06-10T12:00:00Z");

describe("refreshAnticipatoryCache", () => {
  test("writes a cache keyed by the lineage root", async () => {
    recordLineageObservation(vault, {
      sessionId: "child-1",
      at: T0.toISOString(),
      event: "SessionStart",
      lineage: { rootId: "root-1", parentId: "root-1", depth: 1, source: "payload" },
    });
    const result = await refreshAnticipatoryCache(
      vault,
      {
        searchOperations,
        stampReads,
        ...host(),
        sessionId: "child-1",
        signalText: "debugging the indexer",
        now: T0,
      },
      defaultConfigPath(),
    );
    expect(result.refreshed).toBe(true);
    expect(result.rootSessionId).toBe("root-1");
    const raw = JSON.parse(
      readFileSync(anticipatoryCachePath(vault, defaultConfigPath(), "root-1"), "utf8"),
    ) as {
      schema: string;
      root_session_id: string;
    };
    // A literal, not the constant: comparing the constant to itself is a
    // tautology that can never catch an unintended schema-token change.
    expect(raw.schema).toBe("o2b.anticipatory.v2");
    expect(ANTICIPATORY_SCHEMA_VERSION).toBe("o2b.anticipatory.v2");
    expect(raw.root_session_id).toBe("root-1");
  });

  test("debounces by TTL with the injected clock", async () => {
    const first = await refreshAnticipatoryCache(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "s-1", now: T0 },
      defaultConfigPath(),
    );
    expect(first.refreshed).toBe(true);
    const second = await refreshAnticipatoryCache(
      vault,
      {
        searchOperations,
        stampReads,
        ...host(),
        sessionId: "s-1",
        now: new Date(T0.getTime() + 30_000),
        ttlSeconds: 120,
      },
      defaultConfigPath(),
    );
    expect(second.refreshed).toBe(false);
    const third = await refreshAnticipatoryCache(
      vault,
      {
        searchOperations,
        stampReads,
        ...host(),
        sessionId: "s-1",
        now: new Date(T0.getTime() + 121_000),
        ttlSeconds: 120,
      },
      defaultConfigPath(),
    );
    expect(third.refreshed).toBe(true);
  });

  test("distinct roots that sanitize identically never share a cache file", () => {
    const pathA = anticipatoryCachePath(vault, defaultConfigPath(), "a/b");
    const pathB = anticipatoryCachePath(vault, defaultConfigPath(), "a:b");
    expect(pathA).not.toBe(pathB);
    const longA = anticipatoryCachePath(vault, defaultConfigPath(), "x".repeat(150) + "A");
    const longB = anticipatoryCachePath(vault, defaultConfigPath(), "x".repeat(150) + "B");
    expect(longA).not.toBe(longB);
  });

  test("a token-budget change bypasses the TTL debounce and is never served warm", async () => {
    await refreshAnticipatoryCache(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "s-budget", now: T0, maxTokens: 2000 },
      defaultConfigPath(),
    );
    const rebuilt = await refreshAnticipatoryCache(
      vault,
      {
        searchOperations,
        stampReads,
        ...host(),
        sessionId: "s-budget",
        now: new Date(T0.getTime() + 5_000),
        maxTokens: 500,
      },
      defaultConfigPath(),
    );
    expect(rebuilt.refreshed).toBe(true);
    const read = await readAnticipatoryContext(
      vault,
      {
        searchOperations,
        stampReads,
        ...host(),
        sessionId: "s-budget",
        now: new Date(T0.getTime() + 10_000),
        maxTokens: 4000,
      },
      defaultConfigPath(),
    );
    expect(read.cache_state).not.toBe("warm");
  });

  test("sanitizes hostile session ids into safe cache filenames", async () => {
    const result = await refreshAnticipatoryCache(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "../../etc/passwd", now: T0 },
      defaultConfigPath(),
    );
    expect(result.refreshed).toBe(true);
    const path = anticipatoryCachePath(vault, defaultConfigPath(), "../../etc/passwd");
    expect(path).toContain(join("Brain", ".state", "anticipatory"));
    expect(path.includes("..")).toBe(false);
  });
});

describe("refreshAnticipatoryCache with the queued flag (the refresh worker's)", () => {
  const SESSION = "s-queued";

  test("never debounces: a request inside the TTL rebuilds with its own signal", async () => {
    expect(
      (
        await refreshAnticipatoryCache(
          vault,
          {
            searchOperations,
            stampReads,
            ...host(),
            sessionId: SESSION,
            signalText: "first",
            now: T0,
          },
          defaultConfigPath(),
        )
      ).refreshed,
    ).toBe(true);
    const second = await refreshAnticipatoryCache(
      vault,
      {
        searchOperations,
        stampReads,
        ...host(),
        sessionId: SESSION,
        signalText: "second",
        now: new Date(T0.getTime() + 30_000),
        queued: true,
      },
      defaultConfigPath(),
    );
    expect(second.refreshed).toBe(true);
    const cache = JSON.parse(
      readFileSync(anticipatoryCachePath(vault, defaultConfigPath(), SESSION), "utf8"),
    ) as {
      signal: string;
    };
    expect(cache.signal).toBe("second");
  });

  test("an equal event time rebuilds (a repeat after a killed worker)", async () => {
    expect(
      (
        await refreshAnticipatoryCache(
          vault,
          { searchOperations, stampReads, ...host(), sessionId: SESSION, now: T0, queued: true },
          defaultConfigPath(),
        )
      ).refreshed,
    ).toBe(true);
    expect(
      (
        await refreshAnticipatoryCache(
          vault,
          { searchOperations, stampReads, ...host(), sessionId: SESSION, now: T0, queued: true },
          defaultConfigPath(),
        )
      ).refreshed,
    ).toBe(true);
  });

  test("a request earlier than the cache on disk is skipped without writing", async () => {
    const later = new Date(T0.getTime() + 120_000);
    expect(
      (
        await refreshAnticipatoryCache(
          vault,
          { searchOperations, stampReads, ...host(), sessionId: SESSION, now: later },
          defaultConfigPath(),
        )
      ).refreshed,
    ).toBe(true);
    const path = anticipatoryCachePath(vault, defaultConfigPath(), SESSION);
    const before = readFileSync(path, "utf8");
    const skipped = await refreshAnticipatoryCache(
      vault,
      {
        searchOperations,
        stampReads,
        ...host(),
        sessionId: SESSION,
        signalText: "earlier",
        now: T0,
        queued: true,
      },
      defaultConfigPath(),
    );
    expect(skipped.refreshed).toBe(false);
    expect(readFileSync(path, "utf8")).toBe(before);
  });

  test("without the flag the refresh inside the TTL is still debounced", async () => {
    expect(
      (
        await refreshAnticipatoryCache(
          vault,
          { searchOperations, stampReads, ...host(), sessionId: SESSION, now: T0 },
          defaultConfigPath(),
        )
      ).refreshed,
    ).toBe(true);
    expect(
      (
        await refreshAnticipatoryCache(
          vault,
          {
            searchOperations,
            stampReads,
            ...host(),
            sessionId: SESSION,
            now: new Date(T0.getTime() + 30_000),
          },
          defaultConfigPath(),
        )
      ).refreshed,
    ).toBe(false);
  });
});

describe("the write of one cache file is under one short lock", () => {
  const SESSION = "s-write-lock";

  /**
   * Several writers replace the same cache file (the refresh worker's
   * queued refresh, `o2b brain anticipate --refresh`, the MCP tool, the
   * hook's inline refresh), and the queued one builds for hundreds of
   * milliseconds before its rename: a later event's cache written inside
   * that window used to be overwritten by the earlier event's. The write
   * now sits under the device-local lock beside the cache file, and a
   * queued refresh that cannot take it within about a second reports
   * `refreshed: false`, as any cache error, and writes nothing.
   *
   * The interleaving itself needs two processes, so what is proven here
   * is the lock and its budget: with the lock held by another writer (the
   * same lock module, as the refresh takes it), neither kind of refresh
   * writes. The rule a queued refresh applies once it holds the lock is
   * the one proven above: a cache built for a later event skips, an equal
   * event time rebuilds.
   */
  test.each([
    ["queued", { queued: true } as const],
    ["inline", {} as const],
  ])(
    "a %s refresh finds the lock held: refreshed false within the budget, nothing written",
    async (_kind, flag) => {
      const path = anticipatoryCachePath(vault, defaultConfigPath(), SESSION);
      mkdirSync(dirname(path), { recursive: true });
      // Held across the awaited refresh, which `withLocalLock` cannot do.
      const release = acquireDirLock(path, {
        staleMs: STORE_LOCK_STALE_MS,
        budgetMs: 100,
        label: "store lock",
        remedy: "",
      });
      try {
        const started = Date.now();
        const result = await refreshAnticipatoryCache(
          vault,
          { searchOperations, stampReads, ...host(), sessionId: SESSION, now: T0, ...flag },
          defaultConfigPath(),
        );
        expect(result.refreshed).toBe(false);
        // The wait is bounded by about a second, not the store's default.
        expect(Date.now() - started).toBeLessThan(2_000);
        expect(existsSync(path)).toBe(false);
      } finally {
        release();
      }
    },
  );

  test("the lock is released after a refresh that wrote", async () => {
    expect(
      (
        await refreshAnticipatoryCache(
          vault,
          { searchOperations, stampReads, ...host(), sessionId: SESSION, now: T0, queued: true },
          defaultConfigPath(),
        )
      ).refreshed,
    ).toBe(true);
    // A second writer takes the same lock at once.
    withLocalLock(anticipatoryCachePath(vault, defaultConfigPath(), SESSION), () => {}, 100);
  });
});

describe("readAnticipatoryContext", () => {
  test("returns the warm cache inside the TTL", async () => {
    await refreshAnticipatoryCache(
      vault,
      {
        searchOperations,
        stampReads,
        ...host(),
        sessionId: "s-2",
        signalText: "warm topic",
        now: T0,
      },
      defaultConfigPath(),
    );
    const read = await readAnticipatoryContext(
      vault,
      {
        searchOperations,
        stampReads,
        ...host(),
        sessionId: "s-2",
        now: new Date(T0.getTime() + 10_000),
        ttlSeconds: 120,
      },
      defaultConfigPath(),
    );
    expect(read.cache_state).toBe("warm");
    expect(read.generated_at).toBe(T0.toISOString());
    expect(Array.isArray(read.context.items)).toBe(true);
  });

  test("falls back to a live pack on miss", async () => {
    const read = await readAnticipatoryContext(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "never-cached", now: T0 },
      defaultConfigPath(),
    );
    expect(read.cache_state).toBe("miss");
    expect(Array.isArray(read.context.items)).toBe(true);
  });

  test("falls back to a live pack when the cache is stale", async () => {
    await refreshAnticipatoryCache(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "s-3", now: T0 },
      defaultConfigPath(),
    );
    const read = await readAnticipatoryContext(
      vault,
      {
        searchOperations,
        stampReads,
        ...host(),
        sessionId: "s-3",
        now: new Date(T0.getTime() + 10 * 60_000),
        ttlSeconds: 120,
      },
      defaultConfigPath(),
    );
    expect(read.cache_state).toBe("stale");
  });

  test("treats a corrupt cache file as a miss instead of throwing", async () => {
    const path = anticipatoryCachePath(vault, defaultConfigPath(), "s-4");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "not-json", "utf8");
    const read = await readAnticipatoryContext(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "s-4", now: T0 },
      defaultConfigPath(),
    );
    expect(read.cache_state).toBe("miss");
  });
});

describe("provenance stamp and validity window", () => {
  function writePref(slug: string, body: string, mtimeSeconds: number): void {
    const path = join(vault, "Brain", "preferences", `pref-${slug}.md`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(
      path,
      [
        "---",
        `id: pref-${slug}`,
        `topic: ${slug}`,
        "principle: p",
        "tier: core",
        "---",
        "",
        body,
      ].join("\n"),
    );
    utimesSync(path, mtimeSeconds, mtimeSeconds);
  }

  test("the cache records the pack's stamp", async () => {
    writePref("stamped", "a body", 1_700_000_000);
    await refreshAnticipatoryCache(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "s-stamp", now: T0 },
      defaultConfigPath(),
    );
    const raw = JSON.parse(
      readFileSync(anticipatoryCachePath(vault, defaultConfigPath(), "s-stamp"), "utf8"),
    ) as Record<string, unknown>;
    const stamp = raw["stamp"] as { tokens: Record<string, string | null>; expires_at: string };
    expect(typeof stamp.tokens[PACK_STAMP_FIELD.brainTree]).toBe("string");
    expect(typeof stamp.expires_at).toBe("string");
  });

  test("editing a Brain note invalidates a warm cache entry and names the reason", async () => {
    writePref("edited", "original body", 1_700_000_000);
    await refreshAnticipatoryCache(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "s-edit", now: T0 },
      defaultConfigPath(),
    );
    expect(
      (
        await readAnticipatoryContext(
          vault,
          {
            searchOperations,
            stampReads,
            ...host(),
            sessionId: "s-edit",
            now: new Date(T0.getTime() + 5_000),
          },
          defaultConfigPath(),
        )
      ).cache_state,
    ).toBe("warm");

    writePref("edited", "a rewritten body of a different length", 1_700_000_500);
    const read = await readAnticipatoryContext(
      vault,
      {
        searchOperations,
        stampReads,
        ...host(),
        sessionId: "s-edit",
        now: new Date(T0.getTime() + 6_000),
      },
      defaultConfigPath(),
    );
    expect(read.cache_state).toBe("miss");
    expect(read.cache_refusal).toBeDefined();
    expect(read.cache_refusal!).toContain(PACK_STAMP_FIELD.brainTree);
  });

  test("a refused entry is served warm again once it is rebuilt", async () => {
    writePref("rebuilt", "original body", 1_700_000_000);
    await refreshAnticipatoryCache(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "s-rebuild", now: T0 },
      defaultConfigPath(),
    );
    writePref("rebuilt", "a rewritten body of a different length", 1_700_000_500);
    const refused = await readAnticipatoryContext(
      vault,
      {
        searchOperations,
        stampReads,
        ...host(),
        sessionId: "s-rebuild",
        now: new Date(T0.getTime() + 6_000),
      },
      defaultConfigPath(),
    );
    expect(refused.cache_state).toBe("miss");

    // The drifted entry must not survive the TTL debounce: a refresh
    // inside the debounce window still rebuilds, because the stamp -
    // not the clock - is the primary invalidator.
    const refreshed = await refreshAnticipatoryCache(
      vault,
      {
        searchOperations,
        stampReads,
        ...host(),
        sessionId: "s-rebuild",
        now: new Date(T0.getTime() + 7_000),
      },
      defaultConfigPath(),
    );
    expect(refreshed.refreshed).toBe(true);
    const read = await readAnticipatoryContext(
      vault,
      {
        searchOperations,
        stampReads,
        ...host(),
        sessionId: "s-rebuild",
        now: new Date(T0.getTime() + 8_000),
      },
      defaultConfigPath(),
    );
    expect(read.cache_state).toBe("warm");
    expect(read.cache_refusal).toBeUndefined();
  });

  test("an expired validity window is refused rather than served, naming the expiry", async () => {
    writePref("expiring", "a body", 1_700_000_000);
    writeFileSync(
      join(vault, "Brain", "_brain.yaml"),
      readFileSync(join(vault, "Brain", "_brain.yaml"), "utf8") +
        "\nintegrity:\n  pack_validity_seconds: 60\n",
    );
    await refreshAnticipatoryCache(
      vault,
      {
        searchOperations,
        stampReads,
        ...host(),
        sessionId: "s-expire",
        now: T0,
        ttlSeconds: 3_600,
      },
      defaultConfigPath(),
    );
    const read = await readAnticipatoryContext(
      vault,
      {
        searchOperations,
        stampReads,
        ...host(),
        sessionId: "s-expire",
        now: new Date(T0.getTime() + 61_000),
        ttlSeconds: 3_600,
      },
      defaultConfigPath(),
    );
    expect(read.cache_state).toBe("miss");
    expect(read.cache_refusal).toBeDefined();
    expect(read.cache_refusal!).toContain("2026-06-10T12:01:00.000Z");
  });

  test("a cache file written under the previous schema reads as a miss", async () => {
    const path = anticipatoryCachePath(vault, defaultConfigPath(), "s-legacy");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(
      path,
      `${JSON.stringify(
        {
          schema: "o2b.anticipatory.v1",
          root_session_id: "s-legacy",
          session_id: "s-legacy",
          generated_at: T0.toISOString(),
          max_tokens: 2_000,
          context: { items: [], session_hits: [] },
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    const read = await readAnticipatoryContext(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "s-legacy", now: T0 },
      defaultConfigPath(),
    );
    expect(read.cache_state).toBe("miss");
  });

  test("a cache file with no stamp at all reads as a miss, never as an unstamped hit", async () => {
    const path = anticipatoryCachePath(vault, defaultConfigPath(), "s-unstamped");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(
      path,
      `${JSON.stringify(
        {
          schema: ANTICIPATORY_SCHEMA_VERSION,
          root_session_id: "s-unstamped",
          session_id: "s-unstamped",
          generated_at: T0.toISOString(),
          max_tokens: 2_000,
          context: { items: [], session_hits: [] },
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    const read = await readAnticipatoryContext(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "s-unstamped", now: T0 },
      defaultConfigPath(),
    );
    expect(read.cache_state).toBe("miss");
  });
});

describe("hook integration", () => {
  test("a UserPromptSubmit lifecycle event warms the cache fail-soft", async () => {
    await captureSessionLifecycleEvent(
      vault,
      {
        hook_event_name: "UserPromptSubmit",
        session_id: "hook-1",
        cwd: "/work",
        prompt: "plain prompt with no markers",
      },
      {
        readDeviceId,
        searchOperations,
        stampReads,
        policy: testRulePolicy,
        ...host(),
        configPath: defaultConfigPath(),
        env: process.env,
        agent: "tester",
        now: T0,
      },
    );
    const read = await readAnticipatoryContext(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "hook-1", now: T0 },
      defaultConfigPath(),
    );
    expect(read.cache_state).toBe("warm");
  });

  test("dry runs never write the cache", async () => {
    await captureSessionLifecycleEvent(
      vault,
      {
        hook_event_name: "UserPromptSubmit",
        session_id: "hook-2",
        cwd: "/work",
        prompt: "plain prompt",
      },
      {
        readDeviceId,
        searchOperations,
        stampReads,
        policy: testRulePolicy,
        ...host(),
        configPath: defaultConfigPath(),
        env: process.env,
        agent: "tester",
        now: T0,
        dryRun: true,
      },
    );
    const read = await readAnticipatoryContext(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "hook-2", now: T0 },
      defaultConfigPath(),
    );
    expect(read.cache_state).toBe("miss");
  });
});

// ----- A4: the cache keys on the ENFORCED scope, not the requested one ----

describe("owner scope in the cache key", () => {
  /**
   * The two writers that warm the cache (the session-lifecycle hook and
   * `o2b brain anticipate --refresh`) pass no scope; the MCP tool passes
   * one unconditionally, because `coerceAgentScope(ctx, args, true)` falls
   * back to `resolveAgentName`, which always returns a string. Keying the
   * filename on the REQUESTED scope therefore made every MCP read a
   * permanent miss on a default vault, rebuilding a full `packContext` on
   * each call - an observable behaviour change with the gate off.
   */
  test("a hook-warmed cache is warm for a scoped MCP read under the default gate", async () => {
    const warmed = await refreshAnticipatoryCache(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "s-scope", now: T0 },
      defaultConfigPath(),
    );
    expect(warmed.refreshed).toBe(true);

    const read = await readAnticipatoryContext(
      vault,
      {
        searchOperations,
        stampReads,
        ...host(),
        sessionId: "s-scope",
        now: T0,
        agentScope: "agent-a",
      },
      defaultConfigPath(),
    );
    expect(read.cache_state).toBe("warm");
  });

  test("the hook-written path and the scoped read path are the same file", () => {
    const hookPath = anticipatoryCachePath(vault, defaultConfigPath(), "root-1");
    expect(anticipatoryCachePath(vault, defaultConfigPath(), "root-1", "agent-a")).toBe(hookPath);
    expect(anticipatoryCachePath(vault, defaultConfigPath(), "root-1", "agent-b")).toBe(hookPath);
  });

  test("a second scoped read does not rebuild what the first one already had", async () => {
    await refreshAnticipatoryCache(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "s-twice", now: T0 },
      defaultConfigPath(),
    );
    for (const scope of ["agent-a", "agent-b"]) {
      expect(
        (
          await readAnticipatoryContext(
            vault,
            {
              searchOperations,
              stampReads,
              ...host(),
              sessionId: "s-twice",
              now: T0,
              agentScope: scope,
            },
            defaultConfigPath(),
          )
        ).cache_state,
      ).toBe("warm");
    }
  });
});

/**
 * Window-derived default budget (t_a567cc12, B4): when the operator
 * declares a context window - the vault's `context:` block or the
 * environment override - the default budget becomes a window fraction,
 * floored at the historical 2_000, so it only ever scales UP. With
 * nothing resolvable the 2_000 default stands byte-identically, and a
 * budget the derivation decided is disclosed on the results that used it
 * (`derivedMaxTokens` / `derived_max_tokens`); an explicit `maxTokens`
 * input stays first-class and is never disclosed as derived.
 */
describe("window-derived default budget", () => {
  const ENV_KEY = "OPEN_SECOND_BRAIN_MODEL_CONTEXT_WINDOW";
  let savedEnv: string | undefined;

  function writeContextWindow(contents: string): void {
    writeFileSync(join(vault, "Brain", "_brain.yaml"), contents);
  }

  function restoreEnv(): void {
    if (savedEnv === undefined) delete process.env[ENV_KEY];
    else process.env[ENV_KEY] = savedEnv;
    savedEnv = undefined;
  }

  test("a declared window scales the default budget above the floor", async () => {
    writeContextWindow("schema_version: 1\ncontext:\n  window_tokens: 1000000\n");
    const result = await refreshAnticipatoryCache(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "s-win", now: T0 },
      defaultConfigPath(),
    );
    expect(result.refreshed).toBe(true);
    expect(result.derivedMaxTokens).toBe(10_000);
    const raw = JSON.parse(
      readFileSync(anticipatoryCachePath(vault, defaultConfigPath(), result.rootSessionId), "utf8"),
    ) as { max_tokens: number };
    expect(raw.max_tokens).toBe(10_000);
  });

  test("the floor keeps a small declared window at today's default", async () => {
    writeContextWindow("schema_version: 1\ncontext:\n  window_tokens: 100000\n");
    const result = await refreshAnticipatoryCache(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "s-floor", now: T0 },
      defaultConfigPath(),
    );
    // At the floor the derivation answered with the historical constant,
    // so there is nothing derived to disclose and nothing observable
    // changed.
    expect(result.derivedMaxTokens).toBeUndefined();
    const raw = JSON.parse(
      readFileSync(anticipatoryCachePath(vault, defaultConfigPath(), result.rootSessionId), "utf8"),
    ) as { max_tokens: number };
    expect(raw.max_tokens).toBe(2_000);
  });

  test("the environment override scales the budget", async () => {
    savedEnv = process.env[ENV_KEY];
    process.env[ENV_KEY] = "500000";
    try {
      const result = await refreshAnticipatoryCache(
        vault,
        { searchOperations, stampReads, ...host(), sessionId: "s-env", now: T0 },
        defaultConfigPath(),
      );
      expect(result.derivedMaxTokens).toBe(5_000);
    } finally {
      restoreEnv();
    }
  });

  test("an explicit maxTokens wins and is not disclosed as derived", async () => {
    writeContextWindow("schema_version: 1\ncontext:\n  window_tokens: 1000000\n");
    const result = await refreshAnticipatoryCache(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "s-explicit", now: T0, maxTokens: 500 },
      defaultConfigPath(),
    );
    expect(result.derivedMaxTokens).toBeUndefined();
    const raw = JSON.parse(
      readFileSync(anticipatoryCachePath(vault, defaultConfigPath(), result.rootSessionId), "utf8"),
    ) as { max_tokens: number };
    expect(raw.max_tokens).toBe(500);
  });

  test("nothing resolvable keeps the 2_000 default byte-identically", async () => {
    const result = await refreshAnticipatoryCache(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "s-default", now: T0 },
      defaultConfigPath(),
    );
    expect(result.derivedMaxTokens).toBeUndefined();
    const raw = JSON.parse(
      readFileSync(anticipatoryCachePath(vault, defaultConfigPath(), result.rootSessionId), "utf8"),
    ) as { max_tokens: number };
    expect(raw.max_tokens).toBe(2_000);
  });

  test("a broken _brain.yaml fails the derivation soft, and the refresh as always", async () => {
    writeContextWindow("schema_version: 1\ncontext:\n  window_tokens: not-a-number\n");
    const result = await refreshAnticipatoryCache(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "s-broken", now: T0 },
      defaultConfigPath(),
    );
    // The derivation channel never answers for an unreadable config - no
    // budget is disclosed - and the pack build raises on it exactly as it
    // always has, so the fail-soft refresh reports a miss and writes
    // nothing rather than caching a bundle under defaults the operator
    // did not choose.
    expect(result.refreshed).toBe(false);
    expect(result.derivedMaxTokens).toBeUndefined();
  });

  test("the read path discloses the derived budget it answered under", async () => {
    writeContextWindow("schema_version: 1\ncontext:\n  window_tokens: 1000000\n");
    await refreshAnticipatoryCache(
      vault,
      { searchOperations, stampReads, ...host(), sessionId: "s-read", now: T0 },
      defaultConfigPath(),
    );
    const read = await readAnticipatoryContext(
      vault,
      {
        searchOperations,
        stampReads,
        ...host(),
        sessionId: "s-read",
        now: new Date(T0.getTime() + 10_000),
        ttlSeconds: 120,
      },
      defaultConfigPath(),
    );
    expect(read.cache_state).toBe("warm");
    expect(read.derived_max_tokens).toBe(10_000);
  });
});
