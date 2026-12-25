import { PULSE_SETTINGS } from "../../helpers/pulse-settings.ts";
import { defaultConfigPath } from "../../../src/core/config.ts";
/**
 * `owner_command` on refusals and read-by-tokens (change pulse-notices,
 * design D10.2 points 2 and 3; test 5).
 */
import { afterEach, describe, expect, test } from "bun:test";
import * as nodeFs from "node:fs";
import * as nodeOs from "node:os";
import { join } from "node:path";

import {
  pulseRead,
  pulseWrite,
  type PulseCaller,
  type PulseWriteInput,
} from "../../../src/core/pulse/handler.ts";
import { STORE_ROOT_ENV } from "../../../src/core/store/constants.ts";
import { withDeviceId } from "../../helpers/device-id.ts";
import { runShellCase } from "../../helpers/shell-case.ts";
import type { TestStore } from "../../helpers/test-store.ts";
import { withChangeText } from "./fixtures/change-text.ts";
import { machines, putRecords, type Machine } from "./fixtures/machines.ts";
import { repoProject } from "./fixtures/project.ts";
import { closeRec, itemRec, ref, slotRec } from "./fixtures/records.ts";
import { PULSE_VIEW_OPERATIONS } from "../../helpers/pulse-operations.ts";

const DEVICE = "dev-a";
const HOUR = 3_600_000;
const stores: TestStore[] = [];

