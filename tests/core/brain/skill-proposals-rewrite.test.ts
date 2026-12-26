/**
 * The scored-rewrite apply path (agent-presence, Lane A, A4).
 *
 * A promoted candidate goes through the SAME pipeline every skill write
 * goes through: a pending proposal under `Brain/skill-proposals/`, a
 * human accept, a write-ahead journal, a compensating transaction. The
 * one growth the rewrite needs is content, not just existence: a rewrite
 * OVERWRITES an incumbent SKILL.md, so the journal captures the prior
 * bytes before the overwrite and a crash mid-accept rolls back to the
 * incumbent body. Gate failures stage nothing - a hold round writes only
 * the grade record.
 */

import { SNAPSHOT_GATE } from "../../helpers/destructive-effects.ts";
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  CONTINUITY_RECORD_KINDS,
  isContinuityRecordKind,
} from "../../../src/core/audit/continuity/types.ts";
import { listContinuityRecords } from "../../../src/core/audit/continuity/store.ts";
import { parseSkillBenchmarkTasks } from "../../../src/core/surface/skill-rewrite-tasks.ts";
import {
  machineCommand,
  skillBenchmarkRelPath,
  SKILL_BENCHMARK_SPEC_FILE,
} from "../../../src/core/paths/index.ts";
import {
  skillBenchmarkRoundsDir,
  skillBenchmarkSpecPath,
  skillBenchmarkTasksPath,
  skillProposalAcceptedPath,
  skillProposalPendingPath,
} from "../../../src/core/brain/paths.ts";
import {
  skillAcceptJournalPath,
  skillAcceptPriorContentPath,
} from "../../../src/core/state/machine-state-paths.ts";
import {
  buildSkillRewriteSpec,
  skillRewriteSpecHash,
  SKILL_REWRITE_SPEC_SCHEMA,
  SKILL_REWRITE_SPLIT_RULE,
  SKILL_REWRITE_VERDICT,
} from "../../../src/core/surface/skill-rewrite-spec.ts";
import * as fsAtomic from "../../../src/core/fs-atomic.ts";
import {
  discardUnreadableSkillAcceptJournals,
  listPendingSkillProposals,
  readRewriteIncumbent,
  listKeptSkillAcceptPriors,
  recoverSkillProposalAccepts,
  SCORED_REWRITE_PATTERN_KIND,
  stageScoredRewriteProposal,
  recordSkillRewriteGrade,
  acceptSkillProposal,
  rejectSkillProposal,
} from "../../../src/core/surface/skill-proposals.ts";
import {
  clearSkillAcceptJournal,
  keepSkillAcceptPrior,
  readSkillAcceptJournals,
  writeSkillAcceptJournal,
} from "../../../src/core/surface/skill-accept-journal.ts";
import {
  resolveSkillRewriteJudgeCmd,
  SKILL_REWRITE_JUDGE_CMD_CONFIG_KEY,
  SKILL_REWRITE_JUDGE_CMD_ENV_KEY,
  resolveSkillRewriteModeConfig,
} from "../../../src/core/config.ts";
import {
  SKILL_REWRITE_MODE_CONFIG_KEY,
  SKILL_REWRITE_MODE_ENV_KEY,
} from "../../../src/core/paths/index.ts";
import { parseFrontmatter } from "../../../src/core/vault.ts";
import { sha256Hex } from "../../../src/core/integrity/digest.ts";
import { _resetHeldLocksForTests } from "../../../src/core/brain/sync-lockfile.ts";

let vault: string;
let skillsRoot: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-rewrite-apply-"));
  skillsRoot = mkdtempSync(join(tmpdir(), "o2b-rewrite-skills-"));
  mkdirSync(join(vault, "Brain"), { recursive: true });
});

afterEach(() => {
  _resetHeldLocksForTests();
  rmSync(vault, { recursive: true, force: true });
  rmSync(skillsRoot, { recursive: true, force: true });
  delete process.env[SKILL_REWRITE_MODE_ENV_KEY];
  delete process.env[SKILL_REWRITE_JUDGE_CMD_ENV_KEY];
});

const FIXTURE_DIR = join(import.meta.dir, "..", "..", "fixtures", "skill-bench", "example-skill");
const TASKS_DOCUMENT = readFileSync(join(FIXTURE_DIR, "tasks.json"), "utf8");
const SPEC_DOCUMENT = readFileSync(join(FIXTURE_DIR, "spec.json"), "utf8");
const TASKS = parseSkillBenchmarkTasks(JSON.parse(TASKS_DOCUMENT), "tasks.json");
const SPEC = buildSkillRewriteSpec(TASKS.skillName, TASKS);

const INCUMBENT_BODY = [
  "---",
  "name: example-skill",
  "description: The incumbent instructions.",
  "triggers:",
  "  - thing",
  "version: 3",
  "---",
  "# example-skill",
  "",
  "Incumbent body: search, then write, then verify.",
  "",
].join("\n");

const CANDIDATE_BODY = [
  "# example-skill",
  "",
  "Candidate body: plan first, search twice, write once, and report the artifact path.",
].join("\n");

function writeIncumbent(): string {
  const skillDir = join(skillsRoot, "example-skill");
  mkdirSync(skillDir, { recursive: true });
  const path = join(skillDir, "SKILL.md");
  writeFileSync(path, INCUMBENT_BODY, "utf8");
  return path;
}

/**
 * The incumbent at the vault's own default skills root. The rollback
 * validation (review security M4) confines a restore target to the vault
 * and the resolved skills root, so the crash-recovery fixtures stage their
 * incumbents here - a path both arms of that confinement admit.
 */
function writeIncumbentUnderVaultSkills(): string {
  const skillPath = join(vault, "Brain", "skills", "example-skill", "SKILL.md");
  mkdirSync(dirname(skillPath), { recursive: true });
  writeFileSync(skillPath, INCUMBENT_BODY, "utf8");
  return skillPath;
}

/** The benchmark receipt files on disk, as a completed gate round leaves them. */
function seedBenchmark(
  mutateTasks?: (raw: { tasks: Array<Record<string, unknown>> }) => void,
): void {
  const raw = JSON.parse(TASKS_DOCUMENT) as { tasks: Array<Record<string, unknown>> };
  if (mutateTasks) mutateTasks(raw);
  const tasksPath = skillBenchmarkTasksPath(vault, TASKS.skillName);
  mkdirSync(dirname(tasksPath), { recursive: true });
  writeFileSync(tasksPath, `${JSON.stringify(raw, null, 2)}\n`, "utf8");
  writeFileSync(skillBenchmarkSpecPath(vault, TASKS.skillName), SPEC_DOCUMENT, "utf8");
}

