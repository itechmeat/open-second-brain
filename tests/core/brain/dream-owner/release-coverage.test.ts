/**
 * A release names the last window this device covered, and the next owner
 * waits for exactly that window. Coverage that cannot be read whole gives
 * no such name: the release is refused with the shard and the way out, and
 * nothing is written (change `dream-release-coverage`).
 */
import { testRulePolicy } from "../../../helpers/rule-policy.ts";
import { testPlace } from "../../../helpers/dream-place.ts";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

import type { DoctorFindings } from "../../../../src/core/brain/doctor/check.ts";
import { dreamOwnerCheck } from "../../../../src/core/brain/doctor/dream-owner-check.ts";
import { maintainDreamOwner } from "../../../../src/core/dream/owner/gate.ts";
import {
  claimDreamOwner,
  readDreamOwner,
  releaseBlocked,
  releaseDreamOwner,
  releaseIfRequested,
  takeDreamOwner,
} from "../../../../src/core/dream/owner/owner.ts";
import { TRANSPORT_REACH } from "../../../../src/core/graph/transport-reach.ts";
import { JSONRPC_VERSION } from "../../../../src/core/serving/index.ts";
import { readStreamRecords } from "../../../../src/core/store/read/stream-read.ts";
import { addQuarantine } from "../../../../src/core/store/shard-quarantine-write.ts";
import { lineSha256At } from "../../../../src/core/store/shard-quarantine.ts";
import { openStore } from "../../../../src/core/store/store-open.ts";
import { MCPServer } from "../../../../src/mcp/index.ts";
import {
  makeDreamReplayFixture,
  type DreamReplayFixture,
} from "../../../helpers/dream-replay-fixtures.ts";
import { dateOf } from "../../../helpers/dream-replay-scenarios.ts";
import { runCli } from "../../../helpers/run-cli.ts";
import { switchDevice } from "../store-only/fixtures.ts";

const human = { writer: "o2b", authority: "human" as const };
const SHARD = "shared/dream-replay/dev-a/";
const WAY_OUT = "o2b dream owner --here --force";

let f: DreamReplayFixture;
let shard: string;
let whole: string;

const store = (device = "dev-a") => openStore({ root: f.storeRoot, device });
const releases = () =>
  readStreamRecords(f.storeRoot, "shared", { stream: "settings" })
    .records.filter((r) => r.kind === "dream-owner-released")
    .map((r) => r.body as { to: string | null; covered: { day: string } | null });

/** dev-a owns the brain and covered three days; `line` of its coverage is damaged. */
function damage(line: number): void {
  const lines = whole.split("\n");
  lines[line] = "damaged";
  writeFileSync(shard, lines.join("\n"));
}

/** dev-b asks for the role; dev-a has not looked yet. */
function request(): void {
  switchDevice(f.storeRoot, "dev-b");
  expect(takeDreamOwner(store("dev-b"), "codex", { ...human, force: false }).status).toBe(
    "requested",
  );
}

beforeEach(() => {
  f = makeDreamReplayFixture("o2b-release-coverage-");
  for (const day of [0, 1, 2]) f.cover(dateOf(day));
  // A later record that is no coverage.
  f.append("dream-window-plan", { day: dateOf(3), window: dateOf(3) });
  claimDreamOwner(store(), "claude", human);
  const folder = join(f.storeRoot, SHARD);
  shard = join(folder, readdirSync(folder)[0]!);
  whole = readFileSync(shard, "utf8");
});
afterEach(() => f.cleanup());