afterEach(() => {
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const agentIn = (name: string): PulseCaller => ({
  project: repoProject(name),
  agent: "agent-1",
  session: `${name}-s`,
  authority: "agent",
});

const outsideAgent = (folderKey?: string): PulseCaller => ({
  project: "outside",
  ...(folderKey !== undefined ? { folderKey } : {}),
  agent: "agent-1",
  session: "outside-s",
  authority: "agent",
});

const owner: PulseCaller = { project: null, session: null, authority: "human" };

function withMachine<T>(m: Machine, fn: () => T): T {
  const prevRoot = process.env[STORE_ROOT_ENV];
  process.env[STORE_ROOT_ENV] = m.root;
  try {
    return withDeviceId(m.device, fn);
  } finally {
    if (prevRoot === undefined) delete process.env[STORE_ROOT_ENV];
    else process.env[STORE_ROOT_ENV] = prevRoot;
  }
}

function write(m: Machine, caller: PulseCaller, input: PulseWriteInput) {
  return withMachine(m, () =>
    pulseWrite(
      {
        view: PULSE_VIEW_OPERATIONS,
        settings: PULSE_SETTINGS,
        caller,
        configPath: defaultConfigPath(),
      },
      withChangeText(input),
    ),
  );
}

function raise(
  m: Machine,
  caller: PulseCaller,
  kind: "question" | "approval" | "notice",
  summary: string,
  extra: Record<string, unknown> = {},
): string {
  const answer = write(m, caller, {
    changes: [
      {
        action: "raise",
        kind,
        summary,
        ...(kind === "notice" ? {} : { waiting: "blocked" }),
        ...extra,
      },
    ],
  });
  if (answer.status !== "ok") throw new Error(`raise refused: ${JSON.stringify(answer)}`);
  return answer.results[0]!.token!;
}

describe("owner_command on refusals (D10.2 point 2)", () => {
  test("owner-ends-notice carries o2b brain pulse done <token> and names the seen control", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const alpha = agentIn("alpha-app");
    const n1 = raise(m, alpha, "notice", "Released v2.4.0");
    const n2 = raise(m, alpha, "notice", "Old status notice");
    const inheritedAsk = raise(m, alpha, "approval", "Approve follow-up", { replaces: [n2] });

    for (const [action, token] of [
      ["close", n1],
      ["withdraw", n1],
      ["close", inheritedAsk],
      ["withdraw", inheritedAsk],
    ] as const) {
      const ans = write(m, alpha, { changes: [{ action, number: token }] });
      expect(ans.status).toBe("refused");
      if (ans.status !== "refused") continue;
      const expected = `o2b brain pulse done ${token} --as-owner`;
      expect(ans.reason).toBe("owner-ends-notice");
      expect(ans.owner_command).toBe(expected);
      expect(ans.refusals[0]?.owner_command).toBe(expected);
      expect(ans.message.endsWith(expected)).toBe(true);
      expect(ans.message).toContain("seen");
      expect(ans.message).toContain("pulse page");
    }
  });

  test("other-project carries o2b brain pulse move <token> <caller-letters> and keeps ! reply wording", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const alpha = agentIn("alpha-app");
    const beta = agentIn("beta-app");
    const a1 = raise(m, alpha, "notice", "Belongs in beta");
    const b1 = raise(m, beta, "question", "Beta seed");
    expect([a1, b1]).toEqual(["aa1", "ba1"]);

    const ans = write(m, beta, {
      changes: [{ action: "edit", number: a1, summary: "Try to edit" }],
    });
    expect(ans.status).toBe("refused");
    if (ans.status === "refused") {
      const expected = `o2b brain pulse move ${a1} ba --as-owner`;
      expect(ans.reason).toBe("other-project");
      expect(ans.owner_command).toBe(expected);
      expect(ans.refusals[0]?.owner_command).toBe(expected);
      expect(ans.message).toContain("!");
      expect(ans.message).toContain(
        `If the item belongs to this project, the owner moves it: ${expected}`,
      );
      expect(ans.message.endsWith(expected)).toBe(true);
    }

    // Outside projects caller gets `q`.
    const fromOutside = write(m, outsideAgent(), {
      changes: [{ action: "edit", number: a1, summary: "Try from outside" }],
    });
    expect(fromOutside.status).toBe("refused");
    if (fromOutside.status === "refused") {
      const expected = `o2b brain pulse move ${a1} q --as-owner`;
      expect(fromOutside.owner_command).toBe(expected);
      expect(fromOutside.message.endsWith(expected)).toBe(true);
    }

    // Predecessor from another project in `replaces` also carries the move command.
    const fromReplaces = write(m, beta, {
      changes: [{ action: "raise", kind: "notice", summary: "Replace foreign", replaces: [a1] }],
    });
    expect(fromReplaces.status).toBe("refused");
    if (fromReplaces.status === "refused") {
      const expected = `o2b brain pulse move ${a1} ba --as-owner`;
      expect(fromReplaces.reason).toBe("other-project");
      expect(fromReplaces.owner_command).toBe(expected);
      // The `!` reply unlocks nothing for `replaces`: no insistence
      // sentence, but the `move` command stays.
      expect(fromReplaces.message).not.toContain("may insist");
      expect(fromReplaces.message.endsWith(expected)).toBe(true);
    }
  });

  test("the adoption refusal keeps the placeholder line in the message and no owner_command field", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const at = Date.now() - HOUR;
    const claim = ref(at - 1000);
    putRecords(m, [
      slotRec({ ref: claim, at: at - 1000, device: "dev-old" }),
      itemRec({
        ref: ref(at),
        claim,
        n: 1,
        at,
        device: "dev-old",
        project: "zz",
        summary: "Legacy open item",
        kind: "notice",
      }),
    ]);

    const ans = write(m, outsideAgent("zz"), {
      changes: [{ action: "raise", kind: "notice", summary: "New from zz" }],
    });
    expect(ans.status).toBe("refused");
    if (ans.status === "refused") {
      const expected = "o2b brain pulse adopt zz <project> --as-owner";
      expect(ans.reason).toBe("invalid");
      expect(ans.refusals[0]?.field).toBe("adoption");
      // The handler cannot know the project the owner adopts into, so the
      // field that must be runnable as written stays unset.
      expect("owner_command" in ans).toBe(false);
      expect("owner_command" in ans.refusals[0]!).toBe(false);
      expect(ans.message.endsWith(expected)).toBe(true);
    }
  });

  test("project name and rename refusals carry the filled-in owner command", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const alpha = agentIn("alpha-app");
    raise(m, alpha, "notice", "Seed alpha");

    // Name refusal when transcript cannot be read.
    const nameNoLog = write(
      m,
      { ...alpha, transcript: null },
      {
        changes: [{ action: "name", name: "My App", quote: "call this My App" }],
      },
    );
    expect(nameNoLog.status).toBe("refused");
    if (nameNoLog.status === "refused") {
      const expected = "o2b brain pulse name aa --as-owner -- 'My App'";
      expect(nameNoLog.owner_command).toBe(expected);
      expect(nameNoLog.message).toContain("quoted for a POSIX shell");
      expect(nameNoLog.message.endsWith(expected)).toBe(true);
      // The one command it hands over is that one.
      expect(nameNoLog.message.split("o2b brain pulse ").length).toBe(2);
    }

    // Blank name (trying to clear display name): only owner clears a name.
    const nameClear = write(
      m,
      { ...alpha, transcript: null },
      {
        changes: [{ action: "name", name: "", quote: "clear the name" }],
      },
    );
    expect(nameClear.status).toBe("refused");
    if (nameClear.status === "refused") {
      const expected = "o2b brain pulse name aa --clear --as-owner";
      expect(nameClear.owner_command).toBe(expected);
      expect(nameClear.message.endsWith(expected)).toBe(true);
    }

    // Rename refusal when transcript cannot be read.
    const renameNoLog = write(
      m,
      { ...alpha, transcript: null },
      {
        changes: [{ action: "rename", letters: "fx", quote: "rename to fx" }],
      },
    );
    expect(renameNoLog.status).toBe("refused");
    if (renameNoLog.status === "refused") {
      const expected = "o2b brain pulse rename aa fx --as-owner";
      expect(renameNoLog.owner_command).toBe(expected);
      expect(renameNoLog.message.endsWith(expected)).toBe(true);
    }
  });

  test("refusals without an owner's way out have no owner_command field", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const alpha = agentIn("alpha-app");
    const q1 = raise(m, alpha, "question", "Open question");

    const cases: ReadonlyArray<PulseWriteInput> = [
      { changes: [{ action: "edit", number: "zz99", summary: "Unknown token" }] },
      { changes: [{ action: "raise", kind: "notice", summary: "   " }] },
      {
        changes: [
          { action: "raise", kind: "notice", summary: "Bad deadline", deadline: "2026-12-31" },
        ],
      },
      { changes: [{ action: "reopen", number: q1, reason: "Already open" }] },
    ];
    for (const input of cases) {
      const ans = write(m, alpha, input);
      expect(ans.status).toBe("refused");
      if (ans.status === "refused") {
        expect("owner_command" in ans).toBe(false);
        expect("owner_command" in ans.refusals[0]!).toBe(false);
      }
    }

    // The positive twin, so this guard is not vacuous: the same caller
    // refused where an owner's way out exists does carry the field.
    const n1 = raise(m, alpha, "notice", "Notice with an owner's way out");
    const withWayOut = write(m, alpha, { changes: [{ action: "close", number: n1 }] });
    expect(withWayOut.status).toBe("refused");
    if (withWayOut.status === "refused") {
      expect(withWayOut.owner_command).toBe(`o2b brain pulse done ${n1} --as-owner`);
      expect(withWayOut.refusals[0]?.owner_command).toBe(`o2b brain pulse done ${n1} --as-owner`);
    }
  });
});