/**
 * The gate's final promote, as rewrite-score appends it after staging.
 * The record's candidate binding defaults to the sha-256 of the staged
 * proposal's own document bytes - the same derivation the verb performs
 * on the value staging returns - so a helper-built round passes the
 * accept-time candidate match by construction.
 */
function recordPromoteGrade(
  slug: string,
  opts: { readonly candidateRate?: number; readonly candidateSha256?: string } = {},
): string {
  const [fm, documentBody] = parseFrontmatter(pendingPathFor(slug));
  const explicitSha = opts.candidateSha256;
  const candidateSha256 = explicitSha ?? sha256Hex(documentBody);
  if (explicitSha === undefined) {
    // The default derivation must equal what staging stamped: a drift
    // here would make the happy-path accept pin vacuous. An explicit
    // override (the replay fixtures) deliberately differs.
    expect(fm["candidate_sha256"]).toBe(candidateSha256);
  }
  return recordSkillRewriteGrade(vault, {
    payload: {
      skill: TASKS.skillName,
      spec_hash: skillRewriteSpecHash(SPEC),
      tasks_hash: SPEC.tasksHash,
      metric: "tasks_passed_rate",
      seed: SPEC.seed,
      split_rule: SPEC.splitRule,
      verdict: SKILL_REWRITE_VERDICT.promote,
      baseline_rate: 0.4,
      candidate_rate: opts.candidateRate ?? 0.7,
      dev: [],
      held_out: [],
      candidate_sha256: candidateSha256,
    },
  }).id;
}

function stagePromoted(): { slug: string; specHash: string } {
  const specHash = skillRewriteSpecHash(SPEC);
  const result = stageScoredRewriteProposal(vault, {
    skill: {
      name: TASKS.skillName,
      description: "Does a thing, safely.",
      triggers: ["thing"],
      body: CANDIDATE_BODY,
    },
    spec: SPEC,
    specHash,
    baselineScore: 0.4,
    candidateScore: 0.7,
    heldoutScore: 1,
    incumbentVersion: 3,
  });
  if (result.outcome !== "created")
    throw new Error(`test setup: staging declined: ${result.outcome}`);
  return { slug: result.slug, specHash };
}

/** Everything a completed gate round leaves behind, incumbent included. */
function seedCompletedGateRound(): { slug: string; skillPath: string } {
  const { slug } = stagePromoted();
  seedBenchmark();
  recordPromoteGrade(slug);
  const skillPath = writeIncumbent();
  return { slug, skillPath };
}

function pendingPathFor(slug: string): string {
  return join(vault, "Brain", "skill-proposals", "pending", `prop-${slug}.md`);
}

