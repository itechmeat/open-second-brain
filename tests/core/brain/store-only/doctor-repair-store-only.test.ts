/**
 * `o2b brain doctor --repair` for a preference finding on a switched
 * machine. The doctor reads the preference from the store's fold and
 * reports its dead `evidenced_by` link under the page's `Brain/` path; the
 * fixer then looked for a file at that path, found none (the store holds
 * the page) and skipped the fix as an idempotent no-op, so the finding
 * stayed forever. On a store-only machine the prune is a store write of
 * the preference's evidence field, and nothing is written under `Brain/`.
 *
 * The machine keeps its legacy tree here: on a switched vault whose tree
 * was removed the doctor runs only its store-side checks
 * (`doctor/store-side-pass.ts`) and reports no preference finding to
 * repair.
 */
import { doctorRulePolicy as testRulePolicy } from "../../../helpers/doctor-policy.ts";
import { defaultConfigPath } from "../../../../src/core/config.ts";
import { afterEach, expect, test } from "bun:test";
import { chmodSync, type Dirent, existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { applyRepair, type RepairOutcome } from "../../../../src/core/brain/doctor/repair.ts";
import {
  TRANSPORT_REACH,
  type TransportReach,
} from "../../../../src/core/graph/transport-reach.ts";
import { CHMOD_CANNOT_DENY } from "../../../helpers/platform.ts";
import { REPAIR_CODE } from "../../../../src/core/brain/policy/signals/codes.ts";
import {
  clearOriginChannel,
  ORIGIN_CHANNEL,
  setOriginChannel,
} from "../../../../src/core/origin-channel.ts";
import { storeMemoryPageAt } from "../../../../src/core/rules/memory-pages.ts";
import { acquireLockSync } from "../../../../src/core/brain/sync-lockfile.ts";
import { preferencePath } from "../../../../src/core/brain/paths.ts";
import {
  loadPreference,
  moveToRetired,
  writePreference,
} from "../../../../src/core/rules/preference.ts";
import { appendRecord } from "../../../../src/core/store/appender.ts";
import { SIGNAL_STATE_KIND } from "../../../../src/core/store/fold-signals.ts";
import { readStoreEntities } from "../../../../src/core/store/read/store-entities.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { runMigration } from "../../store-migration/fixtures/migrate.ts";
import { rollback } from "../../store-migration/fixtures/outcome.ts";
import {
  makeMigrationBench,
  type MigrationBench,
} from "../../store-migration/fixtures/migration-env.ts";
import { restrictToOwner } from "../../../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStamp } from "../../../helpers/host-inputs.ts";
import { diagnosticHost } from "../../../helpers/diagnostic-host.ts";
import { searchOperations } from "../../../helpers/search-ports.ts";

let bench: MigrationBench | null = null;
afterEach(() => {
  bench?.cleanup();
  bench = null;
});

test("a dead evidenced_by of a stored preference is pruned in the store", () => {
  bench = makeMigrationBench("o2b-doctor-repair-");
  const { vault } = bench;
  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  writePreference(
    vault,
    {
      slug: "gamma",
      topic: "gamma",
      principle: "rule",
      created_at: "2026-05-14T10:00:00Z",
      unconfirmed_until: "2026-05-28T10:00:00Z",
      status: "unconfirmed",
      evidenced_by: ["[[sig-never-existed]]"],
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    },
  );
  const legacyPage = join(vault, "Brain", "preferences", "pref-gamma.md");
  expect(existsSync(legacyPage)).toBe(false);
  expect(loadPreference(vault, "gamma")?.evidenced_by).toEqual(["[[sig-never-existed]]"]);

  const preview = applyRepair(vault, {
    searchOperations,
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    readIndexStamp: attestationIndexStamp,
    host: diagnosticHost,
    protectToOwner: restrictToOwner,
    env: process.env,
    dryRun: true,
    now: new Date("2026-07-18T12:00:00Z"),
    configPath: defaultConfigPath(),
  });
  const planned = preview.applied.filter((f) => f.code === REPAIR_CODE.orphanedReference);
  expect(planned.map((f) => f.target)).toEqual([
    "Brain/preferences/pref-gamma.md::_evidenced_by::sig-never-existed",
  ]);
  expect(planned[0]!.diff).toContain('- _evidenced_by: ["[[sig-never-existed]]"]');
  expect(planned[0]!.diff).toContain("+ _evidenced_by: []");

  const out = applyRepair(vault, {
    searchOperations,
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    readIndexStamp: attestationIndexStamp,
    host: diagnosticHost,
    protectToOwner: restrictToOwner,
    env: process.env,
    dryRun: false,
    now: new Date("2026-07-18T12:00:00Z"),
    configPath: defaultConfigPath(),
  });
  expect(out.applied.map((f) => f.target)).toContain(planned[0]!.target);
  expect(loadPreference(vault, "gamma")?.evidenced_by).toEqual([]);
  expect(existsSync(legacyPage)).toBe(false);
  const again = applyRepair(vault, {
    searchOperations,
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    readIndexStamp: attestationIndexStamp,
    host: diagnosticHost,
    protectToOwner: restrictToOwner,
    env: process.env,
    dryRun: false,
    now: new Date("2026-07-18T12:05:00Z"),
    configPath: defaultConfigPath(),
  });
  expect(again.applied.filter((f) => f.code === REPAIR_CODE.orphanedReference)).toEqual([]);
});

test("a held private preference stays private when its evidence is pruned", () => {
  bench = makeMigrationBench("o2b-doctor-repair-private-");
  const { vault } = bench;
  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  // The preference was first written with a private region, so the store
  // holds it in `private/`. A later edit drops the region: its fields now
  // carry no privacy marker, and the preference stays private, one entity
  // in one partition.
  const base = {
    slug: "delta",
    topic: "delta",
    created_at: "2026-05-14T10:00:00Z",
    unconfirmed_until: "2026-05-28T10:00:00Z",
    status: "unconfirmed" as const,
    evidenced_by: ["[[sig-never-existed]]"],
  };
  writePreference(
    vault,
    { ...base, principle: "rule <private>home address</private>" },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    },
  );
  writePreference(
    vault,
    { ...base, principle: "rule" },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      overwrite: true,
      configPath: defaultConfigPath(),
    },
  );
  const ofDelta = () =>
    bench!.records().filter((r) => JSON.stringify(r.body).includes('"pref-delta"'));
  expect(ofDelta().length).toBeGreaterThan(1);
  expect(ofDelta().every((r) => r.partition === "private")).toBe(true);

  const before = ofDelta().length;
  const out = applyRepair(vault, {
    searchOperations,
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    readIndexStamp: attestationIndexStamp,
    host: diagnosticHost,
    protectToOwner: restrictToOwner,
    env: process.env,
    dryRun: false,
    now: new Date("2026-07-18T12:00:00Z"),
    configPath: defaultConfigPath(),
  });
  expect(out.applied.map((f) => f.target)).toContain(
    "Brain/preferences/pref-delta.md::_evidenced_by::sig-never-existed",
  );
  expect(loadPreference(vault, "delta")?.evidenced_by).toEqual([]);
  const after = ofDelta();
  expect(after.length).toBeGreaterThan(before);
  expect(after.every((r) => r.partition === "private")).toBe(true);
});