/*
 * The exact `owner_command` a name change refusal carries (review of the
 * lane, finding 1 and 2): the name stands in single quotes a POSIX shell
 * reads (a single quote inside written as '\''), the command carries `--`
 * before the name, and no command at all is offered for a name that
 * breaks the rule of a display name (a control character or a line break
 * must never reach a command line). The exact strings are held on every
 * platform; the part that runs a real `sh -c` with a stub `o2b` first on
 * `PATH` (printing its arguments one per line, and the stub must be the
 * `o2b` found) is POSIX-only and skipped visibly on Windows, from a
 * scratch folder under the operating system's temporary directory.
 */
describe("owner_command quoting of a name (D10.2 point 2)", () => {
  const { mkdtempSync, rmSync, writeFileSync, chmodSync } = nodeFs;

  const withStub = async (fn: (stubDir: string) => Promise<void>): Promise<void> => {
    const dir = mkdtempSync(join(nodeOs.tmpdir(), "o2b-owner-command-"));
    try {
      const stub = join(dir, "o2b");
      writeFileSync(stub, '#!/bin/sh\nfor a in "$@"; do printf \'%s\\n\' "$a"; done\n');
      chmodSync(stub, 0o755);
      await fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  const shellEnv = (stubDir: string): Record<string, string> => ({
    PATH: `${stubDir}:${process.env["PATH"] ?? ""}`,
  });

  // Both run through `runShellCase` (tests/helpers/shell-case.ts): a
  // process group of its own, a hard deadline, nothing left behind.

  /** Run `sh -c 'command -v o2b'` and return the path it names. */
  const foundO2b = async (stubDir: string): Promise<string> =>
    (await runShellCase("command -v o2b", { env: shellEnv(stubDir) })).stdout.trim();

  /** Run `sh -c command` through the stub and return the arguments it printed. */
  const stubArgs = async (command: string, stubDir: string): Promise<string[]> =>
    (await runShellCase(command, { env: shellEnv(stubDir) })).stdout
      .split("\n")
      .filter((line) => line !== "");

  /** The name-change refusal for `name`, with the seed and the machine set up. */
  const nameRefusal = (name: string, quote?: string) => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const alpha = agentIn("alpha-app");
    raise(m, alpha, "notice", "Seed alpha");
    return write(
      m,
      { ...alpha, transcript: null },
      { changes: [{ action: "name", name, quote: quote ?? `call it ${name}` }] },
    );
  };

  test("a name the verb refuses carries no command, and a project with no letters on the board no command either", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const alpha = agentIn("alpha-app");
    raise(m, alpha, "notice", "Seed alpha");

    // A private region: the name verb refuses it, so the refusal names the
    // rule and carries no command. The tag is joined at run time: a quoted
    // literal that long after a key named like a secret trips secret
    // scanners, and this value is display text, not secret material.
    const privateRegion = ["<private>", "region", "</private>"].join("");
    const privateName = write(
      m,
      { ...alpha, transcript: null },
      { changes: [{ action: "name", name: privateRegion, quote: `call it ${privateRegion}` }] },
    );
    expect(privateName.status).toBe("refused");
    if (privateName.status !== "refused") return;
    expect(privateName.reason).toBe("invalid");
    expect(privateName.message).toContain("private region");
    expect("owner_command" in privateName).toBe(false);
    expect("owner_command" in privateName.refusals[0]!).toBe(false);

    // A project with no letters on the board yet: the verb names an
    // existing project only, so no command and the plain sentence.
    const delta = agentIn("delta-app");
    const fresh = write(
      m,
      { ...delta, transcript: null },
      { changes: [{ action: "name", name: "New name", quote: "New name" }] },
    );
    expect(fresh.status).toBe("refused");
    if (fresh.status !== "refused") return;
    expect("owner_command" in fresh).toBe(false);
    expect(fresh.message).toContain("The owner names the project after its first item exists.");
    expect(fresh.message).not.toContain("o2b brain pulse name");

    // The same for a clear of a project that has no letters yet.
    const clear = write(
      m,
      { ...delta, transcript: null },
      { changes: [{ action: "name", name: "", quote: "clear the name" }] },
    );
    expect(clear.status).toBe("refused");
    if (clear.status !== "refused") return;
    expect("owner_command" in clear).toBe(false);
    expect(clear.message).toContain("The owner names the project after its first item exists.");
  });

  test.each([
    ["=echo", "o2b brain pulse name aa --as-owner -- '=echo'"],
    ["~x", "o2b brain pulse name aa --as-owner -- '~x'"],
    ["plain", "o2b brain pulse name aa --as-owner -- 'plain'"],
  ])("always quotes the name, plain or not (%p)", (name, expected) => {
    const ans = nameRefusal(name as string);
    expect(ans.status).toBe("refused");
    if (ans.status !== "refused") return;
    expect(ans.owner_command).toBe(expected);
    expect(ans.message).toContain(
      "The name is quoted for a POSIX shell (sh, bash, zsh); " +
        "in PowerShell type the name in its own quoting.",
    );
    expect(ans.message.endsWith(expected)).toBe(true);
  });

  test
    .each([
      ["=echo", "o2b brain pulse name aa --as-owner -- '=echo'"],
      ["~x", "o2b brain pulse name aa --as-owner -- '~x'"],
      ["plain", "o2b brain pulse name aa --as-owner -- 'plain'"],
    ])
    .skipIf(process.platform === "win32")(
    "a POSIX shell reads the quoted name as one argument (%p)",
    async (name, expected) => {
      const ans = nameRefusal(name as string);
      expect(ans.status).toBe("refused");
      if (ans.status !== "refused") return;
      await withStub(async (stubDir) => {
        expect(await foundO2b(stubDir)).toBe(join(stubDir, "o2b"));
        expect(await stubArgs(expected, stubDir)).toEqual([
          "brain",
          "pulse",
          "name",
          "aa",
          "--as-owner",
          "--",
          name as string,
        ]);
      });
    },
  );

  test.each([
    // The six names of the review's finding 1.
    ["$(reboot)", "o2b brain pulse name aa --as-owner -- '$(reboot)'"],
    ["`reboot`", "o2b brain pulse name aa --as-owner -- '`reboot`'"],
    ["$HOME", "o2b brain pulse name aa --as-owner -- '$HOME'"],
    ["x; rm -rf ~", "o2b brain pulse name aa --as-owner -- 'x; rm -rf ~'"],
    ['it\'s "quoted"', "o2b brain pulse name aa --as-owner -- 'it'\\''s \"quoted\"'"],
    // A single quote, `!`, an emoji: quoted, nothing read by the shell.
    ["it's", "o2b brain pulse name aa --as-owner -- 'it'\\''s'"],
    ["a!b", "o2b brain pulse name aa --as-owner -- 'a!b'"],
    ["🚀", "o2b brain pulse name aa --as-owner -- '🚀'"],
  ])("quotes %p exactly", (name, expected) => {
    const ans = nameRefusal(name as string);
    expect(ans.status).toBe("refused");
    if (ans.status !== "refused") return;
    expect(ans.refusals[0]?.field).toBe("quote");
    expect(ans.owner_command).toBe(expected);
    expect(ans.message).toContain("quoted for a POSIX shell");
    expect(ans.message.endsWith(expected)).toBe(true);
  });

  // The real-shell half proves POSIX quoting; on Windows the stub script
  // cannot run this way and the shell names paths in another form, so the
  // skip is visible in the report instead of a silent early return.
  test
    .each([
      ["$(reboot)", "o2b brain pulse name aa --as-owner -- '$(reboot)'"],
      ["`reboot`", "o2b brain pulse name aa --as-owner -- '`reboot`'"],
      ["$HOME", "o2b brain pulse name aa --as-owner -- '$HOME'"],
      ["x; rm -rf ~", "o2b brain pulse name aa --as-owner -- 'x; rm -rf ~'"],
      ['it\'s "quoted"', "o2b brain pulse name aa --as-owner -- 'it'\\''s \"quoted\"'"],
      ["it's", "o2b brain pulse name aa --as-owner -- 'it'\\''s'"],
      ["a!b", "o2b brain pulse name aa --as-owner -- 'a!b'"],
      ["🚀", "o2b brain pulse name aa --as-owner -- '🚀'"],
    ])
    .skipIf(process.platform === "win32")(
    "a POSIX shell reads %p as one argument",
    async (name, expected) => {
      const ans = nameRefusal(name as string);
      expect(ans.status).toBe("refused");
      if (ans.status !== "refused") return;
      await withStub(async (stubDir) => {
        expect(await foundO2b(stubDir)).toBe(join(stubDir, "o2b"));
        expect(await stubArgs(expected, stubDir)).toEqual([
          "brain",
          "pulse",
          "name",
          "aa",
          "--as-owner",
          "--",
          name as string,
        ]);
      });
    },
  );

  test("a name of only spaces offers the clear command", () => {
    const ans = nameRefusal("   ", "clear the name");
    expect(ans.status).toBe("refused");
    if (ans.status !== "refused") return;
    const expected = "o2b brain pulse name aa --clear --as-owner";
    expect(ans.owner_command).toBe(expected);
  });

  test.skipIf(process.platform === "win32")(
    "a POSIX shell reads the clear command's arguments",
    async () => {
      const ans = nameRefusal("   ", "clear the name");
      expect(ans.status).toBe("refused");
      if (ans.status !== "refused") return;
      const expected = "o2b brain pulse name aa --clear --as-owner";
      await withStub(async (stubDir) => {
        expect(await foundO2b(stubDir)).toBe(join(stubDir, "o2b"));
        expect(await stubArgs(expected, stubDir)).toEqual([
          "brain",
          "pulse",
          "name",
          "aa",
          "--clear",
          "--as-owner",
        ]);
      });
    },
  );

  test.each([
    ["a\tb", "name must hold no control character"],
    ["x\ny", "name must be one line: it holds a line break"],
  ])("offers no command for a name with a control character or a line break (%p)", (name, why) => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const alpha = agentIn("alpha-app");
    const ans = write(
      m,
      { ...alpha, transcript: null },
      { changes: [{ action: "name", name, quote: "name it" }] },
    );
    expect(ans.status).toBe("refused");
    if (ans.status !== "refused") return;
    expect(ans.reason).toBe("invalid");
    expect(ans.message).toBe(why);
    expect("owner_command" in ans).toBe(false);
    expect("owner_command" in ans.refusals[0]!).toBe(false);
  });
});