describe("a release whose coverage cannot be read whole", () => {
  test("is refused, names the shard and the way out, and writes nothing", () => {
    damage(2);
    expect(() => releaseDreamOwner(store(), human)).toThrow(SHARD);
    expect(() => releaseDreamOwner(store(), human)).toThrow(WAY_OUT);
    expect(releases()).toEqual([]);
    expect(readDreamOwner(store()).owner?.device).toBe("dev-a");
  });

  test("is refused by the command, as text and as JSON", async () => {
    damage(2);
    const text = await runCli(["dream", "owner", "--release", "--config", f.configPath]);
    expect(text.returncode).toBe(1);
    expect(text.stderr).toContain(SHARD);
    expect(text.stderr).toContain(WAY_OUT);
    const json = await runCli(["dream", "owner", "--release", "--json", "--config", f.configPath]);
    expect(json.returncode).toBe(1);
    expect(JSON.parse(json.stdout)).toMatchObject({ ok: false, reason: "unreadable-coverage" });
    expect(releases()).toEqual([]);
  });

  test("is refused by the tool", async () => {
    damage(2);
    const server = new MCPServer(
      { vault: f.vault, configPath: f.configPath },
      { reach: TRANSPORT_REACH.local },
    );
    const answer = JSON.stringify(
      await server.handleRequest({
        jsonrpc: JSONRPC_VERSION,
        id: 1,
        method: "tools/call",
        params: { name: "brain_dream_owner", arguments: { operation: "release" } },
      }),
    );
    expect(answer).toContain(SHARD);
    expect(answer).toContain(WAY_OUT);
    expect(releases()).toEqual([]);
  });

  test("leaves a request pending, says why, and grants it once the shard is whole", async () => {
    request();
    damage(2);
    expect(maintainDreamOwner(f.vault, testPlace(f.configPath))).toBeNull();
    expect(releases()).toEqual([]);
    expect(readDreamOwner(store()).pending?.device).toBe("dev-b");

    const status = await runCli(["dream", "owner", "--config", f.configPath]);
    expect(status.stdout).toContain("A transfer to dev-b (agent codex) is pending");
    expect(status.stdout).toContain(SHARD);
    expect(status.stdout).toContain(WAY_OUT);
    const json = await runCli(["dream", "owner", "--json", "--config", f.configPath]);
    expect(JSON.parse(json.stdout).release_blocked).toContain(SHARD);
    const out: DoctorFindings = { issues: [], uncertain: [] };
    dreamOwnerCheck.run(
      { vault: f.vault, configPath: f.configPath, policy: testRulePolicy } as never,
      out,
    );
    expect(out.uncertain.find((entry) => entry.code === "dream-owner-pending")?.message).toContain(
      SHARD,
    );
    expect(releases()).toEqual([]);

    writeFileSync(shard, whole);
    expect(maintainDreamOwner(f.vault, testPlace(f.configPath))).toBe("dev-b");
    expect(releases()).toMatchObject([{ to: "dev-b", covered: { day: dateOf(2) } }]);
  });

  test("leaves the request pending as well when the stream's folder cannot be listed", () => {
    request();
    const stream = join(f.storeRoot, "shared", "dream-replay");
    const aside = join(f.parent, "aside");
    renameSync(stream, aside);
    writeFileSync(stream, "no folder");
    expect(maintainDreamOwner(f.vault, testPlace(f.configPath))).toBeNull();
    expect(releaseBlocked(store(), readDreamOwner(store()))).toContain("shared/dream-replay");
    expect(() => releaseDreamOwner(store(), human)).toThrow(WAY_OUT);
    expect(releases()).toEqual([]);
    rmSync(stream);
    renameSync(aside, stream);
    expect(maintainDreamOwner(f.vault, testPlace(f.configPath))).toBe("dev-b");
  });

  test("does not stop a forced take", () => {
    damage(2);
    switchDevice(f.storeRoot, "dev-b");
    expect(takeDreamOwner(store("dev-b"), "codex", { ...human, force: true }).status).toBe(
      "forced",
    );
    expect(readDreamOwner(store()).owner?.device).toBe("dev-b");
  });

  test("counts a covered day whose body has not arrived as unread, set aside or not", () => {
    // A body too large for its line lives in a blob, which syncs on its own.
    f.append("dream-coverage", { day: dateOf(3), window: dateOf(3), plan: "x".repeat(40_000) });
    const shared = join(f.storeRoot, "shared");
    rmSync(join(shared, "blobs"), { recursive: true });
    expect(() => releaseDreamOwner(store(), human)).toThrow(SHARD);
    const offset = Buffer.byteLength(whole);
    addQuarantine(f.storeRoot, {
      partition: "shared",
      shard: relative(shared, shard).split("\\").join("/"),
      offset,
      sha256: lineSha256At(shard, offset, shared)!,
      kind: "blob-pending",
      reason: "test",
    });
    // Set aside it opens no gap, and the day is still known to be covered.
    const read = readStreamRecords(f.storeRoot, "shared", { stream: "dream-replay" });
    expect([read.unreadable, read.skippedPending]).toEqual([[], true]);
    expect(() => releaseDreamOwner(store(), human)).toThrow(WAY_OUT);
    expect(releases()).toEqual([]);
  });
});

test("a body that arrives while the release looks never names an earlier day", () => {
  const body = { day: dateOf(3), window: dateOf(3), admission: "", plan: "x".repeat(40_000) };
  f.append("dream-coverage", body);
  const blobs = join(f.storeRoot, "shared", "blobs");
  const away = join(f.parent, "blobs-away");
  renameSync(blobs, away);
  request();
  const owner = readDreamOwner(store());
  // The records were read without the last day when the owner is looked at.
  const arriving = Object.defineProperty({ ...owner }, "released", {
    get() {
      renameSync(away, blobs);
      return owner.released;
    },
  });
  expect(releaseBlocked(store(), arriving)).toContain(SHARD);
  expect(releaseBlocked(store(), owner)).toBeNull();
  expect(releaseDreamOwner(store(), human).status).toBe("released");
  expect(releases()).toMatchObject([{ covered: { day: dateOf(3) } }]);
});

