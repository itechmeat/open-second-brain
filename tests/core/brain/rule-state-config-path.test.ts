/**
 * The store a write names decides whether its rule's state reaches
 * `shared` (`brain/rule-state-place.ts`): a write to the store of an
 * explicit configuration reads that store, never the default one. A rule
 * only `private` holds in the named store adds nothing to its `shared`,
 * also when the default store shows a rule of the same id.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { memoryPatchRecords } from "../../../src/core/rules/lifecycle/memory-target.ts";
import type { MemoryTarget } from "../../../src/core/rules/lifecycle/memory-target.ts";
import {
  rewriteStorePreference,
  routePreferencePage,
  storePreferencePages,
} from "../../../src/core/rules/preference-page-write.ts";
import { appendRecords, type AppendInput } from "../../../src/core/store/appender.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { initStore } from "../../../src/core/store/store-init.ts";
import { openStore } from "../../../src/core/store/store-open.ts";
import type { StoreHandle } from "../../../src/core/store/store-handle.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";
import { records } from "../repairs/helpers.ts";

let env: StoreEnv;
/** The default store: the one the environment's configuration names. */
let defaultStore: StoreHandle;
/** The store of an explicit configuration. */
let named: { readonly vault: string; readonly configPath: string; readonly store: StoreHandle };
let savedRoot: string | undefined;

beforeEach(() => {
  env = makeStoreEnv("o2b-rule-state-config-", { legacyTree: false, dualWrite: false });
  // Each store is found through its configuration, not the environment.
  savedRoot = process.env[STORE_ROOT_ENV];
  delete process.env[STORE_ROOT_ENV];
  writeFileSync(env.configPath, `vault: ${env.vault}\nstore_root: ${env.storeRoot}\n`);
  defaultStore = openStore({ root: env.storeRoot, device: "dev-a" });
  const base = join(env.parent, "named");
  const vault = join(base, "vault");
  const root = join(base, "store");
  const configPath = join(base, "config.yaml");
  mkdirSync(vault, { recursive: true });
  writeFileSync(configPath, `vault: ${vault}\nstore_root: ${root}\n`);
  initStore({ root, partitions: ["shared", "private"] });
  named = { vault, configPath, store: openStore({ root, device: "dev-a" }) };
});

afterEach(() => {
  if (savedRoot === undefined) delete process.env[STORE_ROOT_ENV];
  else process.env[STORE_ROOT_ENV] = savedRoot;
  env.cleanup();
});

const RULE = "pref-plan";

function fields(principle: string): Record<string, unknown> {
  return {
    topic: "working-style",
    principle,
    created_at: "2026-11-01T09:00:00.000Z",
    unconfirmed_until: "2026-11-08T09:00:00.000Z",
    status: "confirmed",
    confirmed_at: "2026-11-02T09:00:00.000Z",
    evidenced_by: [],
  };
}

function set(partition: "shared" | "private", principle: string): AppendInput {
  return {
    partition,
    stream: "events",
    kind: "preference-set",
    agent: "dream",
    body: { authority: "agent", preference: RULE, fields: fields(principle) },
  };
}

/** The default store shows the rule; the named store holds a rule of the same id in `private` only. */
function seed(): void {
  appendRecords(defaultStore, [
    set("shared", "Plan the week on Monday."),
    set("private", "Plan the week on Monday."),
  ]);
  appendRecords(named.store, [set("private", "Keep the launch plan to yourself.")]);
}

const namedShared = () =>
  records(named.store, "shared").filter((r) => r.body["preference"] === RULE);

test("a page rewrite in the named store adds nothing to its shared for a rule only its private holds", () => {
  seed();
  const page = storePreferencePages(named.vault, named.configPath).find((p) => p.slug === "plan")!;
  expect(page).toBeDefined();
  const wrote = rewriteStorePreference(
    named.vault,
    page,
    { ...page.meta, _status: "retired", retired_at: "2026-12-10T09:00:00.000Z" },
    named.configPath,
  );
  expect(wrote).toBe(true);
  expect(namedShared()).toEqual([]);
});

test("a routed page write in the named store adds nothing to its shared for a rule only its private holds", () => {
  seed();
  const page = storePreferencePages(named.vault, named.configPath).find((p) => p.slug === "plan")!;
  routePreferencePage({
    vault: named.vault,
    slug: "plan",
    frontmatter: { ...page.meta, _status: "retired", retired_at: "2026-12-10T09:00:00.000Z" },
    legacy: () => undefined,
    configPath: named.configPath,
  });
  expect(namedShared()).toEqual([]);
});

test("a lifecycle patch of the named store adds nothing to its shared for a rule only its private holds", () => {
  seed();
  const target: MemoryTarget = {
    kind: "preference",
    rel: "Brain/preferences/pref-plan.md",
    abs: join(named.vault, "Brain/preferences/pref-plan.md"),
    id: RULE,
    inStore: true,
    meta: {},
    body: "",
    storeId: RULE,
  };
  const out = memoryPatchRecords(
    named.vault,
    target,
    { _status: "retired", retired_at: "2026-12-10T09:00:00.000Z" },
    "agent",
    named.configPath,
  );
  expect(out.length).toBeGreaterThan(0);
  expect(out.filter((r) => r.located !== undefined)).toEqual([]);
});