describe("owner_command on read by tokens (D10.2 point 3)", () => {
  test("attaches move command beside another project's live item, never own, archived or human reads", () => {
    const [m] = machines(stores, DEVICE) as [Machine];
    const alpha = agentIn("alpha-app");
    const beta = agentIn("beta-app");
    const a1 = raise(m, alpha, "notice", "Alpha item");
    const b1 = raise(m, beta, "question", "Beta item");

    // Unadopted 2.2.0 group item and an archived 2.2.0 item.
    const at = Date.now() - 2 * HOUR;
    const claim = ref(at - 1000);
    const liveOld = ref(at);
    const archOld = ref(at + 1);
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    putRecords(m, [
      slotRec({ ref: claim, slot: 2, at: at - 1000, device: "dev-old" }),
      itemRec({
        ref: liveOld,
        claim,
        n: 1,
        at,
        device: "dev-old",
        project: "legacy-zz",
        summary: "Legacy live",
        kind: "notice",
      }),
      itemRec({
        ref: archOld,
        claim,
        n: 2,
        at: at + 1,
        device: "dev-old",
        project: "legacy-zz",
        summary: "Legacy archived",
        kind: "notice",
      }),
      closeRec({
        item: archOld,
        ref: ref(at + 2),
        at: at + 2,
        device: "dev-old",
        keep_until: yesterday,
      }),
    ]);

    // Beta agent reads a1 (other project), b1 (own), 2.1 (unadopted 2.2.0), 2.2 (archived).
    const read = withMachine(m, () =>
      pulseRead(
        {
          view: PULSE_VIEW_OPERATIONS,
          settings: PULSE_SETTINGS,
          caller: beta,
          configPath: defaultConfigPath(),
        },
        { tokens: [a1, b1, "2.1", "2.2"] },
      ),
    );
    expect(read.status).toBe("ok");
    if (read.status === "ok" && "items" in read) {
      const byTok = new Map(read.items.map((i) => [i.token, i]));
      expect(byTok.get(a1)?.owner_command).toBe(`o2b brain pulse move ${a1} ba --as-owner`);
      expect(byTok.get("2.1")?.owner_command).toBe("o2b brain pulse move 2.1 ba --as-owner");
      expect("owner_command" in byTok.get(b1)!).toBe(false);
      expect("owner_command" in byTok.get("2.2")!).toBe(false);
    }

    // Human read (o2b brain pulse show) never attaches owner_command.
    const humanRead = withMachine(m, () =>
      pulseRead(
        {
          view: PULSE_VIEW_OPERATIONS,
          settings: PULSE_SETTINGS,
          caller: owner,
          configPath: defaultConfigPath(),
        },
        { tokens: [a1, "2.1"] },
      ),
    );
    expect(humanRead.status).toBe("ok");
    if (humanRead.status === "ok" && "items" in humanRead) {
      for (const item of humanRead.items) {
        expect("owner_command" in item).toBe(false);
      }
    }
  });
});