/** Three rules with a dead link; the private part of the store holds the middle one. */
function threeRules(): { vault: string; repair: (reach: TransportReach) => RepairOutcome } {
  bench = makeMigrationBench("o2b-doctor-repair-failed-");
  const { vault } = bench;
  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  for (const slug of ["alpha", "delta", "zeta"]) {
    writePreference(
      vault,
      {
        slug,
        topic: slug,
        principle: slug === "delta" ? "rule <private>home address</private>" : "rule",
        created_at: "2026-05-14T10:00:00Z",
        unconfirmed_until: "2026-05-28T10:00:00Z",
        status: "unconfirmed",
        evidenced_by: ["[[sig-never-existed]]"],
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      },
    );
  }
  const repair = (reach: TransportReach): RepairOutcome =>
    applyRepair(vault, {
      searchOperations,
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readIndexStamp: attestationIndexStamp,
      host: diagnosticHost,
      protectToOwner: restrictToOwner,
      env: process.env,
      dryRun: false,
      now: new Date("2026-07-18T12:00:00Z"),
      configPath: defaultConfigPath(),
      consent: "caller-apply",
      reach,
    });
  return { vault, repair };
}

const pruneOf = (slug: string): string =>
  `Brain/preferences/pref-${slug}.md::_evidenced_by::sig-never-existed`;

