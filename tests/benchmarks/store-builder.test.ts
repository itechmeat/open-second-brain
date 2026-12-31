/** The builder of synthetic stores: equal bytes for an equal seed, and a store the product opens. */
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { buildStore, STORE_BYTES } from "../../benchmarks/seeds/store.ts";
import { synthesiseBrain } from "../../benchmarks/seeds/brain.ts";
import { o2b, projectFolder } from "../../benchmarks/lib/place.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { REPO_ROOT } from "./variant-build.ts";

// Tests here start processes; see tests/helpers/cli-timeout.ts.
setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const NOW = Date.UTC(2026, 5, 15, 12);
const work = mkdtempSync(join(tmpdir(), "o2b-store-builder-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

function built(name: string, options: Partial<Parameters<typeof buildStore>[1]> = {}): string {
  const store = join(work, name);
  buildStore(store, { seed: 7, now: NOW, bytes: 300_000, ...options });
  return store;
}

const filesOf = (store: string): string[] =>
  readdirSync(store, { recursive: true })
    .map(String)
    .filter((name) => statSync(join(store, name)).isFile())
    .toSorted();

function fingerprint(store: string): string {
  const hash = createHash("sha256");
  for (const name of filesOf(store)) hash.update(name).update(readFileSync(join(store, name)));
  return hash.digest("hex");
}

describe("the builder of synthetic stores", () => {
  test("the same seed gives equal bytes, another seed or another day does not", () => {
    const first = fingerprint(built("one"));
    expect(fingerprint(built("two"))).toBe(first);
    expect(fingerprint(built("other-seed", { seed: 8 }))).not.toBe(first);
    expect(fingerprint(built("other-day", { now: NOW + 86_400_000 }))).not.toBe(first);
  });

  test("the asked size is met, and the largest size is over 100 MB", () => {
    const store = built("sized", { bytes: 2_000_000 });
    const bytes = filesOf(store).reduce((sum, name) => sum + statSync(join(store, name)).size, 0);
    expect(Math.abs(bytes - 2_000_000)).toBeLessThan(100_000);
    expect(STORE_BYTES.large).toBeGreaterThan(100_000_000);
    expect(Object.keys(STORE_BYTES)).toEqual(["small", "medium", "large"]);
  });

  // A place holds the programs and the shell entries of a POSIX system.
  test.skipIf(process.platform === "win32")(
    "the product opens it and finds rules, cards, topics, spend and pulse items",
    async () => {
      const place = await synthesiseBrain(join(work, "opened"), REPO_ROOT, 200_000);
      const project = projectFolder(place);
      const commands = [
        ["brain", "doctor"],
        ["tool-call", "brain_context"],
        [
          "tool-call",
          "brain_board",
          "--tool-arg",
          "action=show",
          "--tool-arg",
          `workspace=${project}`,
        ],
        ["tool-call", "brain_topic", "--tool-arg", "action=list"],
        ["brain", "pulse"],
        ["decision-model", "report", "--json"],
      ];
      const results = await Promise.all(commands.map((command) => o2b(place, command)));
      const [doctor, rules, cards, topics, pulse, spend] = results.map(
        ({ stdout, stderr }) => stdout + stderr,
      );
      expect(results.map(({ code }) => code)).toEqual(commands.map(() => 0));
      expect(doctor).not.toContain("[ERROR]");
      expect(rules).toContain("subject-area-tag");
      expect(cards).toContain("Check the control totals");
      expect(topics).toContain("Rounding of amounts");
      expect(pulse).toContain("=hr1 question open");
      expect(spend).toContain('"total": 60');
    },
  );
});