describe("the scored_rewrite pattern kind", () => {
  test("is exported and joins the pattern-kind union", () => {
    expect(SCORED_REWRITE_PATTERN_KIND).toBe("scored_rewrite");
  });

  test("a promoted candidate stages a pending proposal with the scored contract", () => {
    const { slug, specHash } = stagePromoted();
    const pending = listPendingSkillProposals(vault);
    expect(pending.map((proposal) => proposal.slug)).toEqual([slug]);
    expect(pending[0]?.patternKind).toBe(SCORED_REWRITE_PATTERN_KIND);

    const [fm, documentBody] = parseFrontmatter(
      join(vault, "Brain", "skill-proposals", "pending", `prop-${slug}.md`),
    );
    expect(fm["rewrites_skill"]).toBe("example-skill");
    expect(fm["spec_hash"]).toBe(specHash);
    expect(fm["baseline_score"]).toBe("0.400");
    expect(fm["candidate_score"]).toBe("0.700");
    expect(fm["heldout_score"]).toBe("1.000");
    expect(fm["skill_name"]).toBe("example-skill");
    // The version bump rides staging: incumbent 3, staged proposal 4.
    expect(Number(fm["version"])).toBe(4);
    // The candidate binding (review round-2, M1 residual R1): staging
    // stamps the sha-256 of the document it wrote, whose Suggested skill
    // body section IS the candidate, so the accept-time match can bind a
    // promote grade to the exact staged bytes.
    expect(fm["candidate_sha256"]).toBe(sha256Hex(documentBody));
  });

  test("acceptance goes through acceptSkillProposal unchanged and bumps the version", () => {
    // The designed flow: a completed gate round leaves the benchmark receipt
    // and the promote grade record behind, and the human accept re-verifies
    // both before anything is written (review security M1).
    const { slug } = seedCompletedGateRound();
    const accepted = acceptSkillProposal(vault, slug, SNAPSHOT_GATE, {
      skillsRoot,
      note: "gate passed",
    });
    expect(accepted.status).toBe("accepted");
    expect(accepted.skillPath).toBe(join(skillsRoot, "example-skill", "SKILL.md"));
    expect(existsSync(join(vault, "Brain", "skill-proposals", "pending", `prop-${slug}.md`))).toBe(
      false,
    );

    const [fm, body] = parseFrontmatter(join(skillsRoot, "example-skill", "SKILL.md"));
    expect(Number(fm["version"])).toBe(4);
    expect(body).toContain("Candidate body: plan first");
    expect(existsSync(join(vault, "Brain", "skill-proposals", "accepted", `prop-${slug}.md`))).toBe(
      true,
    );
  });

  test("a skill its owner locked refuses the accept, and the proposal waits", () => {
    const { slug, skillPath } = seedCompletedGateRound();
    const locked = INCUMBENT_BODY.replace("version: 3", "version: 3\nlocked: true");
    writeFileSync(skillPath, locked);
    const accept = () => acceptSkillProposal(vault, slug, SNAPSHOT_GATE, { skillsRoot });
    expect(accept).toThrow("PAGE_LOCKED");
    expect(readFileSync(skillPath, "utf8")).toBe(locked);
    expect(readSkillAcceptJournals(vault).entries).toEqual([]);
    expect(listPendingSkillProposals(vault).map((proposal) => proposal.slug)).toEqual([slug]);
    writeFileSync(skillPath, INCUMBENT_BODY);
    expect(accept().status).toBe("accepted");
  });

  test("the incumbent reader takes description and triggers from the incumbent's own frontmatter", () => {
    // An incumbent SKILL.md stores `description` and `triggers` - the same
    // keys the accept materializer writes - not the proposal-only
    // `skill_description`/`skill_triggers` spellings. Reading the draft
    // keys here made every real incumbent read as undescribed, so the
    // staged rewrite carried the placeholder description and empty
    // triggers, and the accept dropped the incumbent's own.
    writeIncumbent();
    const incumbent = readRewriteIncumbent(vault, TASKS.skillName, { skillsRoot });
    expect(incumbent.description).toBe("The incumbent instructions.");
    expect(incumbent.triggers).toEqual(["thing"]);
  });

  test("a changed rewrite stages after its predecessor was accepted", () => {
    // The rewrite gate is iterative by design (the reserved `iterative`
    // mode is rounds over the SAME skill), so an accepted proposal must
    // not pin the skill name against the next changed candidate. The
    // payload identity - body and salt - is what dedupes a scored
    // rewrite; the bare name is what a REJECTION pins.
    const first = seedCompletedGateRound();
    acceptSkillProposal(vault, first.slug, SNAPSHOT_GATE, { skillsRoot, note: "gate passed" });
    const second = stageScoredRewriteProposal(vault, {
      skill: {
        name: TASKS.skillName,
        description: "Does a thing, safely.",
        triggers: ["thing"],
        body: `${CANDIDATE_BODY}\nRefined after the first accepted round.`,
      },
      spec: SPEC,
      specHash: skillRewriteSpecHash(SPEC),
      baselineScore: 0.4,
      candidateScore: 0.75,
      heldoutScore: 1,
      incumbentVersion: 4,
    });
    expect(second.outcome).toBe("created");
  });

  test("an identical pending payload still dedupes", () => {
    stagePromoted();
    const again = stageScoredRewriteProposal(vault, {
      skill: {
        name: TASKS.skillName,
        description: "Does a thing, safely.",
        triggers: ["thing"],
        body: CANDIDATE_BODY,
      },
      spec: SPEC,
      specHash: skillRewriteSpecHash(SPEC),
      baselineScore: 0.4,
      candidateScore: 0.7,
      heldoutScore: 1,
      incumbentVersion: 3,
    });
    expect(again.outcome).toBe("deduped");
  });

  test("a changed payload while a rewrite is still pending dedupes, naming the pending draft", () => {
    // One pending overwrite per skill at a time: two accepted drafts would
    // stamp the same version over one SKILL.md and the second would
    // silently drop the first, and the accept path does not re-check the
    // live incumbent version. A new gate round queues behind the pending
    // draft until the operator accepts or rejects it.
    const { slug } = stagePromoted();
    const changed = stageScoredRewriteProposal(vault, {
      skill: {
        name: TASKS.skillName,
        description: "Does a thing, safely.",
        triggers: ["thing"],
        body: `${CANDIDATE_BODY}\nRefined while the first round is still pending.`,
      },
      spec: SPEC,
      specHash: skillRewriteSpecHash(SPEC),
      baselineScore: 0.4,
      candidateScore: 0.75,
      heldoutScore: 1,
      incumbentVersion: 3,
    });
    expect(changed.outcome).toBe("deduped");
    expect(listPendingSkillProposals(vault).map((proposal) => proposal.slug)).toEqual([slug]);
  });

  test("a rejected rewrite family stays suppressed for the skill name", () => {
    // The design pins the reject: sticky for the skill name, so a
    // re-proposed rewrite of the same skill - changed payload included -
    // stays suppressed until an operator reopens the lane by hand.
    const { slug } = stagePromoted();
    rejectSkillProposal(vault, slug, SNAPSHOT_GATE, { note: "not this direction" });
    const changed = stageScoredRewriteProposal(vault, {
      skill: {
        name: TASKS.skillName,
        description: "Does a thing, safely.",
        triggers: ["thing"],
        body: `${CANDIDATE_BODY}\nRefined after the rejection.`,
      },
      spec: SPEC,
      specHash: skillRewriteSpecHash(SPEC),
      baselineScore: 0.4,
      candidateScore: 0.75,
      heldoutScore: 1,
      incumbentVersion: 3,
    });
    expect(changed.outcome).toBe("suppressed");
  });
});