/** The files of one part of the store. */
function filesOf(partition: "private" | "shared"): string[] {
  const root = bench!.storeRoot;
  return (readdirSync(root, { recursive: true, withFileTypes: true }) as Dirent[])
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => relative(root, path).split(sep).includes(partition));
}

test.skipIf(CHMOD_CANNOT_DENY)(
  "a fix whose write fails is named as failed, and the others are made and listed",
  () => {
    const { vault, repair } = threeRules();
    const shards = filesOf("private").filter((path) => path.endsWith(".jsonl"));
    expect(shards.length).toBeGreaterThan(0);
    for (const shard of shards) chmodSync(shard, 0o400);
    const out = repair(TRANSPORT_REACH.local);
    for (const shard of shards) chmodSync(shard, 0o600);
    expect(out.applied.map((f) => f.target)).toEqual([pruneOf("alpha"), pruneOf("zeta")]);
    expect(out.applied.every((f) => f.logPath !== undefined)).toBe(true);
    expect(out.leftForLater?.map((f) => [f.target, f.failed])).toEqual([[pruneOf("delta"), true]]);
    expect(out.leftForLater?.[0]?.reason).toContain("the brain store write failed");
    expect(out.consent).toBe("caller-apply");
    expect(loadPreference(vault, "delta")?.evidenced_by).toEqual(["[[sig-never-existed]]"]);

    const later = repair(TRANSPORT_REACH.local);
    expect(later.applied.map((f) => f.target)).toEqual([pruneOf("delta")]);
    expect(later.leftForLater).toBeUndefined();
  },
);

test.skipIf(CHMOD_CANNOT_DENY)(
  "below local reach a failed write names no file, and a private rule is not mentioned",
  () => {
    const { repair } = threeRules();
    const shards = filesOf("shared").filter((path) => path.endsWith(".jsonl"));
    for (const shard of shards) chmodSync(shard, 0o400);
    const out = repair(TRANSPORT_REACH.remote);
    for (const shard of shards) chmodSync(shard, 0o600);
    expect(out.applied).toEqual([]);
    expect(out.leftForLater?.map((f) => [f.target, f.failed])).toEqual([
      [pruneOf("alpha"), true],
      [pruneOf("zeta"), true],
    ]);
    const told = JSON.stringify(out);
    expect(told).not.toContain("delta");
    expect(told).not.toContain(bench!.storeRoot);
    expect(told).not.toContain("EACCES");
  },
);

test("the prune writes nothing while the fold it reads may miss a record", () => {
  bench = makeMigrationBench("o2b-doctor-repair-gap-");
  const { vault } = bench;
  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  writePreference(
    vault,
    {
      slug: "gamma",
      topic: "gamma",
      principle: "rule",
      created_at: "2026-05-14T10:00:00Z",
      unconfirmed_until: "2026-05-28T10:00:00Z",
      status: "unconfirmed",
      evidenced_by: ["[[sig-never-existed]]"],
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    },
  );

  // A peer's events shard, read once, then gone: whatever it held is
  // unknown to this read.
  const peerShard = appendRecord(openStore({ root: bench.storeRoot, device: "dev-b" }), {
    partition: "shared",
    stream: "events",
    kind: SIGNAL_STATE_KIND,
    agent: "u",
    body: { authority: "human", signal: "sig-elsewhere", fields: { topic: "elsewhere" } },
  }).path;
  readStoreEntities();
  rmSync(peerShard);

  const out = applyRepair(vault, {
    searchOperations,
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    readIndexStamp: attestationIndexStamp,
    host: diagnosticHost,
    protectToOwner: restrictToOwner,
    env: process.env,
    dryRun: false,
    now: new Date("2026-07-18T12:00:00Z"),
    configPath: defaultConfigPath(),
  });
  expect(out.applied.filter((f) => f.code === REPAIR_CODE.orphanedReference)).toEqual([]);
  expect(loadPreference(vault, "gamma")?.evidenced_by).toEqual(["[[sig-never-existed]]"]);
  // The finding stands, so the outcome names the fix it did not make.
  expect(out.leftForLater?.map((f) => f.target)).toEqual([
    "Brain/preferences/pref-gamma.md::_evidenced_by::sig-never-existed",
  ]);
});