describe("which unread line stops a release", () => {
  const coverageOf = (day: number) => {
    f.append("dream-coverage", { day: dateOf(day), window: dateOf(day), admission: "" });
    whole = readFileSync(shard, "utf8");
  };
  const quarantine = (offset: number, kind: "corrupt-line" | "blob-pending") => {
    const shared = join(f.storeRoot, "shared");
    addQuarantine(f.storeRoot, {
      partition: "shared",
      shard: relative(shared, shard).split("\\").join("/"),
      offset,
      sha256: lineSha256At(shard, offset, shared)!,
      kind,
      reason: "test",
    });
  };

  for (const [name, last] of [
    ["cut short", (line: string) => line.slice(0, -40)],
    [
      "damaged and whole in length",
      (line: string) => `${line.replace('"admission"', '"admissiom"')}\n`,
    ],
  ] as const) {
    test(`a last line of coverage ${name}`, () => {
      coverageOf(3);
      const lines = whole.trimEnd().split("\n");
      writeFileSync(shard, `${lines.slice(0, -1).join("\n")}\n${last(lines.at(-1)!)}`);
      expect(() => releaseDreamOwner(store(), human)).toThrow(SHARD);
      expect(releases()).toEqual([]);
      // The next append closes the line; the day it held is still not known.
      f.append("dream-window-plan", { day: dateOf(4), window: dateOf(4) });
      expect(() => releaseDreamOwner(store(), human)).toThrow(SHARD);
      expect(releases()).toEqual([]);
    });
  }

  test("a damaged line set aside by the operator", () => {
    damage(2);
    quarantine(Buffer.byteLength(`${whole.split("\n").slice(0, 2).join("\n")}\n`), "corrupt-line");
    expect(readStreamRecords(f.storeRoot, "shared", { stream: "dream-replay" }).unreadable).toEqual(
      [],
    );
    expect(() => releaseDreamOwner(store(), human)).toThrow(SHARD);
    expect(releases()).toEqual([]);
    // The refusal ends with the next day this device covers.
    f.cover(dateOf(4));
    expect(releaseDreamOwner(store(), human).status).toBe("released");
    expect(releases()).toMatchObject([{ covered: { day: dateOf(4) } }]);
  });

  test("not a plan whose body has not arrived, set aside or not", () => {
    const offset = Buffer.byteLength(whole);
    f.append("dream-window-plan", { day: dateOf(3), window: dateOf(3), plan: "x".repeat(40_000) });
    rmSync(join(f.storeRoot, "shared", "blobs"), { recursive: true });
    request();
    expect(maintainDreamOwner(f.vault, testPlace(f.configPath))).toBe("dev-b");
    expect(releases()).toMatchObject([{ to: "dev-b", covered: { day: dateOf(2) } }]);
    quarantine(offset, "blob-pending");
    expect(
      readStreamRecords(f.storeRoot, "shared", { stream: "dream-replay" }).skippedPending,
    ).toBe(true);
  });

  test("the last window of a day evaluated more than ten times is the one named", () => {
    for (let n = 1; n <= 10; n++) {
      f.append("dream-coverage", { day: dateOf(2), window: `${dateOf(2)}#${n}`, admission: "" });
    }
    releaseDreamOwner(store(), human);
    expect(releases()).toMatchObject([{ covered: { window: `${dateOf(2)}#10` } }]);
  });
});

describe("a role handed on before the coverage of the first owner arrived", () => {
  /** dev-a's coverage has not reached the store the other devices read. */
  function handOnUnsynced(give: () => void): void {
    give();
    writeFileSync(shard, "");
  }

  test("the second release names the day the first one named", () => {
    handOnUnsynced(() => {
      request();
      expect(maintainDreamOwner(f.vault, testPlace(f.configPath))).toBe("dev-b");
    });
    switchDevice(f.storeRoot, "dev-c");
    takeDreamOwner(store("dev-c"), "codex", { ...human, force: false });
    expect(releaseIfRequested(store("dev-b"), readDreamOwner(store("dev-b")), human)).toBe("dev-c");
    expect(releases()).toMatchObject([
      { to: "dev-b", covered: { day: dateOf(2) } },
      { to: "dev-c", covered: { day: dateOf(2) } },
    ]);
  });

  test("also when the first owner gave the role up to nobody", () => {
    handOnUnsynced(() => releaseDreamOwner(store(), human));
    switchDevice(f.storeRoot, "dev-b");
    takeDreamOwner(store("dev-b"), "codex", { ...human, force: false });
    releaseDreamOwner(store("dev-b"), human);
    expect(releases().map((r) => r.covered?.day)).toEqual([dateOf(2), dateOf(2)]);
  });

  test("a forced take starts from what it holds, and so does its release", () => {
    handOnUnsynced(() => {
      request();
      maintainDreamOwner(f.vault, testPlace(f.configPath));
    });
    switchDevice(f.storeRoot, "dev-c");
    takeDreamOwner(store("dev-c"), "codex", { ...human, force: true });
    releaseDreamOwner(store("dev-c"), human);
    expect(releases().map((r) => r.covered?.day ?? null)).toEqual([dateOf(2), null]);
  });
});

test("a device that covered nothing still gives the role up", () => {
  writeFileSync(shard, "");
  expect(releaseDreamOwner(store(), human).status).toBe("released");
  expect(releases()).toMatchObject([{ covered: null }]);
});
