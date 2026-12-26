/**
 * What the doctor and a session start say of captured session events that are
 * not in the brain (change capture-own-words, design 2.6): how many wait or
 * were set aside and how old the oldest is, nothing of what they hold, and
 * nothing at all on a machine where the capture works.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import {
  collectRuntimeNotices,
  renderRuntimeNotices,
} from "../../../src/core/brain/runtime-notices.ts";
import { openDoctor } from "../../../src/core/brain/doctor/index.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
import { captureOutboxDir } from "../../../src/core/delivery/anticipatory-queue.ts";
import { TRANSPORT_REACH } from "../../../src/core/paths/index.ts";
import {
  loadMarkdownNeutralizeMode,
  processDirsEnv,
  restrictToOwner,
} from "../../../src/core/runtime/index.ts";
import { loadDiagnosticHost } from "../../../src/core/serving/index.ts";
import { doctorRulePolicy } from "../../helpers/doctor-policy.ts";
import { attestationIndexStamp } from "../../helpers/host-inputs.ts";
import { searchMembers } from "../../helpers/search-members.ts";
import { searchOperations } from "../../helpers/search-ports.ts";
import { DAY, MINUTE, put, T0 } from "../delivery/fixtures/outbox.ts";
import { makeStoreEnv, type StoreEnv } from "../store/fixtures/store-env.ts";

const { runDoctor } = await openDoctor().pass();
const { resolveMarkdownNeutralizeModeForProcess } = await loadMarkdownNeutralizeMode();

const SAID = "the words of the person";

let env: StoreEnv;
let outbox: string;
beforeEach(() => {
  env = makeStoreEnv("o2b-doctor-outbox-", { dualWrite: false });
  outbox = captureOutboxDir();
});
afterEach(() => env.cleanup());

/** An event that was set aside, with the note a worker leaves beside it. */
async function parked(at: number): Promise<void> {
  const { name } = await put(outbox, { at, prompt: SAID });
  mkdirSync(join(outbox, "parked"), { recursive: true });
  renameSync(join(outbox, name), join(outbox, "parked", name));
  writeFileSync(join(outbox, "parked", name.replace(".json", ".note")), '{"error":"TypeError"}');
}

/** The whole report of a doctor pass at `now`, over the vault or with none. */
async function report(
  now: number,
  over: { readonly vault?: string | null; readonly reach?: "remote" } = {},
) {
  return runDoctor(
    over.vault === undefined ? env.vault : over.vault,
    {
      policy: doctorRulePolicy,
      readIndexStamp: attestationIndexStamp,
      host: await loadDiagnosticHost(),
      platformDirsEnv: processDirsEnv(),
      protectToOwner: restrictToOwner,
      readMarkdownNeutralizeMode: resolveMarkdownNeutralizeModeForProcess,
      searchOperations,
      configPath: defaultConfigPath(),
      now: new Date(now),
      env: process.env,
      ...(over.reach === undefined ? {} : { reach: TRANSPORT_REACH.remote }),
    },
    defaultConfigPath(),
  );
}

async function found(now: number, over: Parameters<typeof report>[1] = {}) {
  const { warnings, errors } = await report(now, over);
  return [...warnings, ...errors].filter((issue) => issue.code.startsWith("capture-events-"));
}

/** What a session start is told of the machine. */
function notices(withholdsPrivate = false): string {
  return renderRuntimeNotices(
    collectRuntimeNotices(
      env.vault,
      {
        searchOperations,
        platformDirsEnv: processDirsEnv(),
        protectToOwner: restrictToOwner,
        env: {},
        withholdsPrivate,
      },
      defaultConfigPath(),
      searchMembers,
    ),
  );
}

describe("a machine where the capture works", () => {
  test("says nothing, byte for byte, with no outbox, an empty one and events a worker is at", async () => {
    const [clean, told] = [JSON.stringify(await report(T0 + MINUTE)), notices()];
    expect(clean).not.toContain("capture-events");
    mkdirSync(join(outbox, "parked"), { recursive: true });
    expect([JSON.stringify(await report(T0 + MINUTE)), notices()]).toEqual([clean, told]);
    await put(outbox, { at: T0, prompt: SAID });
    await put(outbox, { at: T0 + 1, event: "SessionEnd" });
    expect([JSON.stringify(await report(T0 + MINUTE)), notices()]).toEqual([clean, told]);
  });
});

describe("events that were set aside", () => {
  test("are named by the doctor with their number and age, and not with what they hold", async () => {
    await parked(T0);
    await parked(T0 + DAY);
    const issues = await found(T0 + 3 * DAY);
    expect(issues).toMatchObject([
      { code: "capture-events-parked", severity: "warning", path: join(outbox, "parked") },
    ]);
    expect(issues[0]!.message).toStartWith("2 session event(s) could not be captured");
    expect(issues[0]!.message).toContain("the oldest 3 day(s) ago");
    expect(issues[0]!.message).toContain("deleted 14 days after");
    expect(JSON.stringify(issues)).not.toContain(SAID);
    // A machine with no vault has the same outbox.
    expect(await found(T0 + 3 * DAY, { vault: null })).toEqual(issues);
  });

  test("give a session start one notice, which names the doctor and no text", async () => {
    const clean = notices();
    await parked(T0);
    await parked(T0 + 1);
    const lines = notices()
      .split("\n")
      .filter((line) => !clean.split("\n").includes(line));
    expect(lines.filter((line) => line.includes("set aside"))).toHaveLength(1);
    expect(lines.join("\n")).toContain("2 session event(s) could not be captured");
    expect(lines.join("\n")).toContain("o2b brain doctor");
    expect(notices()).not.toContain(SAID);
  });

  test("are not told of below local reach", async () => {
    const clean = notices(true);
    await parked(T0);
    expect(await found(T0 + DAY, { reach: "remote" })).toEqual([]);
    expect(notices(true)).toBe(clean);
  });
});

describe("a folder of events that cannot be listed", () => {
  const unlisted = async (over: Parameters<typeof report>[1] = {}) =>
    ((await report(T0 + MINUTE, over)).uncertain ?? []).filter(
      ({ code }) => code === "capture-events-unreadable",
    );

  test("is told as not known, with the cause, and only at local reach", async () => {
    expect(await unlisted()).toEqual([]);
    mkdirSync(outbox, { recursive: true });
    writeFileSync(join(outbox, "parked"), "a file in the folder's place");
    const [finding, ...more] = await unlisted();
    expect(more).toEqual([]);
    expect(finding!.message).toContain("cannot be listed");
    expect(finding!.message).toContain("is not known");
    expect(await unlisted({ reach: "remote" })).toEqual([]);
  });
});

test("events that wait longer than a worker takes are named, with their number and age", async () => {
  await put(outbox, { at: T0, prompt: SAID });
  await put(outbox, { at: T0 + 30 * MINUTE });
  expect(await found(T0 + 10 * MINUTE)).toEqual([]);
  const issues = await found(T0 + 125 * MINUTE);
  expect(issues).toMatchObject([
    { code: "capture-events-waiting", severity: "warning", path: outbox },
  ]);
  expect(issues[0]!.message).toStartWith(
    "2 session event(s) wait to be captured, the oldest for 2 hour(s).",
  );
  expect(JSON.stringify(issues)).not.toContain(SAID);
});
