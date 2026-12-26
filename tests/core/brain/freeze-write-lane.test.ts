import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * What a freeze actually holds, and the one thing it deliberately does
 * not (who-wrote-what, Task C).
 *
 * The freeze lives inside `assertVaultIdentityForWrite`, which every
 * content writer in `src/core/brain/` already passes. These tests drive
 * the real writers rather than the guard, because "the guard throws" is
 * a property of one function and "a frozen vault refuses note writes" is
 * the property the feature claims. The audit lane is asserted the same
 * way: `appendLogEvent` must still land, or the freeze erases the record
 * of itself.
 */

import { doctorRulePolicy as testRulePolicy } from "../../helpers/doctor-policy.ts";
import { processDirsEnv } from "../../../src/core/runtime/platform-dirs.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { freezeVault } from "../../../src/core/brain/policy/freeze.ts";
import {
  VaultFrozenError,
  WRITE_LANE,
  resetFreezeMarkerCache,
} from "../../../src/core/store/freeze-gate.ts";
import { appendLogEvent } from "../../../src/core/brain/log.ts";
import { createNote } from "../../../src/core/brain/notes/create-note.ts";
import { brainDirs, brainDirsForWrite } from "../../../src/core/brain/paths.ts";
import { appendPrefAudit } from "../../../src/core/rules/pref-audit.ts";
import { restoreSnapshot } from "../../../src/core/snapshots/snapshot.ts";
import { applyWriteBatch } from "../../../src/core/brain/notes/write-batch.ts";
import { resetVaultIdentityPins } from "../../../src/core/brain/vault-identity.ts";
import { resolveDeviceId } from "../../../src/core/config.ts";
import { applyRepair } from "../../../src/core/brain/doctor/repair.ts";
import {
  applyRemediation,
  collectWidePermissions,
  planRemediation,
} from "../../../src/core/brain/doctor/health/remediation.ts";
import { openInstall } from "../../../src/core/install/index.ts";
import { PAYLOAD_GC_GRACE_MS, PayloadRegistry } from "../../../src/core/brain/payload-registry.ts";
import { payloadPath } from "../../../src/core/state/machine-state-paths.ts";
import { restrictToOwner } from "../../../src/core/runtime/owner-acl.ts";
import { runHealEnrichment } from "../../../src/core/upkeep/heal-run.ts";
import { writeHealthBaseline } from "../../../src/core/upkeep/health-baseline.ts";
import { applyHygienePlan } from "../../../src/core/upkeep/hygiene/apply.ts";
import { buildHygienePlan } from "../../../src/core/upkeep/hygiene/plan.ts";
import { runHygieneScan } from "../../../src/core/upkeep/hygiene/scan.ts";
import { lintConsolidate } from "../../../src/core/upkeep/lint-consolidate.ts";
import { runMaintenance } from "../../../src/core/upkeep/maintenance/lane.ts";
import { runRelinkAnchors } from "../../../src/core/upkeep/maintenance/relink-anchors-task.ts";
import { mergePage } from "../../../src/core/upkeep/page-dedup.ts";
import { collectPayloadGarbage } from "../../../src/core/upkeep/payload-inventory.ts";
import { runBrainWatchdog } from "../../../src/core/upkeep/watchdog.ts";
import { attestationIndexStamp } from "../../helpers/host-inputs.ts";
import { diagnosticHost } from "../../helpers/diagnostic-host.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";
import { searchOperations } from "../../helpers/search-ports.ts";
import { changedPaths, treeEntries } from "../../helpers/vault-digest.ts";
import {
  hygieneScanPort,
  hygieneGate,
  recompileOperations,
  healthBaselinePort,
  laneRunPlaces,
  machinePlaces,
  settingsPort,
  relinkPort,
  payloadPort,
} from "../../helpers/upkeep-ports.ts";