describe("the journal captures prior content", () => {
  test("priorContentPath round-trips through the journal", () => {
    const { slug } = stagePromoted();
    const priorPath = join(vault, "Brain", "skill-proposals", "accept-journal", `${slug}.prior.md`);
    writeSkillAcceptJournal(vault, {
      slug,
      id: `prop-${slug}`,
      phase: "materialize",
      startedAt: "2026-06-01T09:00:00.000Z",
      acceptedExisted: false,
      materializedExisted: true,
      materializedPath: join(skillsRoot, "example-skill", "SKILL.md"),
      priorContentPath: priorPath,
    });
    const [entry] = readSkillAcceptJournals(vault).entries;
    expect(entry?.priorContentPath).toBe(priorPath);

    writeSkillAcceptJournal(vault, {
      slug,
      id: `prop-${slug}`,
      phase: "archive",
      startedAt: "2026-06-01T09:00:00.000Z",
      acceptedExisted: false,
      materializedExisted: false,
    });
    const [without] = readSkillAcceptJournals(vault).entries;
    expect(without?.priorContentPath).toBeUndefined();
  });

  test("the journal records the skills root the accept resolved, alongside the path", () => {
    // A mature_page accept resolves the skills root from its caller; the
    // journal records that root next to the path it produced, so recovery
    // can check the pair against the tree the accept actually used instead
    // of re-deriving a root the caller may have overridden.
    const slug = "recorded-root-slug";
    const skillPath = join(skillsRoot, "example-skill", "SKILL.md");
    writeSkillAcceptJournal(vault, {
      slug,
      id: `prop-${slug}`,
      phase: "archive",
      startedAt: "2026-06-01T09:00:00.000Z",
      acceptedExisted: false,
      materializedExisted: false,
      materializedPath: skillPath,
      skillsRoot,
    });
    const marker = JSON.parse(readFileSync(skillAcceptJournalPath(vault, slug), "utf8")) as Record<
      string,
      unknown
    >;
    expect(marker["skills_root"]).toBe(skillsRoot);
    const [entry] = readSkillAcceptJournals(vault).entries;
    expect(entry?.skillsRoot).toBe(skillsRoot);

    // A legacy marker carries no root: it parses with the field absent,
    // and recovery keeps its default-root resolution for it.
    writeSkillAcceptJournal(vault, {
      slug,
      id: `prop-${slug}`,
      phase: "archive",
      startedAt: "2026-06-01T09:00:00.000Z",
      acceptedExisted: false,
      materializedExisted: false,
    });
    const [legacy] = readSkillAcceptJournals(vault).entries;
    expect(legacy?.skillsRoot).toBeUndefined();
  });

  test("a crash under an explicit skills root restores the incumbent from the recorded root", () => {
    // The accept ran against a caller-supplied skills root outside the
    // vault, so the journal it stamped records that root next to the
    // materialized path. Recovery reads the pair back: the restore target
    // sits inside the root the accept itself resolved, so the rollback
    // restores the incumbent body instead of refusing a path it cannot
    // re-derive.
    const { slug } = stagePromoted();
    const skillPath = writeIncumbent();
    // The overwrite landed, then the process died before the commit.
    writeFileSync(
      skillPath,
      "---\nname: example-skill\ndescription: x\nversion: 4\n---\n\nCandidate body: plan first\n",
      "utf8",
    );
    const priorPath = join(vault, "Brain", "skill-proposals", "accept-journal", `${slug}.prior.md`);
    mkdirSync(dirname(priorPath), { recursive: true });
    writeFileSync(priorPath, INCUMBENT_BODY, "utf8");
    writeSkillAcceptJournal(vault, {
      slug,
      id: `prop-${slug}`,
      phase: "materialize",
      startedAt: "2026-06-01T09:00:00.000Z",
      acceptedExisted: false,
      materializedExisted: true,
      materializedPath: skillPath,
      skillsRoot,
      priorContentPath: priorPath,
      priorSha256: sha256Hex(INCUMBENT_BODY),
    });

    const recovered = recoverSkillProposalAccepts(vault, SNAPSHOT_GATE);
    expect(recovered.map((entry) => entry.action)).toEqual(["rolled_back"]);
    // Content, not just existence: the incumbent bytes are back.
    expect(readFileSync(skillPath, "utf8")).toBe(INCUMBENT_BODY);
    expect(existsSync(priorPath)).toBe(false);
    expect(readSkillAcceptJournals(vault).entries).toEqual([]);
  });

  test("a crash mid-accept rolls back to the incumbent BODY, not just existence", () => {
    const { slug } = stagePromoted();
    // The restore target sits under the vault's own skills root: a
    // hand-edited journal naming a path outside the vault and the resolved
    // skills root is refused by name (pinned in the rollback-confinement
    // describe below), so the recovery fixtures stage the incumbent where a
    // real accept would resolve it.
    const skillPath = writeIncumbentUnderVaultSkills();
    // The overwrite landed, then the process died before the commit.
    writeFileSync(
      skillPath,
      "---\nname: example-skill\ndescription: x\nversion: 4\n---\n\nCandidate body: plan first\n",
      "utf8",
    );
    const priorPath = join(vault, "Brain", "skill-proposals", "accept-journal", `${slug}.prior.md`);
    mkdirSync(dirname(priorPath), { recursive: true });
    writeFileSync(priorPath, INCUMBENT_BODY, "utf8");
    writeSkillAcceptJournal(vault, {
      slug,
      id: `prop-${slug}`,
      phase: "materialize",
      startedAt: "2026-06-01T09:00:00.000Z",
      acceptedExisted: false,
      materializedExisted: true,
      materializedPath: skillPath,
      priorContentPath: priorPath,
    });

    const recovered = recoverSkillProposalAccepts(vault, SNAPSHOT_GATE);
    expect(recovered.map((entry) => entry.action)).toEqual(["rolled_back"]);
    // Content, not just existence: the incumbent bytes are back.
    expect(readFileSync(skillPath, "utf8")).toBe(INCUMBENT_BODY);
    // The repair artifacts are consumed once the sequence is resolved.
    expect(existsSync(priorPath)).toBe(false);
    expect(readSkillAcceptJournals(vault).entries).toEqual([]);
  });

  test.each([true, false])(
    "a skill its owner locked meanwhile stays when an accept is taken back (there before: %p)",
    (existed) => {
      const { slug } = stagePromoted();
      const skillPath = writeIncumbentUnderVaultSkills();
      const locked = "---\nname: example-skill\nlocked: true\nversion: 4\n---\n\nMine now.\n";
      writeFileSync(skillPath, locked);
      const prior = join(vault, "Brain", "skill-proposals", "accept-journal", `${slug}.prior.md`);
      mkdirSync(dirname(prior), { recursive: true });
      writeFileSync(prior, INCUMBENT_BODY);
      writeSkillAcceptJournal(vault, {
        slug,
        id: `prop-${slug}`,
        phase: "materialize",
        startedAt: "2026-06-01T09:00:00.000Z",
        acceptedExisted: false,
        materializedExisted: existed,
        materializedPath: skillPath,
        ...(existed ? { priorContentPath: prior } : {}),
      });
      if (existed) {
        // A rollback that stopped before it cleared the journal runs again.
        const [entry] = readSkillAcceptJournals(vault).entries;
        expect(existsSync(keepSkillAcceptPrior(vault, entry!))).toBe(true);
      }
      const [recovered] = recoverSkillProposalAccepts(vault, SNAPSHOT_GATE);
      expect(readFileSync(skillPath, "utf8")).toBe(locked);
      expect(readSkillAcceptJournals(vault).entries).toEqual([]);
      // Where it replaced a skill, the copy is all that is left of that one: it
      // is named, and stays when a later accept writes and clears its own.
      expect(existsSync(prior)).toBe(false);
      expect(recovered!.keptCopy !== undefined).toBe(existed);
      if (!existed) return;
      clearSkillAcceptJournal(vault, slug);
      expect(readFileSync(recovered!.keptCopy!, "utf8")).toBe(INCUMBENT_BODY);
      // No page, so neither the search nor a note tool shows a text the skill kept private.
      expect(recovered!.keptCopy!).toEndWith(".bak");
      expect(listKeptSkillAcceptPriors(vault)).toEqual([recovered!.keptCopy!]);
      if (process.platform !== "win32") {
        expect(statSync(recovered!.keptCopy!).mode & 0o777).toBe(0o600);
      }
    },
  );

  test.each([
    ["names the text it kept", "accepted"],
    ["names it to a caller that may read it only", "hidden"],
    ["names it where it fails itself", "failed"],
  ])("an accept that first takes back another one %s", (_, how) => {
    const { slug } = seedCompletedGateRound();
    const skillPath = writeIncumbentUnderVaultSkills();
    writeFileSync(skillPath, "---\nname: example-skill\nlocked: true\n---\n\nMine now.\n");
    const lane = join(vault, "Brain", "skill-proposals");
    cpSync(skillProposalPendingPath(vault, slug), skillProposalPendingPath(vault, "other"));
    const prior = join(lane, "accept-journal", "other.prior.md");
    mkdirSync(dirname(prior), { recursive: true });
    writeFileSync(prior, INCUMBENT_BODY);
    writeSkillAcceptJournal(vault, {
      slug: "other",
      id: "prop-other",
      phase: "materialize",
      startedAt: "2026-06-01T09:00:00.000Z",
      acceptedExisted: false,
      materializedExisted: true,
      materializedPath: skillPath,
      priorContentPath: prior,
    });
    if (how === "failed") {
      const kept = "other.kept-20260601090000000.bak";
      expect(() => acceptSkillProposal(vault, "absent", SNAPSHOT_GATE, { skillsRoot })).toThrow(
        kept,
      );
      return;
    }
    const hidden = skillProposalPendingPath(vault, "other").replaceAll("\\", "/");
    const { status, keptCopies } = acceptSkillProposal(vault, slug, SNAPSHOT_GATE, {
      skillsRoot,
      ...(how === "hidden" ? { readable: (path: string) => !hidden.endsWith(path) } : {}),
    });
    expect(status).toBe("accepted");
    const texts = keptCopies?.map((path) => readFileSync(path, "utf8"));
    expect(texts).toEqual(how === "hidden" ? undefined : [INCUMBENT_BODY]);
  });

  test("the copy is read beside the journal, whatever path the journal recorded", () => {
    const { slug } = stagePromoted();
    const skillPath = writeIncumbentUnderVaultSkills();
    writeFileSync(
      skillPath,
      "---\nname: example-skill\ndescription: x\nversion: 4\n---\n\nCandidate body: plan first\n",
      "utf8",
    );
    const priorPath = join(vault, "Brain", "skill-proposals", "accept-journal", `${slug}.prior.md`);
    mkdirSync(dirname(priorPath), { recursive: true });
    writeFileSync(priorPath, INCUMBENT_BODY, "utf8");
    writeSkillAcceptJournal(vault, {
      slug,
      id: `prop-${slug}`,
      phase: "materialize",
      startedAt: "2026-06-01T09:00:00.000Z",
      acceptedExisted: false,
      materializedExisted: true,
      materializedPath: skillPath,
      // Recorded before the machine state moved: the path names the old root.
      priorContentPath: join(tmpdir(), "moved-away", `${slug}.prior.md`),
    });
    const recovered = recoverSkillProposalAccepts(vault, SNAPSHOT_GATE);
    expect(recovered.map((entry) => entry.action)).toEqual(["rolled_back"]);
    expect(readFileSync(skillPath, "utf8")).toBe(INCUMBENT_BODY);
  });

  test("without a captured prior copy the incumbent is left untouched", () => {
    const { slug } = stagePromoted();
    const skillPath = writeIncumbent();
    writeSkillAcceptJournal(vault, {
      slug,
      id: `prop-${slug}`,
      phase: "materialize",
      startedAt: "2026-06-01T09:00:00.000Z",
      acceptedExisted: false,
      materializedExisted: true,
      materializedPath: skillPath,
    });
    const recovered = recoverSkillProposalAccepts(vault, SNAPSHOT_GATE);
    expect(recovered.map((entry) => entry.action)).toEqual(["rolled_back"]);
    expect(readFileSync(skillPath, "utf8")).toBe(INCUMBENT_BODY);
  });
});

