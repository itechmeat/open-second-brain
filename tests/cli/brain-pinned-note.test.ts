/**
 * `o2b brain pinned-note show` (change lighter-faster-context, design D14):
 * the note of the project the command runs in, and with `--shared` the note
 * of an earlier version, which no session gets and nothing here moves or
 * clears.
 */
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { brainPinnedPath } from "../../src/core/brain/paths.ts";
import { clearPinnedContext, writePinnedContext } from "../../src/core/delivery/pinned-project.ts";
import { clearOriginChannel } from "../../src/core/origin-channel.ts";
import { STORE_IDENTITY_FILE } from "../../src/core/store-engine/index.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import { withPrivateWithheld } from "../../src/core/store/caller-reach.ts";
import { openStore } from "../../src/core/store/store-open.ts";
import { makeLaneEnv, type LaneEnv, type LaneMode } from "../core/lanes/fixtures/lane-env.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { linkProject } from "../helpers/link-project.ts";
import { asOwner, repository, writeSharedNote } from "../helpers/pinned-note.ts";
import { CHMOD_CANNOT_DENY } from "../helpers/platform.ts";
import { runCli } from "../helpers/run-cli.ts";
import { digestVaultTree } from "../helpers/vault-digest.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const DAY = 24 * 60 * 60 * 1000;
let lane: LaneEnv;
let alpha: string;
const realNow = Date.now;
const start = (mode: LaneMode): void => {
  lane?.cleanup();
  lane = makeLaneEnv(mode, "o2b-cli-note-");
  alpha = repository(join(lane.env.parent, "work", "alpha"));
};
beforeEach(() => start("store"));
afterEach(() => {
  Date.now = realNow;
  lane.cleanup();
});

const show = async (cwd: string, ...argv: string[]) => {
  const run = await runCli(["brain", "pinned-note", "show", ...argv], {
    cwd,
    env: { OPEN_SECOND_BRAIN_CONFIG: lane.env.configPath },
  });
  expect(run.stderr).toBe("");
  expect(run.returncode).toBe(0);
  return run.stdout;
};
const pin = (content: string, expiresInDays = 14) =>
  writePinnedContext({ vault: lane.vault, workspaceDir: alpha }, content, { expiresInDays });
/** Append the note of a linked project, as another machine wrote it; the path of its file. */
const record = (note: { readonly project: string; readonly content: string }): string =>
  appendRecord(openStore({ root: lane.env.storeRoot, device: "dev-b" }), {
    partition: "shared",
    stream: "events",
    kind: "pinned-project-set",
    agent: "agent-1",
    body: { authority: "agent", origin: null, expires_at: "2999-01-01T00:00:00.000Z", ...note },
  }).path;
/** Every byte of the store and of the vault. */
const state = (): string =>
  `${digestVaultTree(lane.env.storeRoot)} ${digestVaultTree(lane.env.vault)}`;