const { bootstrapBrain } = await openInstall().brain();

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-freeze-lane-"));
  mkdirSync(join(vault, "Brain"), { recursive: true });
  resetFreezeMarkerCache();
  resetVaultIdentityPins();
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
  resetFreezeMarkerCache();
  resetVaultIdentityPins();
});

function freeze(): void {
  freezeVault(vault, {
    agent: "@operator",
    deviceProvider: () => "test-device",
    reason: "migrating the fleet",
  });
}

describe("the content lane while frozen", () => {
  test("brainDirsForWrite refuses, naming the freeze and the way out", () => {
    freeze();
    let raised: unknown;
    try {
      brainDirsForWrite(vault);
    } catch (exc) {
      raised = exc;
    }
    expect(raised).toBeInstanceOf(VaultFrozenError);
    const err = raised as VaultFrozenError;
    expect(err.reason).toBe("migrating the fleet");
    expect(err.by).toBe("@operator");
    expect(err.frozen_at).not.toBe("");
    expect(err.next_command).toBe("o2b brain unfreeze");
  });

  test("createNote refuses and leaves no file behind", () => {
    freeze();
    expect(() =>
      createNote(vault, {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        path: "notes/frozen.md",
        content: "body",
        configPath: defaultConfigPath(),
      }),
    ).toThrow(VaultFrozenError);
    expect(existsSync(join(vault, "notes", "frozen.md"))).toBe(false);
  });

  test("applyWriteBatch refuses before it reads its operations", () => {
    freeze();
    expect(() =>
      applyWriteBatch(vault, [{ kind: "create_note", path: "notes/batch.md", content: "body" }], {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        configPath: defaultConfigPath(),
      }),
    ).toThrow(VaultFrozenError);
    expect(existsSync(join(vault, "notes", "batch.md"))).toBe(false);
  });

  test("appendPrefAudit refuses", () => {
    freeze();
    expect(() =>
      appendPrefAudit(vault, {
        pref_id: "pref-frozen",
        op: "create",
        agent: "@agent",
        revision_before: null,
        revision_after: 1,
        hash_before: null,
        hash_after: "abc",
      }),
    ).toThrow(VaultFrozenError);
  });

  test("restoreSnapshot refuses by name, before it looks the run id up", () => {
    freeze();
    // The run id does not exist. A vault that was NOT frozen would fail
    // with a missing-snapshot error; the freeze has to win, or an
    // operator recovering a frozen vault would silently move bytes.
    let raised: unknown;
    try {
      restoreSnapshot(vault, "20260101T000000Z-abcdef");
    } catch (exc) {
      raised = exc;
    }
    expect(raised).toBeInstanceOf(VaultFrozenError);
  });

  test("the refusal lifts the moment the marker goes", () => {
    freeze();
    expect(() => brainDirsForWrite(vault)).toThrow(VaultFrozenError);
    rmSync(join(vault, "Brain", ".state", "frozen.json"));
    expect(brainDirsForWrite(vault)).toEqual(brainDirs(vault));
  });
});

describe("the audit lane while frozen", () => {
  test("appendLogEvent still lands, so the freeze does not erase its own record", () => {
    freeze();
    const result = appendLogEvent(
      vault,
      {
        timestamp: "2026-09-10T09:00:00Z",
        eventType: "write-refused",
        body: { tool: "brain_create_note", agent: "@agent" },
      },
      { deviceId: "" },
    );
    expect(existsSync(result.logPath)).toBe(true);
    expect(readFileSync(result.logPath, "utf8")).toContain("write-refused");
  });
});

/**
 * The audit lane is an exemption from the freeze, and an exemption
 * spreads by being convenient. This is the bound: six modules ask for
 * it, all of them are the record-keeping the freeze cannot silence, and
 * a seventh asking is a decision somebody has to make in front of this
 * test. The attestation pair joined with the delivery-trust wave: a
 * signed attestation is the store-integrity record itself, so a freeze
 * must not silence it any more than it silences the log.
 */