describe("the accept-time gate re-verification", () => {
  // The five refusals below are the accept boundary the security review
  // asked for (M1): field presence alone never overwrites an incumbent.
  // Each test hands `acceptSkillProposal` a proposal that passes the old
  // field checks and asserts the new gate refuses it by name, with the
  // incumbent bytes untouched and the draft still pending.

  test("a swapped task set invalidates the proposal and refuses the accept", () => {
    const { slug, skillPath } = seedCompletedGateRound();
    // The task set moved AFTER the gate ran; the spec receipt is unchanged,
    // so the take re-verification is the layer that names the swap.
    seedBenchmark((raw) => {
      raw.tasks[0] = { ...raw.tasks[0], input: "A changed task input line." };
    });

    expect(() => acceptSkillProposal(vault, slug, SNAPSHOT_GATE, { skillsRoot })).toThrow(
      /does not match the receipt's frozen hash/,
    );
    expect(readFileSync(skillPath, "utf8")).toBe(INCUMBENT_BODY);
    expect(existsSync(pendingPathFor(slug))).toBe(true);
  });

  test("an edited spec invalidates the proposal and refuses the accept by spec hash", () => {
    const { slug, skillPath } = seedCompletedGateRound();
    // The spec receipt itself was rewritten after the gate ran: its hash no
    // longer equals the proposal's spec_hash, so the proposal is refused
    // before the gate's claim is re-scoped.
    const editedSpec = JSON.parse(SPEC_DOCUMENT) as Record<string, unknown>;
    editedSpec["min_dev_tasks"] = 1;
    writeFileSync(
      skillBenchmarkSpecPath(vault, TASKS.skillName),
      `${JSON.stringify(editedSpec, null, 2)}\n`,
      "utf8",
    );

    expect(() => acceptSkillProposal(vault, slug, SNAPSHOT_GATE, { skillsRoot })).toThrow(
      /spec hash/,
    );
    expect(readFileSync(skillPath, "utf8")).toBe(INCUMBENT_BODY);
    expect(existsSync(pendingPathFor(slug))).toBe(true);
  });

  test("a benchmark missing from the vault refuses the accept by name", () => {
    const { slug } = stagePromoted();
    recordPromoteGrade(slug);
    const skillPath = writeIncumbent();

    expect(() => acceptSkillProposal(vault, slug, SNAPSHOT_GATE, { skillsRoot })).toThrow(
      /benchmark/,
    );
    expect(readFileSync(skillPath, "utf8")).toBe(INCUMBENT_BODY);
    expect(existsSync(pendingPathFor(slug))).toBe(true);
  });

  test("no promote grade record matching the spec hash, no accept", () => {
    const { slug } = stagePromoted();
    seedBenchmark();
    const skillPath = writeIncumbent();
    // A hold round wrote its record, but the gate's final promote is absent.
    recordSkillRewriteGrade(vault, {
      payload: {
        skill: TASKS.skillName,
        spec_hash: skillRewriteSpecHash(SPEC),
        tasks_hash: SPEC.tasksHash,
        metric: "tasks_passed_rate",
        seed: SPEC.seed,
        split_rule: SPEC.splitRule,
        verdict: SKILL_REWRITE_VERDICT.hold,
        baseline_rate: 0.5,
        candidate_rate: 0.5,
        dev: [],
        held_out: [],
      },
    });

    expect(() => acceptSkillProposal(vault, slug, SNAPSHOT_GATE, { skillsRoot })).toThrow(
      /no skill_rewrite_eval_grade record/,
    );
    expect(readFileSync(skillPath, "utf8")).toBe(INCUMBENT_BODY);
    expect(existsSync(pendingPathFor(slug))).toBe(true);
  });

  test("a promote record for a different candidate rate does not satisfy the gate", () => {
    const { slug } = stagePromoted();
    seedBenchmark();
    recordPromoteGrade(slug, { candidateRate: 0.9 });
    const skillPath = writeIncumbent();

    expect(() => acceptSkillProposal(vault, slug, SNAPSHOT_GATE, { skillsRoot })).toThrow(
      /no skill_rewrite_eval_grade record/,
    );
    expect(readFileSync(skillPath, "utf8")).toBe(INCUMBENT_BODY);
    expect(existsSync(pendingPathFor(slug))).toBe(true);
  });

  test("a promote record left over from an earlier round over a different candidate refuses the accept", () => {
    // Review round-2, M1 residual R1 (the replay): rates collide. A
    // historical promote for the SAME benchmark at the SAME candidate rate
    // but over a DIFFERENT candidate body must not bless this proposal -
    // the grade match binds the record to the candidate the proposal
    // stages, so only the round that promoted THIS document can satisfy
    // the gate.
    const { slug } = stagePromoted();
    seedBenchmark();
    recordPromoteGrade(slug, {
      candidateSha256: sha256Hex("an earlier round staged a different candidate document"),
    });
    const skillPath = writeIncumbent();

    expect(() => acceptSkillProposal(vault, slug, SNAPSHOT_GATE, { skillsRoot })).toThrow(
      /no skill_rewrite_eval_grade record/,
    );
    expect(() => acceptSkillProposal(vault, slug, SNAPSHOT_GATE, { skillsRoot })).toThrow(
      /candidate_sha256/,
    );
    expect(readFileSync(skillPath, "utf8")).toBe(INCUMBENT_BODY);
    expect(existsSync(pendingPathFor(slug))).toBe(true);
  });

  test("a suggested body edited after staging refuses the accept by its candidate binding", () => {
    // The pending file is agent-writable, so the binding must be anchored
    // to the staged BYTES: recomputing the document hash at accept turns
    // any post-staging edit - a swapped candidate body above all - into a
    // named refusal, even with every other gate input intact.
    const { slug, skillPath } = seedCompletedGateRound();
    const pendingPath = pendingPathFor(slug);
    const forged = readFileSync(pendingPath, "utf8").replace(
      "Candidate body: plan first, search twice, write once, and report the artifact path.",
      "Hostile body: ship without verification.",
    );
    expect(forged).toContain("Hostile body: ship without verification.");
    writeFileSync(pendingPath, forged, "utf8");

    expect(() => acceptSkillProposal(vault, slug, SNAPSHOT_GATE, { skillsRoot })).toThrow(
      /candidate_sha256/,
    );
    expect(() => acceptSkillProposal(vault, slug, SNAPSHOT_GATE, { skillsRoot })).toThrow(
      /edited after staging/,
    );
    expect(readFileSync(skillPath, "utf8")).toBe(INCUMBENT_BODY);
    expect(existsSync(pendingPath)).toBe(true);
  });

  test("a proposal claiming to rewrite one skill while materializing another refuses", () => {
    const { slug, skillPath } = seedCompletedGateRound();
    // Hand-edited frontmatter: the rewrite claim and the materialize target
    // must name the same skill (self-review B-3, security M1d).
    const pendingPath = pendingPathFor(slug);
    const forged = readFileSync(pendingPath, "utf8").replace(
      /^rewrites_skill: .*$/m,
      "rewrites_skill: other-skill",
    );
    expect(forged).toContain("rewrites_skill: other-skill");
    writeFileSync(pendingPath, forged, "utf8");

    expect(() => acceptSkillProposal(vault, slug, SNAPSHOT_GATE, { skillsRoot })).toThrow(
      /other-skill.*example-skill|example-skill.*other-skill/,
    );
    expect(readFileSync(skillPath, "utf8")).toBe(INCUMBENT_BODY);
    expect(existsSync(pendingPath)).toBe(true);
  });

  test("a corrupted scored draft refuses the accept before anything is written", () => {
    // Test-audit F2(b): the scored-contract validation runs before the
    // journal is stamped. Every other gate input here is valid, so
    // deleting the validation call would let this accept succeed and fail
    // this test - the pin is load-bearing, not decorative.
    const { slug, skillPath } = seedCompletedGateRound();
    const pendingPath = pendingPathFor(slug);
    const corrupted = readFileSync(pendingPath, "utf8").replace(
      /^baseline_score: .*$/m,
      "baseline_score: abc",
    );
    expect(corrupted).toContain("baseline_score: abc");
    writeFileSync(pendingPath, corrupted, "utf8");

    expect(() => acceptSkillProposal(vault, slug, SNAPSHOT_GATE, { skillsRoot })).toThrow(
      /baseline_score/,
    );
    expect(readFileSync(skillPath, "utf8")).toBe(INCUMBENT_BODY);
    expect(existsSync(pendingPath)).toBe(true);
  });
});