test("a stored preference another process holds is left for a later run", () => {
  bench = makeMigrationBench("o2b-doctor-repair-held-");
  const { vault } = bench;
  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  const ports = { policy: testRulePolicy, platformDirsEnv: processDirsEnv() };
  writePreference(
    vault,
    {
      slug: "gamma",
      topic: "gamma",
      principle: "rule",
      created_at: "2026-05-14T10:00:00Z",
      unconfirmed_until: "2026-05-28T10:00:00Z",
      status: "unconfirmed",
      evidenced_by: ["[[sig-never-existed]]"],
    },
    { ...ports, configPath: defaultConfigPath() },
  );
  const page = preferencePath(vault, "gamma");
  const lock = acquireLockSync(
    testRulePolicy.preferenceLockTarget(page, "gamma", true, ports.platformDirsEnv),
  );
  try {
    const out = applyRepair(vault, {
      ...ports,
      searchOperations,
      readIndexStamp: attestationIndexStamp,
      host: diagnosticHost,
      protectToOwner: restrictToOwner,
      env: process.env,
      dryRun: false,
      now: new Date("2026-07-18T12:00:00Z"),
      configPath: defaultConfigPath(),
    });
    expect(out.leftForLater?.map((f) => f.code)).toEqual([REPAIR_CODE.orphanedReference]);
    expect(loadPreference(vault, "gamma")?.evidenced_by).toEqual(["[[sig-never-existed]]"]);
  } finally {
    lock.release();
  }
});

const PROSE_RULE = {
  slug: "epsilon",
  topic: "epsilon",
  principle: "rule",
  created_at: "2026-05-14T10:00:00Z",
  unconfirmed_until: "2026-05-28T10:00:00Z",
  status: "unconfirmed" as const,
  howToApply: "Ask before acting.",
};
const PROSE_PAGE = "Brain/preferences/pref-epsilon.md";

test("a pruned evidence link leaves the stored prose of the preference too", () => {
  bench = makeMigrationBench("o2b-doctor-repair-prose-");
  const { vault } = bench;
  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  // Guidance makes the page body prose the fold stores as `text`, with the
  // `## Origin` list it was written with.
  writePreference(
    vault,
    { ...PROSE_RULE, evidenced_by: ["[[sig-never-existed]]"] },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    },
  );
  expect(storeMemoryPageAt(vault, PROSE_PAGE)?.body).toContain("[[sig-never-existed]]");

  const out = applyRepair(vault, {
    searchOperations,
    policy: testRulePolicy,
    platformDirsEnv: processDirsEnv(),
    readIndexStamp: attestationIndexStamp,
    host: diagnosticHost,
    protectToOwner: restrictToOwner,
    env: process.env,
    dryRun: false,
    now: new Date("2026-07-18T12:00:00Z"),
    configPath: defaultConfigPath(),
  });
  expect(out.applied.map((f) => f.target)).toContain(
    `${PROSE_PAGE}::_evidenced_by::sig-never-existed`,
  );
  expect(loadPreference(vault, "epsilon")?.evidenced_by).toEqual([]);
  const body = storeMemoryPageAt(vault, PROSE_PAGE)?.body ?? "";
  expect(body).not.toContain("sig-never-existed");
  expect(body).toContain("Ask before acting.");
});