describe("the audit lane's blast radius", () => {
  const ALLOWED = new Set([
    "src/core/brain/log.ts",
    "src/core/brain/policy/freeze.ts",
    "src/core/audit/attestation/record.ts",
    "src/core/audit/attestation/signing.ts",
    // The migration snapshot (design D11) is taken after the migration has
    // frozen the legacy writers, so it takes the audit lane the migration
    // gate lets through on purpose: the archive is of a tree at rest.
    "src/core/store-migration/backup.ts",
    // Feedback events and learned weights are record-keeping under
    // Brain/search: a freeze must not silence the feedback ledger. The
    // exemption also covers the derived weights file, its rewrite and its
    // reset, which kept the same freeze answer before the guard arrived.
    "src/core/search/feedback.ts",
  ]);

  function sourceFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) out.push(...sourceFiles(abs));
      else if (entry.name.endsWith(".ts")) out.push(abs);
    }
    return out;
  }

  /**
   * Two spellings reach the same lane. `WRITE_LANE.audit` is the one the
   * exemption is written in; the bare literal `"audit"` passed as the
   * third argument to either guard is the same request wearing different
   * clothes, and a pin that greps only the constant would let it in.
   */
  const LANE_SPELLINGS: ReadonlyArray<RegExp> = Object.freeze([
    /WRITE_LANE\.audit\b/,
    // `fn(vault, <anything but a comma or paren>, "audit")` across lines.
    /\b(?:assertVaultIdentityForWrite|brainDirsForWrite)\s*\(\s*[^,()]*,[^,()]*,\s*["'`]audit["'`]/s,
  ]);

  test("WRITE_LANE.audit is requested from the record-keeping modules and nowhere else", () => {
    const requesting = sourceFiles(join(REPO_ROOT, "src"))
      .filter((abs) => {
        const text = readFileSync(abs, "utf8");
        return LANE_SPELLINGS.some((re) => re.test(text));
      })
      .map((abs) => relative(REPO_ROOT, abs).split("\\").join("/"));
    expect(requesting.toSorted()).toEqual([...ALLOWED].toSorted());
  });

  test("the literal spelling of the lane is caught, not only the constant", () => {
    const literalCall = 'assertVaultIdentityForWrite(vault, undefined, "audit");';
    expect(LANE_SPELLINGS.some((re) => re.test(literalCall))).toBe(true);
    expect(
      LANE_SPELLINGS.some((re) => re.test('brainDirsForWrite(v, undefined, "audit").log')),
    ).toBe(true);
    // The content lane, spelled either way, is not the audit lane.
    expect(LANE_SPELLINGS.some((re) => re.test("assertVaultIdentityForWrite(vault);"))).toBe(false);
    expect(
      LANE_SPELLINGS.some((re) =>
        re.test('assertVaultIdentityForWrite(vault, undefined, "content")'),
      ),
    ).toBe(false);
  });

  test("the lane vocabulary is what the pin is written against", () => {
    expect(WRITE_LANE.audit).toBe("audit");
  });
});

/** One entry of upkeep or the doctor that writes content, and a vault that gives it work. */
interface ContentWriter {
  readonly name: string;
  /** The start of a path the writer changes; its audit record alone is not its work. */
  readonly changes: string;
  readonly arrange: () => void;
  readonly run: () => unknown;
}

const UPKEEP_NOW = new Date("2026-06-10T12:00:00Z");

function page(rel: string, lines: ReadonlyArray<string>): void {
  const path = join(vault, rel);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, [...lines, ""].join("\n"));
}

function rule(slug: string, ...extra: string[]): void {
  page(`Brain/preferences/pref-${slug}.md`, [
    "---",
    "kind: brain-preference",
    `id: pref-${slug}`,
    "tags: [brain, brain/preference]",
    "topic: same-topic",
    "_status: confirmed",
    "principle: collect metrics before optimizing the code",
    "created_at: 2026-01-01T00:00:00Z",
    "unconfirmed_until: 2026-01-15T00:00:00Z",
    ...extra,
    "---",
  ]);
}

