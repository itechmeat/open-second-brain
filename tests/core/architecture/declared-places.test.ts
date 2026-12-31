/**
 * Every place that hides credentials says whether it hides the owner's
 * declared words too, and why. A module that calls the redactor and is not in
 * this table fails, so a new place is decided and not forgotten.
 */
import { describe, expect, test } from "bun:test";

import { sourcesBelow } from "../../helpers/shipped-sources.ts";

/** The calls that hide credentials, by the module that owns them. */
const REDACTOR_CALL_RE =
  /\b(?:redactRawOutput|scanRawOutput|redactStructured|redactForEgress|redactConfigMapping|sanitiseTextField|hideCredentials|stripSignInSecrets|stripSignInSecretsIn|stripPrivateAndSignIn|redactSpecifierCredentials)\(/;
/** The calls that hide declared words. */
const DECLARED_CALL_RE =
  /\b(?:hideDeclaredInRow|hideDeclaredInText|declaredForExport|declaredForModelCall)\(/;
const NOT_APPLIED_RE = /declared: "not-applied"/;

/** The two modules that define the calls. */
const OWNERS = new Set(["src/core/redactor.ts", "src/core/egress/guard.ts"]);

const MEMORY = "it is the memory itself, which an agent at the owner's machine reads";
const LEAVES = "it leaves the machine";
const STORED = "it is a stored row or result";

type Answer = readonly ["yes" | "no" | "caller", string];

const PLACES: Readonly<Record<string, Answer>> = {
  "src/cli/brain/verbs/bank-export.ts": ["yes", LEAVES],
  "src/cli/brain/verbs/board.ts": ["yes", LEAVES],
  "src/cli/brain/verbs/continuity.ts": ["yes", LEAVES],
  "src/cli/brain/verbs/explorer.ts": ["yes", LEAVES],
  "src/cli/brain/verbs/export.ts": ["yes", LEAVES],
  "src/cli/brain/verbs/graph-export.ts": ["yes", LEAVES],
  "src/cli/brain/verbs/knowledge-pack.ts": ["yes", LEAVES],
  "src/cli/brain/verbs/okf-export.ts": ["yes", LEAVES],
  "src/cli/brain/verbs/redaction.ts": ["no", "it shows what the list hides, entry by entry"],
  "src/cli/dispatch.ts": ["yes", LEAVES],
  "src/core/decision-model/converse.ts": ["yes", LEAVES],
  "src/core/decision-model/llm-emulation.ts": ["yes", LEAVES],
  "src/core/decision-model/systemone.ts": ["yes", LEAVES],
  "src/core/audit/continuity/store.ts": ["yes", STORED],
  "src/core/brain/payload-registry.ts": ["yes", STORED],
  "src/core/delivery/anticipatory-cache.ts": ["yes", STORED],
  "src/core/delivery/pre-compact-extract.ts": ["yes", STORED],
  "src/core/reliability/audit.ts": ["yes", STORED],
  "src/mcp/artifact-store.ts": ["yes", STORED],

  "src/core/egress/consent-stamp.ts": ["caller", "the caller's policy says it and has no default"],
  "src/core/audit/continuity/redaction.ts": ["caller", "the store hides them in what it returns"],

  "src/cli/brain/verbs/secret.ts": ["no", "an import finds each sealed entry by its name"],
  "src/cli/json-helpers.ts": ["no", "a receipt shown at the owner's machine"],
  "src/cli/mcp-fault-guard.ts": ["no", "a fault line shown at the owner's machine"],
  "src/core/audit/gate-telemetry.ts": ["no", "the store of the row it makes hides them"],
  "src/core/audit/generation-reports.ts": ["no", "the store of the row it makes hides them"],
  "src/core/audit/continuity/promote-host-memory.ts": ["no", MEMORY],
  "src/core/brain/dedup-hash.ts": ["no", "words compared by their hash, in no export"],
  "src/core/brain/link-graph/session-mining.ts": ["no", "it asks whether a text is a credential"],
  "src/core/brain/notes/marker-writeback.ts": ["no", MEMORY],
  "src/core/brain/notes/note.ts": ["no", MEMORY],
  "src/core/brain/notes/pending/settlement.ts": ["no", MEMORY],
  "src/core/brain/portability/knowledge-pack.ts": ["no", "it asks whether a text is a credential"],
  "src/core/brain/secrets/exec.ts": ["no", "the command's own answer; its row takes the list"],
  "src/core/brain/session-lifecycle.ts": ["no", MEMORY],
  "src/core/brain/session-recall.ts": ["no", "the store of the row it makes hides them"],
  "src/core/brain/session-summary.ts": ["no", "the store of the row it makes hides them"],
  "src/core/brain/sessions/dream-transcript.ts": ["no", MEMORY],
  "src/core/brain/sessions/import.ts": ["no", MEMORY],
  "src/core/brain/temporal/explorer.ts": ["no", "the owner's own view"],
  "src/core/claims/dead-ends.ts": ["no", MEMORY],
  "src/core/claims/fact-extract.ts": ["no", MEMORY],
  "src/core/claims/tensions.ts": ["no", MEMORY],
  "src/core/commitments/decisions/open-store.ts": ["no", MEMORY],
  "src/core/commitments/decisions/record.ts": ["no", MEMORY],
  "src/core/commitments/exact-state.ts": ["no", MEMORY],
  "src/core/delivery/capture-entry.ts": [
    "no",
    "it waits on this device alone; the rows made from it take the list, and a rule keeps its words",
  ],
  "src/core/delivery/handoff.ts": ["no", MEMORY],
  "src/core/delivery/pinned-project.ts": ["no", MEMORY],
  "src/core/delivery/post-compact-audit.ts": ["no", "the store of the row it makes hides them"],
  "src/core/install/adapters/_json-mcp.ts": ["no", "a plan shown at the owner's machine"],
  "src/core/install/wire-probe.ts": ["no", "a finding shown at the owner's machine"],
  "src/core/project-history/resume/line.ts": ["no", MEMORY],
  "src/core/pulse/ask-prose.ts": ["no", "the call it is sent with takes the list"],
  "src/core/rules/apply-evidence.ts": ["no", MEMORY],
  "src/core/rules/extract-signals.ts": ["no", MEMORY],
  "src/core/rules/lifecycle/correction.ts": ["no", MEMORY],
  "src/core/rules/lifecycle/tombstone.ts": ["no", MEMORY],
  "src/core/rules/merge.ts": ["no", MEMORY],
  "src/core/rules/signal.ts": ["no", MEMORY],
  "src/core/search/query-demand.ts": ["no", "words compared one by one, in no export"],
  "src/core/sources/capture/capture-note.ts": ["no", MEMORY],
  "src/core/sources/ingest/extract-html.ts": ["no", MEMORY],
  "src/core/sources/ingest/extract-source.ts": ["no", MEMORY],
  "src/core/sources/ingest/ingest.ts": ["no", MEMORY],
  "src/core/sources/ingest/pre-extract-seeds.ts": ["no", MEMORY],
  "src/core/sources/ingest/table-note.ts": ["no", MEMORY],
  "src/core/sources/provenance/source-archive.ts": ["no", MEMORY],
  "src/core/sources/research/external-fetch.ts": ["no", "an error shown at the owner's machine"],
  "src/core/upkeep/maintenance/custom-tasks.ts": ["no", "an error shown at the owner's machine"],
  "src/mcp/error-redaction.ts": ["no", "an error, which names what the caller asked for"],
  "src/mcp/tools.ts": ["no", "the status shows the owner their own paths"],
  "src/openclaw/index.ts": ["no", "the status shows the owner their own paths"],
};

const codeOf = (text: string): string =>
  text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("the places that hide credentials", () => {
  const sources = new Map(
    sourcesBelow("src")
      .filter(({ path }) => !OWNERS.has(path))
      .map(({ path, text }) => [path, codeOf(text)]),
  );

  test("each says whether it hides declared words", () => {
    const found = [...sources].flatMap(([path, code]) =>
      REDACTOR_CALL_RE.test(code) || DECLARED_CALL_RE.test(code) ? [path] : [],
    );
    expect(found.toSorted()).toEqual(Object.keys(PLACES).toSorted());
  });

  for (const [path, [answer, reason]] of Object.entries(PLACES)) {
    test(`${path}: ${answer}, ${reason}`, () => {
      const code = sources.get(path) ?? "";
      expect(DECLARED_CALL_RE.test(code)).toBe(answer === "yes");
      // The guard is told in words that a payload goes out with its names.
      const guarded = /\bredactForEgress\(/.test(code);
      expect(NOT_APPLIED_RE.test(code)).toBe(guarded && answer === "no");
    });
  }
});
