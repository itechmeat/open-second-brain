/**
 * The limits of a token as a law over the whole token map
 * (`openspec/changes/shared-server-lifecycle-scoped-tokens/specs/mcp-token-limits/spec.md`).
 * Histories of mint, limit, rotate, revoke, a hand edit and time over
 * several tokens run against the real store beside a small reference that is
 * written from the specification, not from the code. After every step the
 * named token answers as the reference says, and every other record keeps its
 * bytes and its answer.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import * as fc from "fast-check";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  hasAnyAgentTokenAt,
  hasLimitedAgentTokenAt,
  limitAgentToken,
  mintAgentToken,
  resolveAgentForTokenAt,
  revokeAgentToken,
  rotateAgentToken,
  ROTATION_GRACE_MS,
  tokenStorePath,
} from "../../../../src/core/brain/secrets/index.ts";
import { restrictToOwner } from "../../../../src/core/runtime/index.ts";

const SEED = 20261224;
const NAMES = ["mcp_token_ada", "mcp_token_bob", "mcp_token_cy"] as const;
const MINUTE = 60_000;
const START = Date.parse("2026-12-24T10:00:00Z");
/** How often a counted situation must be reached, so a green run says something. */
const REACHED_AT_LEAST = 10;

let root = "";
let caseNumber = 0;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-token-limits-"));
});
afterEach(() => {
  setSystemTime();
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** A fresh unswitched vault with its machine config and the path of its token map. */
function freshVault() {
  caseNumber += 1;
  const vault = join(root, `case-${caseNumber}`, "vault");
  mkdirSync(join(vault, "Brain"), { recursive: true });
  const config = join(root, `case-${caseNumber}`, "config.yaml");
  return { vault, config, path: tokenStorePath(vault, restrictToOwner) };
}

const iso = (ms: number): string => new Date(ms).toISOString().replace(".000Z", "Z");

interface StoredMap {
  readonly version: number;
  readonly tokens: Record<string, Record<string, unknown>>;
}
const readMap = (path: string): StoredMap => JSON.parse(readFileSync(path, "utf8")) as StoredMap;

/** Replace the map the way another program would: a new file under the same name. */
function writeMap(path: string, map: unknown): void {
  writeFileSync(`${path}.edited`, JSON.stringify(map), { mode: 0o600 });
  renameSync(`${path}.edited`, path);
}

// ----- the reference -------------------------------------------------------

/** One token as the specification sees it: what it may do and until when. */
interface Expected {
  active: boolean;
  materials: string[];
  rotatedAt: number;
  /** Whether the stored access allows writing. */
  writes: boolean;
  /** The end as an instant; infinite without one, minus infinity when it cannot be read. */
  end: number;
  carriesAccess: boolean;
  /** Whether the stored access is a value nobody defined. */
  unknownAccess: boolean;
  carriesEnd: boolean;
}

const carries = (t: Expected): boolean => t.carriesAccess || t.carriesEnd;

/** What the holder of `generation` (0 is the current material) is told at `now`. */
function expectedAnswer(name: string, t: Expected, generation: number, now: number) {
  const known = generation === 0 || (generation === 1 && now < t.rotatedAt + ROTATION_GRACE_MS);
  if (!t.active || !known || now >= t.end) return null;
  return { agent: name.slice("mcp_token_".length), name, mayWrite: t.writes };
}

// ----- the histories -------------------------------------------------------

type Step =
  | { readonly act: "mint"; readonly who: number }
  | {
      readonly act: "limit";
      readonly who: number;
      readonly access: "read" | "write" | undefined;
      readonly end: number | null | undefined;
    }
  | { readonly act: "rotate"; readonly who: number }
  | { readonly act: "revoke"; readonly who: number }
  | {
      readonly act: "edit";
      readonly who: number;
      readonly member: "access" | "expires_at";
      readonly value: unknown;
    }
  | { readonly act: "wait"; readonly minutes: number };

/** Values nobody defined: other words, other spellings, other types. */
const UNKNOWN_ACCESS = [
  "admin",
  "Read",
  "WRITE",
  "write ",
  "",
  "none",
  null,
  true,
  1,
  ["write"],
  {},
];
/** Texts and values that name no instant: a day, a time without a zone, a day that does not exist. */
const NO_INSTANT = [
  "never",
  "",
  "tomorrow",
  "2099-12-31",
  "2099-12-31T00:00:00",
  "2099-02-30T00:00:00Z",
  "2099",
  "Fri, 31 Dec 2099 00:00:00 GMT",
  4_102_444_800_000,
  null,
  true,
  {},
];

const who = fc.nat({ max: NAMES.length - 1 });
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 2, arbitrary: who.map((w): Step => ({ act: "mint", who: w })) },
  {
    weight: 5,
    arbitrary: fc
      .record({
        who,
        access: fc.constantFrom("read" as const, "read" as const, "write" as const, undefined),
        end: fc.constantFrom(undefined, null, 1, 5, 10, 30),
      })
      .map((s): Step => ({ act: "limit", ...s })),
  },
  // Both limits taken away at once, which chance alone seldom draws.
  {
    weight: 2,
    arbitrary: who.map((w): Step => ({ act: "limit", who: w, access: "write", end: null })),
  },
  { weight: 3, arbitrary: who.map((w): Step => ({ act: "rotate", who: w })) },
  { weight: 2, arbitrary: who.map((w): Step => ({ act: "revoke", who: w })) },
  {
    weight: 2,
    arbitrary: fc.oneof(
      fc
        .record({ who, value: fc.constantFrom(...UNKNOWN_ACCESS) })
        .map((s): Step => ({ act: "edit", member: "access", ...s })),
      fc
        .record({ who, value: fc.constantFrom(...NO_INSTANT) })
        .map((s): Step => ({ act: "edit", member: "expires_at", ...s })),
    ),
  },
  {
    weight: 4,
    arbitrary: fc.constantFrom(1, 4, 5, 10, 20).map((m): Step => ({ act: "wait", minutes: m })),
  },
);