function twoAlikeRules(): void {
  rule("dup-a");
  rule("dup-b");
}

const CONTENT_WRITERS: ReadonlyArray<ContentWriter> = [
  {
    name: "the enrichment of pages",
    changes: "notes/untitled.md",
    arrange: () => page("notes/untitled.md", ["# A heading", "", "Text."]),
    run: () => runHealEnrichment(vault),
  },
  {
    name: "the merge of two pages",
    changes: "Brain/preferences/pref-dup-",
    arrange: twoAlikeRules,
    run: () => mergePage(vault, "pref-dup-b", "pref-dup-a", defaultConfigPath(), testRulePolicy),
  },
  {
    name: "the consolidation of links and stale rules",
    changes: "Brain/preferences/pref-old.md",
    arrange: () => rule("old", "_lifecycle: stable"),
    run: () =>
      lintConsolidate(vault, {
        apply: true,
        now: UPKEEP_NOW,
        staleDays: 30,
        policy: testRulePolicy,
      }),
  },
  {
    name: "the relinking of signals",
    changes: "Brain/inbox/sig-2026-01-02-depot.md",
    arrange: () => {
      page("Brain/entities/people/ent-people-ada-lovelace.md", [
        "---",
        "kind: brain-entity",
        "entity_id: ent-people-ada-lovelace",
        "category: people",
        "name: Ada Lovelace",
        "status: active",
        "created_at: 2026-01-01T00:00:00Z",
        "updated_at: 2026-01-01T00:00:00Z",
        "tags: [brain, brain/entity]",
        "---",
        "# Ada Lovelace",
      ]);
      page("notes/meeting.md", ["# Meeting", "", "- [[ent-people-ada-lovelace]] joined."]);
      page("Brain/inbox/sig-2026-01-02-depot.md", [
        "---",
        "kind: brain-signal",
        "id: sig-2026-01-02-depot",
        "tags: [brain, brain/signal]",
        "topic: depot",
        "signal: positive",
        "agent: tester",
        "principle: The depot got five units",
        "created_at: 2026-01-02T00:00:00Z",
        "source_type: extracted",
        'source: ["[[notes/meeting.md]]"]',
        "---",
        "## Raw",
        "",
        "_(not provided)_",
      ]);
    },
    run: () => runRelinkAnchors(vault, { operations: relinkPort, now: UPKEEP_NOW, apply: true }),
  },
  {
    name: "the collection of unused payloads",
    changes: "Brain/.payloads/",
    arrange: () => {
      const stored = new PayloadRegistry({
        vault,
        maxInlineChars: 10,
        declared: undefined,
      }).externalizeOversized(`b ${"QkNE".repeat(300)}`).payloads[0]!;
      const old = (Date.now() - PAYLOAD_GC_GRACE_MS - 60_000) / 1000;
      utimesSync(payloadPath(vault, stored.ref.slice("osb-payload://".length)), old, old);
    },
    run: () =>
      collectPayloadGarbage(vault, {
        operations: payloadPort,
        apply: true,
        configPath: defaultConfigPath(),
      }),
  },
  {
    name: "the watchdog that repairs",
    changes: "Brain/inbox",
    arrange: () => rmSync(brainDirs(vault).inbox, { recursive: true }),
    run: () =>
      runBrainWatchdog(vault, defaultConfigPath(), {
        policy: settingsPort,
        ...machinePlaces(),
        now: UPKEEP_NOW,
        remediate: true,
      }),
  },
  {
    name: "the health baseline",
    changes: "Brain/_brain.yaml",
    arrange: () => {},
    run: () => writeHealthBaseline(vault, defaultConfigPath(), "2026-05-01", healthBaselinePort),
  },
  {
    name: "the application of a hygiene plan",
    changes: "Brain/preferences/pref-dup-",
    arrange: twoAlikeRules,
    run: () =>
      applyHygienePlan(
        vault,
        buildHygienePlan(
          runHygieneScan(vault, {
            operations: hygieneScanPort,
            detectors: ["dedup"],
            now: UPKEEP_NOW,
            configPath: defaultConfigPath(),
          }),
        ),
        {
          snapshotGate: hygieneGate(defaultConfigPath()),
          ...recompileOperations,
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          resolveDeviceId,
          agent: "tester",
          now: UPKEEP_NOW,
          configPath: defaultConfigPath(),
        },
      ),
  },
  {
    name: "the repair of the doctor",
    changes: "Brain/preferences/pref-cited.md",
    arrange: () => rule("cited", '_evidenced_by: ["[[sig-never-existed]]"]'),
    run: () =>
      applyRepair(vault, {
        searchOperations,
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        readIndexStamp: attestationIndexStamp,
        host: diagnosticHost,
        protectToOwner: restrictToOwner,
        env: process.env,
        dryRun: false,
        configPath: defaultConfigPath(),
        now: UPKEEP_NOW,
      }),
  },
];

