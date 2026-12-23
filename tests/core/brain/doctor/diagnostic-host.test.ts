/**
 * The host members of a doctor pass and a repair: the record the entries pass
 * repeats the exports of their owners, and a record that lacks one is refused
 * by name before the first read or write.
 */

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DoctorHost } from "../../../../src/core/brain/doctor/host.ts";
import { applyRepair } from "../../../../src/core/brain/doctor/repair.ts";
import { requireDoctorHost, runDoctor } from "../../../../src/core/brain/doctor/run.ts";
import * as config from "../../../../src/core/config.ts";
import { findLegacyDisciplineJobs } from "../../../../src/core/discipline/legacy-jobs.ts";
import { runDisciplineReport } from "../../../../src/core/discipline/report.ts";
import { yesterdayWindow } from "../../../../src/core/discipline/window.ts";
import { readRulesBlock, RulesBlockError } from "../../../../src/core/install/rules-block.ts";
import { selfHealUpgradeLockAdvice } from "../../../../src/core/maintenance/self-heal-upgrade-state.ts";
import { MissingOperationError } from "../../../../src/core/paths/index.ts";
import { derivedStoreGitState } from "../../../../src/core/project-history/git/reader.ts";
import { resolveMarkdownNeutralizeModeForProcess } from "../../../../src/core/runtime/markdown-neutralize-mode.ts";
import { restrictToOwner } from "../../../../src/core/runtime/owner-acl.ts";
import { permissionWarningSinkFor } from "../../../../src/core/runtime/permission-warnings.ts";
import { processDirsEnv } from "../../../../src/core/runtime/platform-dirs.ts";
import { diagnosticHost } from "../../../../src/core/serving/diagnostic-host.ts";
import { attestationIndexStamp } from "../../../helpers/host-inputs.ts";
import { doctorRulePolicy as testRulePolicy } from "../../../helpers/doctor-policy.ts";
import { searchOperations } from "../../../helpers/search-ports.ts";

const OWNED: DoctorHost = {
  discoverConfig: config.discoverConfig,
  readDeviceId: config.readDeviceId,
  resolveAgentName: config.resolveAgentName,
  resolveAutoLegacyRemoval: config.resolveAutoLegacyRemoval,
  resolveRecallInjectEnabled: config.resolveRecallInjectEnabled,
  permissionWarningSinkFor,
  derivedStoreGitState,
  findLegacyDisciplineJobs,
  runDisciplineReport,
  yesterdayWindow,
  readRulesBlock,
  RulesBlockError,
  selfHealUpgradeLockAdvice,
};

const MEMBERS = Object.keys(OWNED) as ReadonlyArray<keyof DoctorHost>;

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
  for (const member of MEMBERS) expect(record[member]).toBe(OWNED[member]);
});

test("the file of the record imports no entry unit", () => {
  const source = readFileSync("src/core/serving/diagnostic-host.ts", "utf8");
  const targets = [...source.matchAll(/from "([^"]+)"/gu)].map((match) => match[1]!);
  expect(targets.length).toBeGreaterThan(0);
  expect(targets.filter((target) => !/^\.\.\/(?!\.)/u.test(target))).toEqual([]);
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