/** The situations the generator has to reach for the law to say anything. */
const reached = {
  narrowedBesideAWriter: 0,
  endedWhileAnotherLives: 0,
  rotatedWithLimit: 0,
  graceHeldToRead: 0,
  graceCutByEnd: 0,
  unknownAccess: 0,
  unreadableEnd: 0,
  limitOutlivesItsToken: 0,
  backToVersionOne: 0,
};

/** Every answer the holders of all tokens get at `now`, by name and generation. */
function answers(path: string, tokens: ReadonlyMap<string, Expected>, now: number) {
  return [...tokens].flatMap(([name, t]) =>
    t.materials.map((material, generation) => ({
      name,
      generation,
      got: resolveAgentForTokenAt(path, material, restrictToOwner, () => now),
      want: expectedAnswer(name, t, generation, now),
    })),
  );
}

function runHistory(minted: number, steps: ReadonlyArray<Step>): void {
  const { vault, config, path } = freshVault();
  const tokens = new Map<string, Expected>();
  let now = START;
  setSystemTime(new Date(now));
  const mint = (name: string): void => {
    const agent = name.slice("mcp_token_".length);
    const { tokenMaterial } = mintAgentToken(vault, name, agent, config, restrictToOwner);
    tokens.set(name, {
      active: true,
      materials: [tokenMaterial],
      rotatedAt: Number.NEGATIVE_INFINITY,
      writes: true,
      end: Number.POSITIVE_INFINITY,
      carriesAccess: false,
      unknownAccess: false,
      carriesEnd: false,
    });
  };
  for (const name of NAMES.slice(0, minted)) mint(name);

  for (const s of steps) {
    const before = readMap(path);
    const answersBefore = answers(path, tokens, now);
    const name = s.act === "wait" ? null : NAMES[s.who]!;
    const token = name === null ? undefined : tokens.get(name);
    let wrote = true;
    if (s.act === "wait") {
      now += s.minutes * MINUTE;
      setSystemTime(new Date(now));
      wrote = false;
    } else if (s.act === "mint") {
      if (token !== undefined) continue;
      mint(name!);
    } else if (token === undefined) {
      continue;
    } else if (s.act === "revoke") {
      expect(revokeAgentToken(vault, name!, config, restrictToOwner)).toBe(token.active);
      wrote = token.active;
      token.active = false;
    } else if (s.act === "edit") {
      const map = readMap(path);
      map.tokens[name!]![s.member] = s.value;
      writeMap(path, map);
      wrote = false;
      if (s.member === "access") {
        Object.assign(token, { writes: false, carriesAccess: true, unknownAccess: true });
      } else Object.assign(token, { end: Number.NEGATIVE_INFINITY, carriesEnd: true });
    } else if (s.act === "rotate") {
      if (!token.active) {
        expect(() => rotateAgentToken(vault, name!, config, restrictToOwner)).toThrow(/revoked/);
        wrote = false;
      } else {
        const { tokenMaterial } = rotateAgentToken(vault, name!, config, restrictToOwner);
        token.materials.unshift(tokenMaterial);
        token.rotatedAt = now;
        if (carries(token)) reached.rotatedWithLimit += 1;
      }
    } else {
      if (s.access === undefined && s.end === undefined) continue;
      const end = typeof s.end === "number" ? now + s.end * MINUTE : s.end;
      const change = {
        ...(s.access === undefined ? {} : { access: s.access }),
        ...(end === undefined ? {} : { expiresAt: end === null ? null : iso(end) }),
      };
      const limit = () => limitAgentToken(vault, name!, change, config, restrictToOwner);
      if (!token.active) {
        expect(limit).toThrow(/revoked/);
        wrote = false;
      } else {
        const had = carries(token);
        limit();
        if (s.access !== undefined) {
          token.writes = s.access === "write";
          token.carriesAccess = s.access === "read";
          token.unknownAccess = false;
        }
        if (end !== undefined) {
          token.end = end ?? Number.POSITIVE_INFINITY;
          token.carriesEnd = end !== null;
        }
        if (had && ![...tokens.values()].some(carries)) reached.backToVersionOne += 1;
      }
    }

    const after = readMap(path);
    // Every record but the named one keeps its bytes.
    for (const other of Object.keys(before.tokens)) {
      if (other === name) continue;
      expect([s.act, other, JSON.stringify(after.tokens[other])]).toEqual([
        s.act,
        other,
        JSON.stringify(before.tokens[other]),
      ]);
    }
    // Every holder is told what the specification says, and unless time moved
    // the holders of the other tokens are told what they were told before.
    const told = answers(path, tokens, now);
    for (const a of told) {
      expect([s.act, a.name, a.generation, a.got]).toEqual([s.act, a.name, a.generation, a.want]);
    }
    if (s.act !== "wait") {
      const others = (list: typeof told) => list.filter((a) => a.name !== name).map((a) => a.got);
      expect(others(told)).toEqual(others(answersBefore));
    }
    // A map is in the newer version exactly when a record carries a limit.
    const limited = [...tokens.values()].some(carries);
    if (wrote) expect([s.act, after.version]).toEqual([s.act, limited ? 2 : 1]);
    expect(hasAnyAgentTokenAt(path, restrictToOwner)).toBe(
      limited || [...tokens.values()].some((t) => t.active),
    );
    expect(hasLimitedAgentTokenAt(path, restrictToOwner)).toBe(
      [...tokens.values()].some((t) => t.active && carries(t)),
    );
    count(tokens, told, now);
  }
}

