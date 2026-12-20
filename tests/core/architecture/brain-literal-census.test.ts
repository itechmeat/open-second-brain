/**
 * The 2.10 verify as a census of LITERAL mentions (task 2.10, design D14
 * items 2 and 17): every `Brain/` literal and every `"Brain"` path
 * segment in `src/` code (comments excluded, through the shared source
 * lexer) must sit in a module this allowlist names with a reason. It does
 * not see code that reaches the tree through the path constants
 * (`BRAIN_ROOT_REL`, the `brainDirs*()` family); whether such code writes
 * the tree on a switched machine is proved by the store-only writer and
 * reader suites (a tree digest per surface), and that every vault writer
 * carries a guard by `tests/core/brain/vault-guard-census.test.ts`. The
 * modules allowed to spell the path out:
 *
 *  - a record-lane module that addresses its pages by their legacy path
 *    and reads and writes them through the lane page store (D14 item 2);
 *  - a legacy reader or writer that runs on an unswitched machine only,
 *    the store-only branch beside it reading the store;
 *  - the migration, its exporters and the doctor's migration checks;
 *  - a note wall (D14 item 17) or the vault adapter;
 *  - text: a help line, message or description that names the layout,
 *    from which no path is built;
 *  - a label: an audit target, a provenance key or a path prefix used to
 *    classify, never opened.
 *
 * It fails on a module with a hit that is not listed (a new writer or
 * reader of the legacy tree) and on a listed module with no hit left (a
 * stale entry), so the list stays exactly the set of modules that still
 * name the tree.
 */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { lexSource } from "../../helpers/source-lexer.ts";
import { SOURCE_SCAN_BUDGET_MS } from "../../helpers/source-scan-timeout.ts";

// A test here reads the whole source tree; see tests/helpers/source-scan-timeout.ts.
setDefaultTimeout(SOURCE_SCAN_BUDGET_MS);

const REPO = join(import.meta.dir, "..", "..", "..");
const SRC = join(REPO, "src");

