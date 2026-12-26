/**
 * The host members of a doctor pass and a repair: the record the entries pass
 * repeats the exports of their owners, and a record that lacks one is refused
 * by name before the first read or write.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DoctorHost } from "../../../../src/core/brain/doctor/host.ts";
import { applyRepair } from "../../../../src/core/brain/doctor/repair.ts";
import { requireDoctorHost, runDoctor } from "../../../../src/core/brain/doctor/run.ts";
import * as config from "../../../../src/core/config.ts";
import { findLegacyDisciplineJobs } from "../../../../src/core/discipline/legacy-jobs.ts";
import { runDisciplineReport } from "../../../../src/core/discipline/report.ts";
import { yesterdayWindow } from "../../../../src/core/discipline/window.ts";
import { openInstall } from "../../../../src/core/install/index.ts";
import { selfHealUpgradeLockAdvice } from "../../../../src/core/maintenance/self-heal-upgrade-state.ts";
import { MissingOperationError } from "../../../../src/core/paths/index.ts";
import { derivedStoreGitState } from "../../../../src/core/project-history/git/reader.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../../../src/core/runtime/owner-acl.ts";
import { permissionWarningSinkFor } from "../../../../src/core/runtime/permission-warnings.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { machineStateRoot } from "../../../../src/core/state/machine-state.ts";
import { diagnosticHost } from "../../../helpers/diagnostic-host.ts";
import { attestationIndexStamp } from "../../../helpers/host-inputs.ts";
import { doctorRulePolicy as testRulePolicy } from "../../../helpers/doctor-policy.ts";
import { searchOperations } from "../../../helpers/search-ports.ts";

const { readRulesBlock, RulesBlockError } = await openInstall().rulesBlock();

/** The members one owner exports as they are; the two left out are composed. */
const OWNED: Omit<DoctorHost, "migrationSite" | "captureOutbox"> = {
  discoverConfig: config.discoverConfig,
  readDeviceId: config.readDeviceId,
  resolveAgentName: config.resolveAgentName,
  resolveAutoLegacyRemoval: config.resolveAutoLegacyRemoval,
  machinePlace: config.machinePlace,
  resolveRecallInjectEnabled: config.resolveRecallInjectEnabled,
  resolveViewTarget: config.resolveViewTarget,
  permissionWarningSinkFor,
  derivedStoreGitState,
  findLegacyDisciplineJobs,
  runDisciplineReport,
  yesterdayWindow,
  readRulesBlock,
  RulesBlockError,
  selfHealUpgradeLockAdvice,
};

const EXPORTED = Object.keys(OWNED) as ReadonlyArray<keyof typeof OWNED>;
const MEMBERS: ReadonlyArray<keyof DoctorHost> = [...EXPORTED, "migrationSite", "captureOutbox"];

let vault: string;

beforeEach(() => {
  vault = mkdtempSync(join(tmpdir(), "o2b-doctor-host-"));
});

afterEach(() => {
  rmSync(vault, { recursive: true, force: true });
});

test("the record of the entries holds each member as its owner exports it", () => {
  expect(Object.keys(diagnosticHost).toSorted()).toEqual([...MEMBERS].toSorted());
  const record: DoctorHost = diagnosticHost;
  for (const member of EXPORTED) expect(record[member]).toBe(OWNED[member]);
});

test("the migration's place is this process and the machine of the given configuration", () => {
  const given = join(vault, "given.yaml");
  writeFileSync(given, `vault: ${vault}\n`);
  const site = diagnosticHost.migrationSite(given);
  expect(site.configPath).toBe(given);
  expect(site.vault()).toBe(vault);
  expect(site.pid).toBe(process.pid);
  expect(site.stateRoot).toBe(machineStateRoot);
});

test("the file of the record imports no entry unit", () => {
  const source = readFileSync("src/core/serving/diagnostic-host.ts", "utf8");
  const targets = [...source.matchAll(/from "([^"]+)"/gu)].map((match) => match[1]!);
  expect(targets.length).toBeGreaterThan(0);
  expect(targets.filter((target) => !/^(?:node:|\.\.\/(?!\.))/u.test(target))).toEqual([]);
});

test("a pass and a repair refuse a record that lacks a member, and touch nothing", () => {
  const options = {
    policy: testRulePolicy,
    env: process.env,
    configPath: config.defaultConfigPath(),
    readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
    protectToOwner: restrictToOwner,
    platformDirsEnv: processDirsEnv(),
    readIndexStamp: attestationIndexStamp,
    searchOperations,
  };
  for (const member of MEMBERS) {
    const { [member]: _left, ...rest } = diagnosticHost;
    const host = rest as unknown as DoctorHost;
    const calls: ReadonlyArray<readonly [string, () => unknown]> = [
      ["a test", () => requireDoctorHost(host, "a test")],
      ["runDoctor", () => runDoctor(vault, { ...options, host }, options.configPath)],
      ["runDoctor", () => runDoctor(null, { ...options, host }, options.configPath)],
      ["applyRepair", () => applyRepair(vault, { ...options, host, dryRun: false })],
    ];
    for (const [consumer, call] of calls) {
      expect(call).toThrow(MissingOperationError);
      expect(call).toThrow(member);
      // Named by the entry itself, so a repair refuses before the pass inside it.
      expect(call).toThrow(consumer);
    }
  }
  expect(readdirSync(vault)).toEqual([]);
});