const content = () => treeEntries(vault);

describe("the content writers of upkeep and the doctor", () => {
  for (const writer of CONTENT_WRITERS) {
    test(`${writer.name}: writes on a free vault, refused with no byte on a frozen one`, async () => {
      const arrange = (): void => {
        rmSync(vault, { recursive: true, force: true });
        mkdirSync(vault);
        resetVaultIdentityPins();
        resetFreezeMarkerCache();
        bootstrapBrain(vault);
        writer.arrange();
      };
      arrange();
      const free = content();
      await writer.run();
      expect(changedPaths(free, content()).filter((p) => p.startsWith(writer.changes))).not.toEqual(
        [],
      );

      arrange();
      freeze();
      const frozen = content();
      // An entry may answer with a promise or throw at once.
      const refusal = await (async () => writer.run())().then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(refusal).toBeInstanceOf(VaultFrozenError);
      expect(content()).toEqual(frozen);
    });
  }

  test.skipIf(IS_WINDOWS)("the narrowing of permissions keeps every mode on a frozen one", () => {
    const wide = join(brainDirs(vault).brain, "wide.md");
    const narrow = () => {
      const plan = planRemediation(
        {
          driftedSlugs: [],
          contradictions: [],
          staleClaims: [],
          conceptGaps: [],
          widePermissions: collectWidePermissions(vault),
        },
        { stepCap: 100 },
      );
      expect(plan.steps.map((step) => step.target)).toContain("Brain/wide.md");
      return applyRemediation(vault, plan, {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        dryRun: false,
      });
    };
    const mode = () => statSync(wide).mode & 0o777;
    const widen = () => {
      writeFileSync(wide, "text\n");
      chmodSync(wide, 0o644);
    };
    widen();
    narrow();
    expect(mode()).toBe(0o600);
    widen();
    freeze();
    expect(narrow).toThrow(VaultFrozenError);
    expect(mode()).toBe(0o644);
  });
});

/** Every entry of the vault but the state folder of this machine, where the lane keeps its lease and journal. */
const shared = () => [...content()].filter(([rel]) => !rel.startsWith(".open-second-brain"));

describe("the lane while frozen", () => {
  test("a forced lane is refused, and nothing outside the state of the machine changes", async () => {
    bootstrapBrain(vault);
    page("notes/untitled.md", ["# A heading", "", "Text."]);
    freeze();
    const frozen = shared();
    const lane = runMaintenance(
      vault,
      {
        ...laneRunPlaces(),
        now: UPKEEP_NOW,
        holder: "lane",
        force: true,
        tasks: [
          {
            name: "clusters",
            run: async () => {
              runHealEnrichment(vault);
            },
          },
        ],
      },
      defaultConfigPath(),
    );
    await expect(lane).rejects.toThrow(VaultFrozenError);
    expect(shared()).toEqual(frozen);
  });
});