test("a rewrite that changes the evidence list re-renders the Origin of the stored prose", () => {
  bench = makeMigrationBench("o2b-pref-prose-origin-");
  const { vault } = bench;
  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  writePreference(
    vault,
    { ...PROSE_RULE, evidenced_by: ["[[sig-first]]"] },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    },
  );
  // A later rewrite without guidance (a dream refresh, a merge) carries a
  // longer evidence list: the prose keeps its guidance, and its Origin
  // follows the list.
  const { howToApply: _guidance, ...withoutGuidance } = PROSE_RULE;
  writePreference(
    vault,
    { ...withoutGuidance, evidenced_by: ["[[sig-first]]", "[[sig-second]]"] },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      overwrite: true,
      configPath: defaultConfigPath(),
    },
  );
  const body = storeMemoryPageAt(vault, PROSE_PAGE)?.body ?? "";
  expect(body).toContain("- [[sig-first]]");
  expect(body).toContain("- [[sig-second]]");
  expect(body).toContain("Ask before acting.");

  writePreference(
    vault,
    { ...withoutGuidance, evidenced_by: [] },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      overwrite: true,
      configPath: defaultConfigPath(),
    },
  );
  const emptied = storeMemoryPageAt(vault, PROSE_PAGE)?.body ?? "";
  expect(emptied).not.toContain("## Origin");
  expect(emptied).toContain("Ask before acting.");
});

test("the pruned evidence list stays the agent's, so a later dream refresh supersedes it", () => {
  bench = makeMigrationBench("o2b-doctor-repair-authority-");
  const { vault } = bench;
  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  const rule = {
    slug: "zeta",
    topic: "zeta",
    principle: "rule",
    created_at: "2026-05-14T10:00:00Z",
    unconfirmed_until: "2026-05-28T10:00:00Z",
    status: "unconfirmed" as const,
  };
  writePreference(
    vault,
    { ...rule, evidenced_by: ["[[sig-never-existed]]"] },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    },
  );
  // A person runs the repair: the CLI is the human channel.
  setOriginChannel(ORIGIN_CHANNEL.cli);
  try {
    applyRepair(vault, {
      searchOperations,
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readIndexStamp: attestationIndexStamp,
      host: diagnosticHost,
      protectToOwner: restrictToOwner,
      env: process.env,
      dryRun: false,
      now: new Date("2026-07-18T12:00:00Z"),
      configPath: defaultConfigPath(),
    });
  } finally {
    clearOriginChannel();
  }
  expect(loadPreference(vault, "zeta")?.evidenced_by).toEqual([]);
  const ofZeta = bench
    .records()
    .filter((r) => r.body["preference"] === "pref-zeta" && r.kind === "preference-set");
  const pruned = ofZeta.at(-1)!;
  expect(pruned.body["authority"]).toBe("agent");
  expect(Object.keys(pruned.body["fields"] as object)).toEqual(["evidenced_by"]);

  // A dream refresh (an agent write) carries new evidence: it wins.
  writePreference(
    vault,
    { ...rule, evidenced_by: ["[[sig-later]]"] },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      overwrite: true,
      authority: "agent",
      configPath: defaultConfigPath(),
    },
  );
  expect(loadPreference(vault, "zeta")?.evidenced_by).toEqual(["[[sig-later]]"]);
});

test("a heading inside a fenced example of the guidance is not the Origin section", () => {
  bench = makeMigrationBench("o2b-pref-prose-fence-");
  const { vault } = bench;
  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  const guidance = [
    "Write the page like this:",
    "",
    "```md",
    "## Origin",
    "",
    "- [[sig-example]]",
    "```",
    "",
    "~~~",
    "## Recent applications",
    "~~~",
    "",
    "Then ask before acting.",
  ].join("\n");
  writePreference(
    vault,
    { ...PROSE_RULE, howToApply: guidance, evidenced_by: ["[[sig-first]]"] },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    },
  );
  const { howToApply: _guidance, ...withoutGuidance } = PROSE_RULE;
  writePreference(
    vault,
    { ...withoutGuidance, evidenced_by: ["[[sig-first]]", "[[sig-second]]"] },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      overwrite: true,
      configPath: defaultConfigPath(),
    },
  );
  const body = storeMemoryPageAt(vault, PROSE_PAGE)?.body ?? "";
  expect(body).toContain("- [[sig-second]]");
  expect(body).toContain("```md\n## Origin\n\n- [[sig-example]]\n```");
  expect(body).toContain("~~~\n## Recent applications\n~~~");
  expect(body).toContain("Then ask before acting.");
});

const RETIRE_AT = new Date("2026-07-01T00:00:00Z");

function retireRule(vault: string, slug: string): void {
  moveToRetired(vault, preferencePath(vault, slug), "stale-no-evidence", {
    now: RETIRE_AT,
    retired_by: "[[Brain/log/2026-07-01]]",
    authority: "agent",
  });
}