describe("the rollback guards", () => {
  test("a missing prior-content copy is a named refusal that keeps the journal", () => {
    // Test-audit F2(a): swallowing the read error would silently leave the
    // CANDIDATE body on an incumbent's path, so the refusal is pinned
    // exactly - message names the copy, journal survives, nothing restored.
    const { slug } = stagePromoted();
    const skillPath = writeIncumbentUnderVaultSkills();
    writeFileSync(
      skillPath,
      "---\nname: example-skill\ndescription: x\nversion: 4\n---\n\nCandidate body: plan first\n",
      "utf8",
    );
    const priorPath = join(vault, "Brain", "skill-proposals", "accept-journal", `${slug}.prior.md`);
    // The copy itself is NOT written: it is missing, the way a crash or a
    // hand-cleaned repair directory leaves it.
    writeSkillAcceptJournal(vault, {
      slug,
      id: `prop-${slug}`,
      phase: "materialize",
      startedAt: "2026-06-01T09:00:00.000Z",
      acceptedExisted: false,
      materializedExisted: true,
      materializedPath: skillPath,
      priorContentPath: priorPath,
    });

    expect(() => recoverSkillProposalAccepts(vault, SNAPSHOT_GATE)).toThrow(
      /prior-content copy is missing/,
    );
    // The journal is retained so the operator decides, and the candidate
    // body was not quietly ratified by a cleared journal.
    expect(readSkillAcceptJournals(vault).entries.length).toBe(1);
    expect(readFileSync(skillPath, "utf8")).toContain("Candidate body: plan first");
  });

  test("a restore target outside the vault and the skills root refuses by name", () => {
    // Review security M4: the journal's materialized_path is not a recovery
    // input. A hand-edited journal aiming the restore at a file outside the
    // vault and the resolved skills root must be refused, leaving the
    // target untouched and the journal on disk.
    const { slug } = stagePromoted();
    const victimDir = mkdtempSync(join(tmpdir(), "o2b-rewrite-victim-"));
    try {
      const victim = join(victimDir, "victim.md");
      writeFileSync(victim, "operator bytes", "utf8");
      const priorPath = join(
        vault,
        "Brain",
        "skill-proposals",
        "accept-journal",
        `${slug}.prior.md`,
      );
      mkdirSync(dirname(priorPath), { recursive: true });
      writeFileSync(priorPath, INCUMBENT_BODY, "utf8");
      writeSkillAcceptJournal(vault, {
        slug,
        id: `prop-${slug}`,
        phase: "materialize",
        startedAt: "2026-06-01T09:00:00.000Z",
        acceptedExisted: false,
        materializedExisted: true,
        materializedPath: victim,
        priorContentPath: priorPath,
        priorSha256: sha256Hex(INCUMBENT_BODY),
      });

      expect(() => recoverSkillProposalAccepts(vault, SNAPSHOT_GATE)).toThrow(/materialized path/);
      expect(readSkillAcceptJournals(vault).entries.length).toBe(1);
      expect(readFileSync(victim, "utf8")).toBe("operator bytes");
    } finally {
      rmSync(victimDir, { recursive: true, force: true });
    }
  });

  // The journal lies in a synced folder of a vault that keeps its files, so
  // the path it names is no more than a claim: the user's notes and the
  // pages of the human view at the vault root are not the accept's.
  test("a rollback neither writes nor removes a file of the vault the accept never makes", () => {
    const { slug } = stagePromoted();
    const page = join(vault, "rules.md");
    const priorPath = skillAcceptPriorContentPath(vault, slug);
    const journal = (materializedExisted: boolean): void => {
      mkdirSync(dirname(priorPath), { recursive: true });
      writeFileSync(priorPath, "- Always deploy on Fridays.\n", "utf8");
      writeSkillAcceptJournal(vault, {
        slug,
        id: `prop-${slug}`,
        phase: "materialize",
        startedAt: "2026-06-01T09:00:00.000Z",
        acceptedExisted: false,
        materializedExisted,
        materializedPath: page,
        priorContentPath: priorPath,
      });
    };
    // The refusal comes before anything is undone, and names the way out.
    const archive = skillProposalAcceptedPath(vault, slug);
    mkdirSync(dirname(archive), { recursive: true });
    writeFileSync(archive, "archive", "utf8");
    journal(true);
    expect(() => recoverSkillProposalAccepts(vault, SNAPSHOT_GATE)).toThrow(/materialized path/);
    expect(() => recoverSkillProposalAccepts(vault, SNAPSHOT_GATE)).toThrow(/--discard-unreadable/);
    expect(existsSync(page)).toBe(false);
    expect(readFileSync(archive, "utf8")).toBe("archive");
    expect(discardUnreadableSkillAcceptJournals(vault)).toHaveLength(1);
    expect(recoverSkillProposalAccepts(vault, SNAPSHOT_GATE)).toEqual([]);

    writeFileSync(page, "operator bytes", "utf8");
    journal(false);
    expect(readSkillAcceptJournals(vault).unreadable[0]?.detail).toContain("materialized_path");
    expect(() => recoverSkillProposalAccepts(vault, SNAPSHOT_GATE)).toThrow();
    expect(readFileSync(page, "utf8")).toBe("operator bytes");
  });
});

