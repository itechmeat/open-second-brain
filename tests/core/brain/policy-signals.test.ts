/**
 * The portable diagnostic facts under `src/core/brain/policy/signals/`
 * (OpenSpec change `decouple-store-and-diagnostics`, Decision 3): the
 * signal shape, the registry and its ordered fragments, the codes, and the
 * consent and naming contracts load nothing of the doctor, the health
 * checks, the repair driver or the host. The registry never imports a
 * check; a check reads its code from the lower leaf the registry reads.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { buildGraph } from "../../../scripts/boundaries/graph.ts";
import { DIAGNOSTIC_SIGNALS } from "../../../src/core/brain/policy/signals/registry.ts";
import { EXIT_SIGNALS } from "../../../src/core/brain/policy/signals/table-exits.ts";
import { REPAIR_AND_DOCTOR_SIGNALS } from "../../../src/core/brain/policy/signals/table-repair-and-doctor.ts";
import { STATE_SIGNALS } from "../../../src/core/brain/policy/signals/table-states.ts";

const ROOT = resolve(import.meta.dir, "..", "..", "..");
const SIGNALS_DIR = "src/core/brain/policy/signals/";
/** The one file outside the directory the facts read: a policy leaf of its own. */
const POLICY_LEAVES: ReadonlySet<string> = new Set(["src/core/brain/policy/write-refusal-exit.ts"]);
/**
 * The kernel door the facts may read below them: the collision command the
 * codes name lives in the text kernel, which loads no doctor, check, repair
 * driver or host code.
 */
const KERNEL_DOORS: ReadonlySet<string> = new Set(["src/core/text/index.ts"]);
const FRAGMENTS = ["table-repair-and-doctor.ts", "table-states.ts", "table-exits.ts"] as const;

describe("the diagnostic facts below the repair driver", () => {
  const graph = buildGraph(ROOT);

  test("every import of the facts stays among them or names a policy leaf", () => {
    const escaping = graph.edges
      .filter((edge) => edge.from.startsWith(SIGNALS_DIR))
      .filter((edge) => edge.external || !edge.to.startsWith(SIGNALS_DIR))
      .filter((edge) => !POLICY_LEAVES.has(edge.to) && !KERNEL_DOORS.has(edge.to))
      .map(({ from, to }) => ({ from, to }));
    expect(escaping).toEqual([]);
  });

  test("the check modules and their outside readers take the codes from the lower leaf", () => {
    const checkCodes = `${SIGNALS_DIR}check-codes.ts`;
    const readers = graph.edges
      .filter((edge) => edge.to === checkCodes)
      .map((edge) => edge.from)
      .filter((from) => !from.startsWith(SIGNALS_DIR))
      .toSorted();
    expect(readers).toEqual([
      "src/cli/store-path.ts",
      "src/core/brain/doctor/attestation-check.ts",
      "src/core/brain/doctor/entity-checks.ts",
      "src/core/brain/doctor/git-tracked-state-check.ts",
      "src/core/brain/doctor/receipt-content-drift-check.ts",
      "src/core/brain/doctor/storage-capacity.ts",
      "src/core/brain/doctor/store-check.ts",
      "src/core/brain/doctor/store-gap-check.ts",
      "src/mcp/brain/ingest-source-tools.ts",
    ]);
  });
});

describe("the registry over its fragments", () => {
  test("one lookup holds every fragment entry, in fragment order", () => {
    const ordered = [...REPAIR_AND_DOCTOR_SIGNALS, ...STATE_SIGNALS, ...EXIT_SIGNALS].map(
      (signal) => signal.code,
    );
    expect([...DIAGNOSTIC_SIGNALS.keys()]).toEqual([...new Set(ordered)]);
    for (const signal of DIAGNOSTIC_SIGNALS.values()) expect(Object.isFrozen(signal)).toBe(true);
  });

  test.each(["recall-channel-silent", "recovery-point-stale", "vault-frozen"])(
    "%s is registered and spelled as a literal, so the exit census never follows the registry",
    (code) => {
      expect(DIAGNOSTIC_SIGNALS.has(code)).toBe(true);
      const spelled = FRAGMENTS.filter((file) =>
        readFileSync(join(ROOT, SIGNALS_DIR, file), "utf8").includes(`code: "${code}",`),
      );
      expect(spelled).toHaveLength(1);
    },
  );
});