/** The `## Origin` bullets of a page body, in order. */
function originBullets(body: string): string[] {
  const at = body.indexOf("## Origin");
  if (at === -1) return [];
  const section = body.slice(at).split(/\n(?=#{1,2} )/)[0]!;
  return section.split("\n").filter((line) => line.startsWith("- [["));
}

test("a retired rule whose prose an earlier release stored with its list shows the pruned list", () => {
  bench = makeMigrationBench("o2b-doctor-repair-retired-");
  const { vault } = bench;
  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  writePreference(
    vault,
    { ...PROSE_RULE, slug: "eta", evidenced_by: ["[[sig-never-existed]]"] },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    },
  );
  retireRule(vault, "eta");
  // The previous release stored the prose with the Origin list in it.
  const oldText = [
    "## Origin",
    "",
    "- [[sig-never-existed]]",
    "",
    "## How to apply",
    "",
    "Ask before acting.",
    "",
    "## Retired",
    "",
    "Reason: `stale-no-evidence`",
  ].join("\n");
  appendRecord(bench.store(), {
    partition: "shared",
    stream: "events",
    kind: "preference-set",
    agent: "u",
    body: { authority: "human", preference: "pref-eta", fields: { text: oldText } },
  });
  const page = "Brain/retired/ret-eta.md";
  expect(storeMemoryPageAt(vault, page)?.body).toContain("- [[sig-never-existed]]");

  setOriginChannel(ORIGIN_CHANNEL.cli);
  try {
    const out = applyRepair(vault, {
      searchOperations,
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      readIndexStamp: attestationIndexStamp,
      host: diagnosticHost,
      protectToOwner: restrictToOwner,
      env: process.env,
      dryRun: false,
      now: new Date("2026-07-18T12:00:00Z"),
      configPath: defaultConfigPath(),
    });
    expect(out.applied.map((f) => f.target)).toContain(`${page}::_evidenced_by::sig-never-existed`);
  } finally {
    clearOriginChannel();
  }
  const body = storeMemoryPageAt(vault, page)?.body ?? "";
  expect(body).not.toContain("sig-never-existed");
  expect(body).toContain("Ask before acting.");
  expect(body).toContain("## Retired");
  expect(body).toContain("Reason: `stale-no-evidence`");
});

test("a rule retired by this release shows its evidence list beside its prose and Retired section", () => {
  bench = makeMigrationBench("o2b-pref-retired-origin-");
  const { vault } = bench;
  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  writePreference(
    vault,
    {
      ...PROSE_RULE,
      slug: "theta",
      evidenced_by: ["[[sig-a]]", "[[sig-b]]"],
    },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    },
  );
  retireRule(vault, "theta");
  const body = storeMemoryPageAt(vault, "Brain/retired/ret-theta.md")?.body ?? "";
  expect(originBullets(body)).toEqual(["- [[sig-a]]", "- [[sig-b]]"]);
  expect(body.match(/^## Origin$/gm)).toHaveLength(1);
  expect(body).toContain("Ask before acting.");
  expect(body.match(/^## Retired$/gm)).toHaveLength(1);
});

test("a retired rule keeps its list, prose and Retired section through a rollback and a new migration", () => {
  bench = makeMigrationBench("o2b-pref-retired-roundtrip-");
  const { vault } = bench;
  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  writePreference(
    vault,
    { ...PROSE_RULE, slug: "iota", evidenced_by: ["[[sig-a]]"] },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    },
  );
  retireRule(vault, "iota");
  const before = storeMemoryPageAt(vault, "Brain/retired/ret-iota.md")?.body ?? "";

  rollback(vault);
  const file = readFileSync(join(vault, "Brain", "retired", "ret-iota.md"), "utf8");
  expect(originBullets(file)).toEqual(["- [[sig-a]]"]);
  expect(file).toContain("Ask before acting.");
  expect(file.match(/^## Retired$/gm)).toHaveLength(1);

  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  const after = storeMemoryPageAt(vault, "Brain/retired/ret-iota.md")?.body ?? "";
  // The same page, up to the final newline the file writer adds.
  expect(after.trimEnd()).toBe(before.trimEnd());
  expect(originBullets(after)).toEqual(["- [[sig-a]]"]);
});

/** The options of an applying repair whose `now` is read once, between the plan and the first write. */
function repairWithStep(afterPlan: () => void, policy: typeof testRulePolicy = testRulePolicy) {
  return {
    searchOperations,
    policy,
    platformDirsEnv: processDirsEnv(),
    readIndexStamp: attestationIndexStamp,
    host: diagnosticHost,
    protectToOwner: restrictToOwner,
    env: process.env,
    dryRun: false,
    configPath: defaultConfigPath(),
    get now() {
      afterPlan();
      return new Date("2026-07-18T12:00:00Z");
    },
  };
}

/** A rule whose one evidence link is dead, on a switched machine with a peer's shard. */
function deadEvidenceBesidePeer(prefix: string): { vault: string; peerShard: string } {
  bench = makeMigrationBench(prefix);
  const { vault } = bench;
  expect(runMigration(vault, { settleMs: 0, configPath: defaultConfigPath() }).ok).toBe(true);
  writePreference(
    vault,
    { ...PROSE_RULE, slug: "gamma", evidenced_by: ["[[sig-never-existed]]"] },
    {
      policy: testRulePolicy,
      platformDirsEnv: processDirsEnv(),
      configPath: defaultConfigPath(),
    },
  );
  const peerShard = appendRecord(openStore({ root: bench.storeRoot, device: "dev-b" }), {
    partition: "shared",
    stream: "events",
    kind: SIGNAL_STATE_KIND,
    agent: "u",
    body: { authority: "human", signal: "sig-elsewhere", fields: { topic: "elsewhere" } },
  }).path;
  readStoreEntities();
  const preview = applyRepair(vault, {
    ...repairWithStep(() => {}),
    dryRun: true,
  });
  // The repair is planned: what follows judges the write, not the plan.
  expect(preview.applied.map((f) => f.target)).toContain(
    "Brain/preferences/pref-gamma.md::_evidenced_by::sig-never-existed",
  );
  return { vault, peerShard };
}

test("a shard lost between the plan and the write leaves the evidence alone", () => {
  const { vault, peerShard } = deadEvidenceBesidePeer("o2b-doctor-repair-late-gap-");
  let steps = 0;
  const out = applyRepair(
    vault,
    repairWithStep(() => {
      steps += 1;
      rmSync(peerShard);
    }),
  );
  expect(steps).toBe(1);
  expect(out.applied.filter((f) => f.code === REPAIR_CODE.orphanedReference)).toEqual([]);
  expect(out.leftForLater?.map((f) => f.code)).toEqual([REPAIR_CODE.orphanedReference]);
  expect(loadPreference(vault, "gamma")?.evidenced_by).toEqual(["[[sig-never-existed]]"]);
});

test("a rule another machine changes while its repair is derived keeps that change", () => {
  const { vault } = deadEvidenceBesidePeer("o2b-doctor-repair-second-writer-");
  const theirs = ["[[sig-never-existed]]", "[[sig-elsewhere]]"];
  let planned = false;
  let arrived = 0;
  const policy: typeof testRulePolicy = {
    ...testRulePolicy,
    collectAllBasenames: (...args) => {
      const names = testRulePolicy.collectAllBasenames(...args);
      if (planned && arrived === 0) {
        arrived += 1;
        appendRecord(openStore({ root: bench!.storeRoot, device: "dev-b" }), {
          partition: "shared",
          stream: "events",
          kind: "preference-set",
          agent: "u",
          body: { authority: "agent", preference: "pref-gamma", fields: { evidenced_by: theirs } },
        });
      }
      return names;
    },
  };
  const out = applyRepair(
    vault,
    repairWithStep(() => {
      planned = true;
    }, policy),
  );
  expect(arrived).toBe(1);
  expect(out.applied.filter((f) => f.code === REPAIR_CODE.orphanedReference)).toEqual([]);
  expect(out.leftForLater?.map((f) => f.code)).toEqual([REPAIR_CODE.orphanedReference]);
  expect(loadPreference(vault, "gamma")?.evidenced_by).toEqual(theirs);
});