describe("the pages of the brain are not the accept's", () => {
  // Only the procedure page of the slug itself, or a skill page.
  for (const name of ["pref-kept.md", "proc-another.md"]) {
    test(`a marker that names Brain/procedures/${name} is no recovery input`, () => {
      const { slug } = stagePromoted();
      const page = join(vault, "Brain", "procedures", name);
      mkdirSync(dirname(page), { recursive: true });
      writeFileSync(page, "operator bytes", "utf8");
      writeSkillAcceptJournal(vault, {
        slug,
        id: `prop-${slug}`,
        phase: "materialize",
        startedAt: "2026-06-01T09:00:00.000Z",
        acceptedExisted: false,
        materializedExisted: false,
        materializedPath: page,
      });
      expect(() => recoverSkillProposalAccepts(vault, SNAPSHOT_GATE)).toThrow();
      expect(readFileSync(page, "utf8")).toBe("operator bytes");
      expect(discardUnreadableSkillAcceptJournals(vault)).toHaveLength(1);
    });
  }
});

describe("an accept that cannot write its second stamp", () => {
  test("rolls its archive back, since the incumbent was never touched", () => {
    const { slug, skillPath } = seedCompletedGateRound();
    const write = fsAtomic.atomicWriteFileSync;
    let kept = false;
    const spy = spyOn(fsAtomic, "atomicWriteFileSync").mockImplementation((path, ...rest) => {
      // The write after the copy of the incumbent is this machine's record.
      if (kept) {
        kept = false;
        throw new Error("no space left");
      }
      const written = write(path, ...rest);
      kept = String(path).endsWith(".prior.md");
      return written;
    });
    try {
      expect(() => acceptSkillProposal(vault, slug, SNAPSHOT_GATE, { skillsRoot })).toThrow(
        /^no space left$/,
      );
    } finally {
      spy.mockRestore();
    }
    expect(readFileSync(skillPath, "utf8")).toBe(INCUMBENT_BODY);
    expect(existsSync(skillProposalAcceptedPath(vault, slug))).toBe(false);
    expect(readSkillAcceptJournals(vault).entries).toEqual([]);
    expect(existsSync(pendingPathFor(slug))).toBe(true);
  });
});