/** A `Brain/` literal or a lone `"Brain"` segment (any quote). */
const BRAIN_RE = /Brain\/|(["'`])Brain\1/;

const LANE =
  "record-lane module: its pages are addressed by their legacy path (the lane path rule, " +
  "design D14 item 2), and every read and write goes through the lane page store, so a " +
  "store-only machine writes lane-entry records and no file under Brain/";
const LEGACY =
  "legacy reader or writer of an unswitched machine: the module branches on store-only mode " +
  "and a switched machine reads and writes the store instead";
const LEDGER =
  "the legacy directory of a store ledger (task 2.10 WP3): written only by the dual-write " +
  "branch of an unswitched machine; a store-only machine appends the ledger's store rows";
const MIGRATION = "the migration, the rollback or a check of them: its job is the legacy tree";
const NOTE_WALL = "a note wall (design D14 item 17): it refuses the legacy tree as a note target";
const ADAPTER =
  "a hand-edited file of the user's vault read through the vault adapter (absent means no " +
  "such file); not brain state";
const TEXT =
  "text only: a help line, message, description or config-template comment that names the " +
  "legacy layout to a person; no path is built from it";
const LABEL =
  "a label, not a path: an audit or receipt target, a provenance key, a wikilink target or " +
  "a path prefix used to classify or exclude, never opened";
const DEFINITION = "the one definition of the legacy root's name (BRAIN_ROOT_REL)";
const FIXTURE = "builds a throwaway fixture vault (bench, doctor self-test) whose layout it names";

const ALLOWLIST: Readonly<Record<string, string>> = Object.freeze({
  "src/cli/aider.ts": TEXT,
  "src/cli/brain/help-text.ts": TEXT,
  "src/cli/brain/snapshot-render.ts": TEXT,
  "src/cli/brain/verbs/bridges.ts": LANE,
  "src/cli/brain/verbs/clusters.ts": LANE,
  "src/cli/brain/verbs/continuity.ts": TEXT,
  "src/cli/brain/verbs/dream.ts": TEXT,
  "src/cli/brain/verbs/explorer.ts": TEXT,
  "src/cli/brain/verbs/foresight.ts": LANE,
  "src/cli/brain/verbs/hallways.ts": TEXT,
  "src/cli/brain/verbs/import-claude-memory.ts": TEXT,
  "src/cli/brain/verbs/lessons.ts": TEXT,
  "src/cli/brain/verbs/links.ts": LABEL,
  "src/cli/brain/verbs/procedural-memory.ts": LANE,
  "src/cli/brain/verbs/rollback.ts": TEXT,
  "src/cli/brain/verbs/snapshot.ts": TEXT,
  "src/cli/brain/verbs/upgrade.ts": TEXT,
  "src/cli/discipline.ts": TEXT,
  "src/cli/install/init-interactive.ts": TEXT,
  "src/cli/onboarding.ts": LEGACY,
  "src/cli/registrations/core/delivery.ts": TEXT,
  "src/cli/registrations/core/store.ts": TEXT,
  "src/cli/vault/help-text.ts": TEXT,
  "src/core/search/bench/fixture.ts": FIXTURE,
  "src/core/project-history/architect/decisions.ts": LANE,
  "src/core/project-history/architect/generate.ts": LANE,
  "src/core/sources/capture/capacity-remedy.ts": TEXT,
  "src/core/sources/capture/capture-note.ts": TEXT,
  "src/core/claims/claim-graph.ts": LABEL,
  "src/core/brain/config-template.ts": TEXT,
  "src/core/delivery/context-pack.ts": LABEL,
  "src/core/audit/continuity/promote-host-memory.ts": TEXT,
  "src/core/claims/dead-ends.ts": LANE,
  "src/core/commitments/decisions/receipts.ts": LEDGER,
  "src/core/claims/design-note.ts": LANE,
  "src/core/brain/policy/destructive-sites.ts": TEXT,
  "src/core/brain/diarization.ts": LABEL,
  "src/core/brain/doctor/exits.ts": TEXT,
  "src/core/brain/doctor/embedding-sunset-check.ts": TEXT,
  "src/core/brain/doctor/inbox-archive-check.ts": TEXT,
  "src/core/brain/doctor/link-checks.ts": TEXT,
  "src/core/brain/doctor/migration-check.ts": MIGRATION,
  "src/core/brain/doctor/planted-rows-check.ts": TEXT,
  "src/core/brain/doctor/store-integrity.ts": TEXT,
  "src/core/dream/dream-stage.ts": LANE,
  "src/core/claims/entities/lexicon.ts": LANE,
  "src/core/claims/entities/person-nicknames.ts": LANE,
  "src/core/brain/portability/export.ts": TEXT,
  "src/core/rules/extract-signals.ts": LABEL,
  "src/core/project-history/git/decisions.ts": LANE,
  "src/core/project-history/git/store.ts": LEDGER,
  "src/core/audit/attestation/store-facts.ts": LEDGER,
  "src/core/delivery/handoff.ts": LANE,
  "src/core/upkeep/heal-run.ts": LABEL,
  "src/core/upkeep/hygiene/apply.ts": LABEL,
  "src/core/brain/idea-discovery.ts": LEGACY,
  "src/core/install/init.ts": TEXT,
  "src/core/commitments/intentions.ts": LANE,
  "src/core/brain/link-graph/bridge-discovery.ts": LANE,
  "src/core/brain/link-graph/co-occurrence.ts": LANE,
  "src/core/brain/link-graph/communities.ts": LANE,
  "src/core/brain/link-graph/hallways.ts": LANE,
  "src/core/brain/log.ts": LABEL,
  "src/core/brain/manifest.ts": TEXT,
  "src/core/audit/metrics.ts": LEDGER,
  "src/core/brain/no-vault.ts": TEXT,
  "src/core/brain/notes/destructive-effects.ts": LABEL,
  "src/core/brain/notes/lifecycle.ts": TEXT,
  "src/core/brain/payload-registry.ts": TEXT,
  "src/core/brain/policy/permissions/document.ts": ADAPTER,
  "src/core/brain/policy/load.ts": TEXT,
  "src/core/brain/portability/knowledge-pack.ts": TEXT,
  "src/core/rules/preference.ts": TEXT,
  "src/core/surface/procedural-graph.ts": LANE,
  "src/core/surface/procedural-memory.ts": LANE,
  "src/core/brain/profile-doc.ts": LANE,
  "src/core/brain/recompile.ts": LABEL,
  "src/core/brain/report-snapshot.ts": LANE,
  "src/core/dream/rollup-ladder.ts": LABEL,
  "src/core/dream/queue/rollup-work.ts":
    "the rollup summary's apply writes the note the dream agent wrote at the rollup ladder's " +
    "Brain/rollups/ target through the lane page store on a store-served brain, and as a file " +
    "only on a legacy-tree brain",
  "src/core/claims/schema-mutate.ts": LABEL,
  "src/core/claims/schema-report.ts": LABEL,
  "src/core/brain/session-lifecycle.ts": LABEL,
  "src/core/surface/skill-page-drafts.ts": LABEL,
  "src/core/surface/skill-proposals.ts": LANE,
  "src/core/snapshots/snapshot-diff.ts": LEGACY,
  "src/core/snapshots/snapshot-gate.ts": TEXT,
  "src/core/snapshots/snapshot.ts": TEXT,
  "src/core/brain/temporal/weekly-brief.ts": LABEL,
  "src/core/commitments/triggers/store.ts": LANE,
  "src/core/claims/truth/store.ts": LEDGER,
  "src/core/maintenance/upgrade.ts": MIGRATION,
  "src/core/upkeep/watchdog.ts": LABEL,
  "src/core/brain/wikilink.ts": LABEL,
  "src/core/brain/notes/write-session/panel-target.ts": NOTE_WALL,
  "src/core/brain/notes/write-session/personas.ts": LANE,
  "src/core/brain/notes/write-session/store.ts": LANE,
  "src/core/brain/notes/write-session/validate.ts": NOTE_WALL,
  "src/core/decision-model/diagnostics.ts": TEXT,
  "src/core/install/doctor-selftest.ts": FIXTURE,
  "src/core/fs/vault-layout.ts": DEFINITION,
  "src/core/install/ownership.ts": TEXT,
  "src/core/search/activation/decay.ts": LABEL,
  "src/core/search/feedback.ts": LEDGER,
  "src/core/search/indexer.ts": LABEL,
  "src/core/search/pipeline/candidate-signals.ts": LABEL,
  "src/core/search/reinforce.ts": LEDGER,
  "src/core/search/visibility-surface-registry.ts": TEXT,
  "src/core/state/surfaces.ts": TEXT,
  "src/core/store-migration/auto-removal.ts": TEXT,
  "src/core/brain/policy/write-binding/index.ts": TEXT,
  "src/mcp/brain/context-tools.ts": NOTE_WALL,
  // Task 3.19 moved the handlers with the literals into sibling modules;
  // the entries follow the code they excuse.
  "src/mcp/brain/dream-tools.ts": TEXT,
  "src/mcp/brain/knowledge-lane-tools.ts": LANE,
  "src/mcp/brain/procedure-tools.ts": LANE,
  "src/mcp/skill-tools.ts": TEXT,
});

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).toSorted()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (name.endsWith(".ts")) out.push(path);
  }
  return out;
}

