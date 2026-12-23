/**
 * Every call that writes a Brain page, with what it does to the fields the
 * page already holds.
 *
 * A writer that renders a page whole from a parsed record drops the
 * reservation, the owner and every key it does not know, and the page then
 * answers a remote reader. `rewriteLaneText` and `withHeldFields` keep those
 * fields. So each file that calls a page writer is listed here with the
 * number of its calls and the way the held fields survive; a new call, or
 * one more in a listed file, fails until it is judged. A page written as
 * plain text through `atomicWriteFileSync` is not seen here; those writers
 * are held by `tests/core/lanes/rewrite-keeps-held-fields.test.ts`.
 */
import { expect, test } from "bun:test";
import { join } from "node:path";

import { lexSource } from "../../helpers/source-lexer.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const CALL_RE =
  /(?<!function\s)(?<![.\w])(?:writeLaneText|writeLanePage|writeFrontmatterAtomic|writeFrontmatter)\(/gu;

/**
 * - `create`: the page did not exist (an exclusive create, or a slot found free).
 * - `edit`: the page's whole parsed map is written back with a change.
 * - `held`: the fields go through `withHeldFields` or `keepHeldFields`.
 * - `data`: no page: JSON, JSONL or an archived text without fields of its own.
 * - `whole`: the caller's or the source's complete page is stored on purpose, an
 *   archived copy included.
 */
type Way = "create" | "edit" | "held" | "data" | "whole";

const WRITERS: Readonly<Record<string, ReadonlyArray<Way>>> = {
  "src/cli/brain/verbs/foresight.ts": ["held"],
  "src/cli/brain/verbs/tiers.ts": ["edit"],
  "src/cli/dispatch.ts": ["whole"],
  "src/core/brain/authored-at-backfill.ts": ["edit"],
  "src/core/brain/derived-artifact.ts": ["data"],
  "src/core/brain/doctor/health/remediation.ts": ["edit"],
  "src/core/brain/doctor/health/thesis.ts": ["create"],
  "src/core/brain/doctor/repair.ts": ["edit", "edit"],
  "src/core/brain/link-graph/bridge-discovery.ts": ["data", "edit"],
  "src/core/brain/link-graph/co-occurrence.ts": ["data"],
  "src/core/brain/link-graph/hallways.ts": ["data"],
  "src/core/brain/link-graph/orphan-repair.ts": ["edit"],
  "src/core/brain/link-graph/repair-lane.ts": ["edit"],
  "src/core/brain/notes/create-note.ts": ["create"],
  "src/core/brain/notes/pending/pending-lanes.ts": ["create", "create", "edit"],
  "src/core/brain/notes/write-session/personas.ts": ["held"],
  "src/core/brain/notes/write-session/store.ts": ["data", "data"],
  "src/core/brain/portability/graph.ts": ["held"],
  "src/core/brain/portability/okf.ts": ["whole"],
  "src/core/brain/privacy-marker-restamp.ts": ["edit", "edit"],
  "src/core/brain/report-snapshot.ts": ["data"],
  "src/core/claims/attributes.ts": ["edit", "edit"],
  "src/core/claims/dead-ends.ts": ["create"],
  "src/core/claims/design-note.ts": ["create"],
  "src/core/claims/entities/label-hygiene.ts": ["edit"],
  "src/core/claims/entities/page-merge.ts": ["edit", "edit"],
  "src/core/claims/entities/registry.ts": ["edit"],
  "src/core/claims/labels.ts": ["edit", "edit"],
  "src/core/claims/tensions.ts": ["create"],
  "src/core/commitments/decisions/open-store.ts": ["create"],
  "src/core/commitments/decisions/record.ts": ["create"],
  "src/core/commitments/obligations.ts": ["create", "whole"],
  "src/core/commitments/pledge-intake.ts": ["edit"],
  "src/core/commitments/pledges.ts": ["create", "edit", "whole"],
  "src/core/delivery/attention-flows.ts": ["create"],
  "src/core/delivery/handoff.ts": ["held"],
  "src/core/delivery/pin.ts": ["edit"],
  "src/core/dream/dream-stage.ts": ["data", "data", "data", "data", "data"],
  "src/core/dream/queue/rollup-work.ts": ["held"],
  "src/core/project-history/architect/generate.ts": ["edit"],
  "src/core/project-history/git/decisions.ts": ["create"],
  "src/core/rules/expiration-set.ts": ["edit"],
  "src/core/rules/lifecycle/correction.ts": ["edit"],
  "src/core/rules/lifecycle/temporal-replace.ts": ["edit"],
  "src/core/rules/lifecycle/tombstone.ts": ["edit"],
  "src/core/rules/preference.ts": ["held", "edit"],
  "src/core/rules/signal-retire.ts": ["edit"],
  "src/core/rules/signal.ts": ["create"],
  "src/core/rules/standing-rules-write.ts": ["whole"],
  "src/core/search/gaps/gap-loop.ts": ["create", "edit"],
  "src/core/sources/capture/capture-note.ts": ["create"],
  "src/core/sources/distill/distill-source.ts": ["held"],
  "src/core/sources/ingest/ingest.ts": ["held"],
  "src/core/sources/provenance/source-archive.ts": ["create", "data"],
  "src/core/sources/research/research.ts": ["held"],
  "src/core/store/lane-pages.ts": ["edit", "held", "edit"],
  "src/core/surface/procedural-memory.ts": ["data"],
  "src/core/surface/skill-proposals.ts": [
    "create",
    "create",
    "create",
    "create",
    "edit",
    "create",
    "held",
    "whole",
    "edit",
    "edit",
    "edit",
    "edit",
  ],
  "src/core/upkeep/heal-run.ts": ["edit"],
  "src/mcp/brain/admin-policy-tools.ts": ["edit"],
};

test("every page writer says what happens to the fields the page holds", async () => {
  const found: Record<string, number> = {};
  for await (const file of new Bun.Glob("src/**/*.ts").scan(REPO_ROOT)) {
    const rel = file.replaceAll("\\", "/");
    const code = lexSource(await Bun.file(join(REPO_ROOT, file)).text()).code;
    const calls = [...code.matchAll(CALL_RE)].length;
    if (calls > 0) found[rel] = calls;
  }
  expect(found).toEqual(Object.fromEntries(Object.entries(WRITERS).map(([f, w]) => [f, w.length])));
});