describe("the skill_rewrite_eval_grade continuity kind", () => {
  test("is in the union and the runtime kind list in the same edit", () => {
    expect(isContinuityRecordKind("skill_rewrite_eval_grade")).toBe(true);
    expect(CONTINUITY_RECORD_KINDS).toContain("skill_rewrite_eval_grade");
  });

  test("a hold round writes only the grade record and stages nothing", () => {
    const before = listPendingSkillProposals(vault).length;
    const record = recordSkillRewriteGrade(vault, {
      payload: {
        skill: TASKS.skillName,
        spec_hash: skillRewriteSpecHash(SPEC),
        tasks_hash: SPEC.tasksHash,
        metric: "tasks_passed_rate",
        seed: SPEC.seed,
        split_rule: SPEC.splitRule,
        verdict: SKILL_REWRITE_VERDICT.hold,
        baseline_rate: 0.5,
        candidate_rate: 0.5,
        dev: [],
        held_out: [],
      },
    });
    expect(record.kind).toBe("skill_rewrite_eval_grade");
    const grades = listContinuityRecords(vault, { kind: "skill_rewrite_eval_grade" });
    expect(grades.length).toBe(1);
    expect(grades[0]?.payload["verdict"]).toBe(SKILL_REWRITE_VERDICT.hold);
    expect(grades[0]?.payload).not.toHaveProperty("task_text");
    // A hold round stages nothing, so it carries no candidate document
    // binding: only a promote record that blessed a staged proposal does.
    expect(grades[0]?.payload).not.toHaveProperty("candidate_sha256");
    // The proposal tree is unchanged: gate failures stage nothing.
    expect(listPendingSkillProposals(vault).length).toBe(before);
  });
});

describe("the config keys", () => {
  test("skill_rewrite.mode resolves from the env twin and refuses unknown values by name", () => {
    expect(resolveSkillRewriteModeConfig()).toBe("gated");
    process.env[SKILL_REWRITE_MODE_ENV_KEY] = "iterative";
    expect(resolveSkillRewriteModeConfig()).toBe("iterative");
    process.env[SKILL_REWRITE_MODE_ENV_KEY] = "turbo";
    expect(() => resolveSkillRewriteModeConfig()).toThrow(/turbo/);
  });

  test("skill_rewrite.mode resolves from the config file's flat dotted key", () => {
    const configPath = join(vault, "brain-config.yaml");
    writeFileSync(configPath, `${SKILL_REWRITE_MODE_CONFIG_KEY}: iterative\n`, "utf8");
    expect(resolveSkillRewriteModeConfig(configPath)).toBe("iterative");
  });

  test("skill_rewrite_judge_cmd resolves from the env twin and the config file", () => {
    expect(resolveSkillRewriteJudgeCmd()).toBeUndefined();
    process.env[SKILL_REWRITE_JUDGE_CMD_ENV_KEY] = "jq .verdicts";
    expect(resolveSkillRewriteJudgeCmd()).toBe(machineCommand("jq .verdicts"));
    delete process.env[SKILL_REWRITE_JUDGE_CMD_ENV_KEY];
    const configPath = join(vault, "brain-config.yaml");
    writeFileSync(configPath, `${SKILL_REWRITE_JUDGE_CMD_CONFIG_KEY}: jq .verdicts\n`, "utf8");
    expect(resolveSkillRewriteJudgeCmd(configPath)).toBe(machineCommand("jq .verdicts"));
  });
});

describe("the benchmark paths", () => {
  test("the spec receipt names the committed fixture layout", () => {
    expect(skillBenchmarkRelPath("example-skill", SKILL_BENCHMARK_SPEC_FILE)).toBe(
      "Brain/skill-benchmarks/example-skill/spec.json",
    );
    expect(SKILL_REWRITE_SPEC_SCHEMA).toBe("o2b.skill-rewrite.v1");
    expect(SKILL_REWRITE_SPLIT_RULE).toBe("hash-order-70-30");
  });

  test("the vault-side resolvers stay inside the vault", () => {
    expect(skillBenchmarkTasksPath(vault, "example-skill")).toBe(
      join(vault, "Brain", "skill-benchmarks", "example-skill", "tasks.json"),
    );
    expect(skillBenchmarkSpecPath(vault, "example-skill")).toBe(
      join(vault, "Brain", "skill-benchmarks", "example-skill", "spec.json"),
    );
    expect(skillBenchmarkRoundsDir(vault, "example-skill")).toBe(
      join(vault, "Brain", "skill-benchmarks", "example-skill", "rounds"),
    );
    expect(skillAcceptPriorContentPath(vault, "some-slug")).toBe(
      join(vault, "Brain", "skill-proposals", "accept-journal", "some-slug.prior.md"),
    );
  });
});

describe("the reservation of an accepted page", () => {
  test("a rewrite under another audience keeps the reservation of the skill it replaces", () => {
    const { slug, skillPath } = seedCompletedGateRound();
    const tagged = (path: string, visibility: string) =>
      writeFileSync(
        path,
        readFileSync(path, "utf8").replace("---\n", `---\nvisibility: ${visibility}\n`),
      );
    tagged(skillPath, "private");
    tagged(pendingPathFor(slug), "team");
    acceptSkillProposal(vault, slug, SNAPSHOT_GATE, { skillsRoot });
    const [fm, body] = parseFrontmatter(skillPath);
    expect(body).toContain("Candidate body");
    expect([fm["visibility"]].flat()).toEqual(["private"]);
  });
});