describe("the note of the project", () => {
  test("is printed with its project and its end, in its own project alone", async () => {
    const { expiresAt } = pin("The gauge listens on 40112.");
    const beta = repository(join(lane.env.parent, "work", "beta"));
    expect(await show(alpha)).toBe(
      `Pinned note of alpha, ends on ${expiresAt!.slice(0, 10)}:\n\nThe gauge listens on 40112.\n`,
    );
    expect(await show(beta)).toBe("The project beta has no pinned note.\n");
    expect(await show(lane.env.parent)).toBe(
      "This folder belongs to no project, so it has no pinned note.\n",
    );
    expect(JSON.parse(await show(alpha, "--json"))).toEqual({
      ok: true,
      project: "alpha",
      partition: "private",
      content: "The gauge listens on 40112.",
      expires_at: expiresAt,
      ended: false,
    });
  });

  describe.each([
    [
      "the store",
      false,
      () => {
        const path = join(lane.env.storeRoot, "shared", STORE_IDENTITY_FILE);
        const text = readFileSync(path, "utf8");
        writeFileSync(path, "{");
        return () => writeFileSync(path, text);
      },
    ],
    [
      "a file of the notes",
      CHMOD_CANNOT_DENY,
      () => {
        const path = record({ project: "beta", content: "Another gauge." });
        chmodSync(path, 0o000);
        return () => chmodSync(path, 0o600);
      },
    ],
  ])("while %s cannot be read", (_what, skipped, lose) => {
    test.skipIf(skipped)("no note is called missing", async () => {
      const bring = lose();
      for (const [form, reason] of [
        [[], { reason: "incomplete_read" }],
        [["--shared"], {}],
      ] as const) {
        const text = await show(alpha, ...form);
        expect(text).toStartWith("A part of the brain store cannot be read now");
        expect(text).toContain("`o2b brain doctor`");
        expect(text.trimEnd()).not.toContain("\n");
        expect(JSON.parse(await show(alpha, ...form, "--json"))).toMatchObject({
          incomplete: true,
          ...reason,
        });
      }
      bring();
    });
  });

  test.skipIf(CHMOD_CANNOT_DENY)("is printed with a word that a newer one may exist", async () => {
    pin("The gauge listens on 40112.");
    const path = record({ project: "beta", content: "Another gauge." });
    chmodSync(path, 0o000);
    const text = await show(alpha);
    chmodSync(path, 0o600);
    expect(text).toContain("The gauge listens on 40112.");
    expect(text).toContain("cannot be read now");
    expect(await show(alpha)).not.toContain("cannot be read now");
  });

  test("is none on a machine that keeps its brain in files, whatever a store there holds", async () => {
    start("legacy");
    linkProject(alpha, lane.vault);
    record({ project: "alpha", content: "The gauge listens on 40112." });
    expect(await show(alpha)).not.toContain("40112");
    expect(JSON.parse(await show(alpha, "--json"))).toMatchObject({
      content: "",
      reason: "not_on_store",
    });
  });

  test("says that it ended, and a cleared one is none", async () => {
    Date.now = () => realNow() - 20 * DAY;
    const { expiresAt } = pin("The gauge listens on 40112.", 1);
    Date.now = realNow;
    expect(await show(alpha)).toBe(
      `Pinned note of alpha, ended on ${expiresAt!.slice(0, 10)}:\n\nThe gauge listens on 40112.\n`,
    );
    clearPinnedContext({ vault: lane.vault, workspaceDir: alpha });
    expect(await show(alpha)).toBe("The project alpha has no pinned note.\n");
  });

  test("prints a later note of an agent once the owner's has ended", async () => {
    Date.now = () => realNow() - 3 * DAY;
    asOwner(() => pin("The gauge listens on 40112.", 1));
    pin("The gauge listens on 40113.");
    Date.now = realNow;
    const text = await show(alpha);
    expect(text).toContain("Pinned note of alpha, ends on ");
    expect(text).toContain("40113");
    expect(text).not.toContain("40112");
  });

  test("prints the note written after a clear of the owner", async () => {
    pin("The gauge listens on 40112.");
    asOwner(() => clearPinnedContext({ vault: lane.vault, workspaceDir: alpha }));
    expect(await show(alpha)).toBe("The project alpha has no pinned note.\n");
    // The command ran in this process, so its authority would be the one of the next write.
    clearOriginChannel();
    pin("The gauge listens on 40113.");
    expect(await show(alpha)).toContain("40113");
  });

  test("prints the owner's note of the shared partition, whatever an agent keeps in private", async () => {
    withPrivateWithheld(true, () => asOwner(() => pin("The gauge listens on 40112.", 5)));
    // `show` leaves this process the authority of the owner.
    clearOriginChannel();
    const only = await show(alpha);
    expect(only).toContain("The gauge listens on 40112.\n");
    clearOriginChannel();
    pin("The gauge listens on 40113.");
    expect(await show(alpha)).toBe(only);
    expect(JSON.parse(await show(alpha, "--json"))).toMatchObject({
      partition: "shared",
      content: "The gauge listens on 40112.",
    });
  });

  test("names the shared note of an earlier version without its text", async () => {
    writeSharedNote(lane.env.storeRoot, "an old plan");
    const text = await show(alpha);
    expect(text).toContain("The project alpha has no pinned note.\n");
    expect(text).toContain("o2b brain pinned-note show --shared");
    expect(text).not.toContain("an old plan");
  });
});

describe("the shared note of an earlier version", () => {
  const at = Date.UTC(2026, 9, 5, 12);
  const shared = (content: string, partition: "shared" | "private", authority?: "human") =>
    writeSharedNote(lane.env.storeRoot, content, {
      partition,
      now: () => at,
      ...(authority === undefined ? {} : { authority }),
    });

  test("is printed from one partition, with who wrote it and when", async () => {
    shared("an old plan", "shared");
    const before = state();
    expect(await show(alpha, "--shared")).toBe(
      "Shared note of an earlier version, partition shared, written by agent on 2026-10-05:\n\n" +
        "an old plan\n",
    );
    expect(state()).toBe(before);
  });

  test("is printed from both partitions and the file, and nothing changes", async () => {
    shared("an old plan", "shared");
    shared("an old secret plan", "private", "human");
    const file = brainPinnedPath(lane.env.vault);
    writeFileSync(file, "an older plan\n");
    const before = state();
    const text = await show(alpha, "--shared");
    expect(text).toContain(
      "partition private, written by human on 2026-10-05:\n\nan old secret plan\n",
    );
    expect(text).toContain("partition shared, written by agent on 2026-10-05:\n\nan old plan\n");
    expect(text).toContain(`${file}:\n\nan older plan\n`);
    const { notes } = JSON.parse(await show(alpha, "--shared", "--json"));
    expect(notes.map((one: { content: string }) => one.content)).toEqual([
      "an old plan",
      "an old secret plan",
      "an older plan",
    ]);
    expect(notes[1]).toEqual({
      partition: "private",
      authority: "human",
      written_at: "2026-10-05T12:00:00.000Z",
      content: "an old secret plan",
    });
    expect(state()).toBe(before);
  });

  test("is the file on a machine that is not on the store", async () => {
    start("legacy");
    const file = brainPinnedPath(lane.env.vault);
    writeFileSync(file, "an older plan\n");
    const before = state();
    expect(await show(alpha, "--shared")).toContain("an older plan\n");
    expect(await show(alpha)).toContain("o2b brain migrate-store");
    expect(state()).toBe(before);
  });

  test("is not there: one line says so", async () => {
    pin("The gauge listens on 40112.");
    expect(await show(alpha, "--shared")).toBe("No shared note of an earlier version is kept.\n");
  });
});

test("any other word is a usage error that names the one form there is", async () => {
  for (const argv of [[], ["clear"], ["move", "--shared"]]) {
    // eslint-disable-next-line no-await-in-loop -- three short runs
    const run = await runCli(["brain", "pinned-note", ...argv], { cwd: alpha });
    expect(run.returncode).toBe(2);
    expect(run.stderr).toContain("show [--shared]");
  }
});