/** Every `src/` module with a hit in its code, with the first hit's line. */
function hits(): Map<string, string> {
  const out = new Map<string, string>();
  for (const path of sourceFiles(SRC)) {
    const code = lexSource(readFileSync(path, "utf8")).withoutComments;
    const lines = code.split("\n");
    const at = lines.findIndex((line) => BRAIN_RE.test(line));
    if (at === -1) continue;
    out.set(relative(REPO, path).split("\\").join("/"), `${at + 1}: ${lines[at]!.trim()}`);
  }
  return out;
}

describe("legacy Brain/ tree census (task 2.10 verify)", () => {
  test("every module naming the legacy tree in code is allowlisted with a reason", () => {
    const unlisted = [...hits()]
      .filter(([path]) => ALLOWLIST[path] === undefined)
      .map(([path, line]) => `${path}:${line}`);
    expect(unlisted).toEqual([]);
  });

  test("no allowlist entry outlives the mention it excuses", () => {
    const present = hits();
    expect(Object.keys(ALLOWLIST).filter((path) => !present.has(path))).toEqual([]);
  });

  test("every reason is a written sentence", () => {
    for (const reason of Object.values(ALLOWLIST)) expect(reason.length).toBeGreaterThan(40);
  });

  test("the detector sees the shapes it measures and skips comments", () => {
    expect(BRAIN_RE.test('join(vault, "Brain", "x")')).toBe(true);
    expect(BRAIN_RE.test("`Brain/inbox/${name}`")).toBe(true);
    expect(BRAIN_RE.test("const BrainStore = 1")).toBe(false);
    const lexed = lexSource("// see Brain/log\nconst a = 1;\n").withoutComments;
    expect(BRAIN_RE.test(lexed)).toBe(false);
  });
});