function count(
  tokens: ReadonlyMap<string, Expected>,
  told: ReturnType<typeof answers>,
  now: number,
): void {
  const all = [...tokens.values()];
  const current = told.filter((a) => a.generation === 0 && a.got !== null);
  if (current.some((a) => a.got!.mayWrite) && current.some((a) => !a.got!.mayWrite)) {
    reached.narrowedBesideAWriter += 1;
  }
  const ended = all.some((t) => t.active && Number.isFinite(t.end) && now >= t.end);
  if (ended && current.length > 0) reached.endedWhileAnotherLives += 1;
  if (told.some((a) => a.generation === 1 && a.got !== null && !a.got.mayWrite)) {
    reached.graceHeldToRead += 1;
  }
  if (all.some((t) => t.active && now < t.rotatedAt + ROTATION_GRACE_MS && now >= t.end)) {
    reached.graceCutByEnd += 1;
  }
  if (all.some((t) => t.active && t.unknownAccess && now < t.end)) {
    reached.unknownAccess += 1;
  }
  if (all.some((t) => t.active && t.end === Number.NEGATIVE_INFINITY)) reached.unreadableEnd += 1;
  if (all.some(carries) && !all.some((t) => t.active)) reached.limitOutlivesItsToken += 1;
}

describe("the limits of a token over the whole map", () => {
  test("a step on one token leaves every other record and its answer as they were, and each holder acts inside the stored limit", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 2 }),
        fc.array(step, { minLength: 4, maxLength: 14 }),
        runHistory,
      ),
      { seed: SEED, numRuns: 150 },
    );
    for (const [situation, times] of Object.entries(reached)) {
      expect([situation, times >= REACHED_AT_LEAST]).toEqual([situation, true]);
    }
  }, 240_000);

  test("an access that is not known gives no more than reading, whatever JSON value stands there", async () => {
    const { vault, config, path } = freshVault();
    const { tokenMaterial } = mintAgentToken(vault, NAMES[0], "ada", config, restrictToOwner);
    const map = readMap(path);
    await fc.assert(
      fc.property(
        fc.oneof(fc.constantFrom(...UNKNOWN_ACCESS), fc.jsonValue()).filter((v) => v !== "write"),
        (access) => {
          writeMap(path, {
            version: 2,
            tokens: { [NAMES[0]]: { ...map.tokens[NAMES[0]], access } },
          });
          expect(resolveAgentForTokenAt(path, tokenMaterial, restrictToOwner, () => START)).toEqual(
            { agent: "ada", name: NAMES[0], mayWrite: false },
          );
        },
      ),
      { seed: SEED, numRuns: 200 },
    );
  }, 60_000);

  test("an end that is no instant gives no access at any time, whatever JSON value stands there", async () => {
    const { vault, config, path } = freshVault();
    const { tokenMaterial } = mintAgentToken(vault, NAMES[0], "ada", config, restrictToOwner);
    const map = readMap(path);
    const text = fc.string().filter((s) => !/^\d{4}-\d{2}-\d{2}T/.test(s));
    await fc.assert(
      fc.property(
        fc.oneof(
          fc.constantFrom(...NO_INSTANT),
          text,
          fc.jsonValue().filter((v) => typeof v !== "string"),
        ),
        fc.constantFrom(0, START, Date.parse("2098-01-01T00:00:00Z")),
        (expires, now) => {
          writeMap(path, {
            version: 2,
            tokens: { [NAMES[0]]: { ...map.tokens[NAMES[0]], expires_at: expires } },
          });
          expect(
            resolveAgentForTokenAt(path, tokenMaterial, restrictToOwner, () => now),
          ).toBeNull();
        },
      ),
      { seed: SEED, numRuns: 200 },
    );
  }, 60_000);
});
