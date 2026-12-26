/**
 * The doctor names an entry of the owner's list of words to hide that cannot
 * be used, by its number, and never prints what the list holds.
 */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  DECLARED_PATTERNS_SETTING,
  TRANSPORT_REACH,
  type TransportReach,
} from "../../../src/core/paths/index.ts";
import { doctor, pass, runOptions } from "../../helpers/doctor-runs.ts";
import { bindVaultToStore } from "../../../src/core/vault-adapter/vault-binding.ts";
import { makeStoreEnv } from "../store/fixtures/store-env.ts";
import { makeTestVault, type TestVault } from "../../helpers/test-vault.ts";

const CODE = "redaction-pattern-unusable";

let brain: TestVault;
beforeEach(() => {
  brain = makeTestVault("o2b-doctor-redaction-");
  writeFileSync(join(brain.vault, "Brain", "_brain.yaml"), "schema_version: 1\n");
});
afterEach(() => brain.cleanup());

function findings(value: string | null, reach: TransportReach = TRANSPORT_REACH.local) {
  const line = value === null ? "" : `${DECLARED_PATTERNS_SETTING}: "${value}"\n`;
  writeFileSync(brain.configPath, `vault: "${brain.vault}"\n${line}`);
  const { warnings, errors } = pass(brain, { reach });
  return [...warnings, ...errors].filter(({ code }) => code === CODE);
}

const DAMAGED =
  '[{"pattern":"zorblax*"},{"pattern":"quuxly/a"},{"pattern":"frobnic","except":[3]},7]';

test("no list and a list in order are no finding", () => {
  expect(findings(null)).toEqual([]);
  expect(findings("")).toEqual([]);
  expect(findings("[]")).toEqual([]);
  expect(findings('[{"pattern":"zorblax*","except":["zorblax-docs"]}]')).toEqual([]);
});

test("damaged entries are one warning with their numbers and none of their words", () => {
  const [finding, ...more] = findings(DAMAGED);
  expect(more).toEqual([]);
  expect(finding).toMatchObject({ severity: "warning" });
  expect(finding!.message).toContain("entry 2-4");
  expect(JSON.stringify(finding)).not.toMatch(/zorblax|quuxly|frobnic/);
});

test("entries behind a limit are named in one range", () => {
  const long = Array.from({ length: 60 }, (_, at) => ({ pattern: `name${at}` }));
  expect(findings(JSON.stringify(long))[0]!.message).toContain("entry 51-60.");
});

test("a value that is no list says that nothing is hidden, and of no other entry", () => {
  const { message } = findings("zorblax, quuxly")[0]!;
  expect(message).toContain("no declared word is hidden");
  expect(message).not.toMatch(/every other|zorblax/i);
});

test("a list of which no entry is in use does not say that the others are", () => {
  const { message } = findings('[{"pattern":"quuxly/a"},7]')[0]!;
  expect(message).toContain("entry 1-2");
  expect(message).toContain("No declared word is hidden");
  expect(message).not.toMatch(/every other/i);
  // One entry, in use but for its exception: there is no other to speak of.
  const partly = findings('[{"pattern":"zorblax*","except":["/"]}]')[0]!.message;
  expect(partly).toContain("entry 1.");
  expect(partly).not.toMatch(/every other|no declared word/i);
});

test("a brain that lives in the store alone is told the same, with a vault and without one", () => {
  const store = makeStoreEnv("o2b-doctor-redaction-store-", { legacyTree: false });
  try {
    bindVaultToStore(store.vault, { configPath: store.configPath });
    appendFileSync(store.configPath, `${DECLARED_PATTERNS_SETTING}: "${DAMAGED}"\n`);
    for (const vault of [store.vault, null]) {
      const { warnings } = doctor.runDoctor(vault, runOptions(store), store.configPath);
      const found = warnings.filter(({ code }) => code === CODE);
      expect(found).toHaveLength(1);
      expect(found[0]!.message).toContain("entry 2-4");
    }
  } finally {
    store.cleanup();
  }
});

test("a remote reader learns that a pattern is damaged, and neither which nor how many", () => {
  const [finding] = findings(DAMAGED, TRANSPORT_REACH.remote);
  expect(finding!.message).not.toMatch(/\b\d/);
  for (const other of ['[{"pattern":"a"}]', "zorblax, quuxly"]) {
    expect(findings(other, TRANSPORT_REACH.remote)[0]!.message).toBe(finding!.message);
  }
});
