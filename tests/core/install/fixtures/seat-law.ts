/**
 * The seat of a program: after every sequence of installs, updates and
 * uninstalls its entries are those of the recorded choice, and without a
 * choice they are the two entries of before. The choice is the last
 * `--read-only` or `--allow-writes`; an uninstall ends it.
 */
import { describe, expect, test } from "bun:test";
import * as fc from "fast-check";
import { rmSync } from "node:fs";
import { join } from "node:path";

import { openInstall, type InstallEnv } from "../../../../src/core/install/index.ts";
import { tempDirs } from "../../../helpers/temp-dir.ts";
import {
  FULL,
  SINCE,
  THEN,
  WRITER,
  drifted,
  envOf,
  forget,
  install,
  manifestOf,
  placeIn,
  put,
  read,
  uninstall,
  update,
  verify,
  type Entry,
  type Place,
} from "./host-files.ts";
import type { SeatProgram } from "./seat-programs.ts";

const mkTemp = tempDirs();
const { defaultRegistry } = await openInstall().adapters();

/** The property installs some hundred times, and each install waits until its files are on the disk. */
const SEQUENCES_BUDGET_MS = 60_000;

const READING: Partial<InstallEnv> = { seat: "read-only" };
const WRITING: Partial<InstallEnv> = { seat: "writing" };

/** A machine with the program and what its user has in its file. */
function machine(program: SeatProgram): Place {
  const place = placeIn(mkTemp("o2b-seat-"));
  program.use(place);
  if (program.file) put(program.file(place), program.users);
  return place;
}

/** What `o2b mcp` is given by each entry the program has. */
function given(program: SeatProgram, place: Place): Record<string, ReadonlyArray<string>> {
  const started = Object.entries(program.started(place));
  return Object.fromEntries(
    started.map(([name, words]) => [name, words.slice(words.indexOf("mcp"))]),
  );
}

/** The arguments of an entry of ours, with the flag of its own if it has one. */
const argumentsOf = (program: SeatProgram, { vault }: Place, flag?: string) => [
  "mcp",
  ...(flag ? [flag] : []),
  "--vault",
  vault,
  ...(program.target === "cursor" && flag !== "--writer-only" ? ["--tool-profile", "catalog"] : []),
  "--host-target",
  program.target,
];
const reading = (program: SeatProgram, place: Place) => ({
  [FULL]: argumentsOf(program, place, "--read-only"),
});
const writing = (program: SeatProgram, place: Place) => ({
  [FULL]: argumentsOf(program, place),
  [WRITER]: argumentsOf(program, place, "--writer-only"),
});

const recordOf = ({ vault }: Place, { target }: SeatProgram): Entry | undefined =>
  (JSON.parse(read(manifestOf(vault))) as { installs: Record<string, Entry> }).installs[target];

/** The law of the seat, for one program. */
export function describeSeat(program: SeatProgram): void {
  describe(program.name, () => {
    everyRun(program);
    if (program.file !== null) keptFile(program);
    if (!program.throughCommand) narrowedWithoutHash(program);
  });
}

function everyRun(program: SeatProgram): void {
  const { target } = program;

  test("a new seat has one entry and the check says ok", () => {
    const place = machine(program);
    const env = envOf(place, THEN);
    expect(install(target, { ...env, ...READING }).manifest.read_only).toBe(true);
    expect(given(program, place)).toEqual(reading(program, place));
    expect(recordOf(place, program)!["read_only"]).toBe(true);
    expect(verify(target, env)).toMatchObject({ status: "ok", fix_hint: null });
    expect(defaultRegistry.get(target)!.detect(env).status).toBe("installed");
    expect(drifted(env)).toEqual([]);
  });

  test("the plan shows the one entry and that the writer goes, and writes nothing", () => {
    const place = machine(program);
    const env = envOf(place, THEN);
    install(target, env);
    const before = program.started(place);
    const adapter = defaultRegistry.get(target)!;
    const payload = {
      full: { command: "o2b", args: ["mcp"] },
      writer: { command: "o2b", args: ["mcp"] },
    };
    const shown = (of: InstallEnv) =>
      adapter
        .plan(payload, of)
        .steps.map(({ preview }) => preview)
        .join("\n");
    expect(shown({ ...env, ...READING })).toContain("--read-only");
    expect(shown({ ...env, ...READING })).toMatch(
      /open-second-brain-writer → removed|mcp remove open-second-brain-writer/,
    );
    expect(shown(env)).not.toContain("--read-only");
    expect(program.started(place)).toEqual(before);
    expect(recordOf(place, program)!["read_only"]).toBeUndefined();
  });

  test("from writing to reading the writer goes, and what the user has stays byte for byte", () => {
    const place = machine(program);
    const env = envOf(place, THEN);
    install(target, env);
    expect(given(program, place)).toEqual(writing(program, place));
    const { copies = [] } = install(target, { ...env, ...READING });
    expect(given(program, place)).toEqual(reading(program, place));
    expect(verify(target, env).status).toBe("ok");
    // Only a file has a copy, and only there does the user have something of theirs.
    expect(copies.length).toBe(program.file ? 1 : 0);
    uninstall(target, env);
    expect(program.file ? read(program.file(place)) : "").toBe(program.users);
  });

  test("an uninstall takes the one entry and ends the choice", () => {
    const place = machine(program);
    const env = envOf(place, THEN);
    install(target, { ...env, ...READING });
    const { removed_keys, skipped } = uninstall(target, env);
    expect(skipped).toEqual([]);
    expect(removed_keys.join()).not.toContain(WRITER);
    expect(given(program, place)).toEqual({});
    install(target, env);
    expect(given(program, place)).toEqual(writing(program, place));
  });

  test("a seat whose record is gone is not widened by a run that says nothing", () => {
    const place = machine(program);
    const env = envOf(place, THEN);
    install(target, { ...env, ...READING });
    forget(place.vault, target, "record");
    install(target, env);
    expect(given(program, place)).toEqual(reading(program, place));
    expect(verify(target, env).status).toBe("ok");
  });

  test("later runs that say nothing keep the seat, whatever else changed", () => {
    const place = machine(program);
    install(target, envOf(place, THEN, READING));
    expect(update(target, envOf(place, SINCE)).status).toBe("applied");
    expect(given(program, place)).toEqual(reading(program, place));
    expect(update(target, envOf(place, SINCE)).status).not.toBe("error");
    install(target, envOf(place, THEN));
    expect(given(program, place)).toEqual(reading(program, place));
    expect(recordOf(place, program)!["read_only"]).toBe(true);
    expect(verify(target, envOf(place, THEN)).status).toBe("ok");
  });

  test("a writer that came back is no right seat, and only --force takes it away", () => {
    const place = machine(program);
    const env = envOf(place, THEN);
    install(target, { ...env, ...READING });
    program.addWriter(place);
    expect(Object.keys(program.started(place)).toSorted()).toEqual([FULL, WRITER]);
    const { status, fix_hint } = verify(target, env);
    expect(status).toBe("drift");
    expect(fix_hint).toContain("--apply");
    expect(defaultRegistry.get(target)!.detect(env).status).toBe("drift");
    expect(update(target, env)).toMatchObject({ status: "error", kind: "user-modified-block" });
    expect(() => install(target, env)).toThrow(/by hand|hand-edited/);
    expect(Object.keys(program.started(place)).toSorted()).toEqual([FULL, WRITER]);
    install(target, env, { force: true });
    expect(given(program, place)).toEqual(reading(program, place));
  });

  /** One brain, one program: which entries it has, and whether a record tells of them. */
  interface Model {
    seat: "read-only" | "writing" | null;
    recorded: boolean;
  }
  const RUNS = {
    install: (model: Model, env: InstallEnv) => {
      install(target, env);
      Object.assign(model, { seat: model.seat ?? "writing", recorded: true });
    },
    "install --read-only": (model: Model, env: InstallEnv) => {
      install(target, { ...env, ...READING });
      Object.assign(model, { seat: "read-only", recorded: true });
    },
    "install --allow-writes": (model: Model, env: InstallEnv) => {
      install(target, { ...env, ...WRITING });
      Object.assign(model, { seat: "writing", recorded: true });
    },
    update: (model: Model, env: InstallEnv) => {
      const { status, error } = update(target, env);
      expect(error).toBeUndefined();
      if (model.seat === null) expect(status).toBe("skipped");
      else model.recorded = true;
    },
    check: (model: Model, env: InstallEnv) => {
      if (model.recorded) return;
      const { status } = verify(target, env);
      // Grok Build tells what stands in its files without a record too.
      if (target !== "grok" || model.seat === null) expect(status).toBe("not-installed");
    },
    uninstall: (model: Model, env: InstallEnv) => {
      if (!model.recorded) return;
      uninstall(target, env);
      Object.assign(model, { seat: null, recorded: false });
    },
    "the record is lost": (model: Model) => {
      if (!model.recorded) return;
      forget(place.vault, target, "record");
      model.recorded = false;
    },
  };
  let place: Place;
  const RUN = fc.record({
    run: fc.constantFrom(...(Object.keys(RUNS) as Array<keyof typeof RUNS>)),
    // What every entry holds beside the seat, so that a run has something to write.
    timezone: fc.constantFrom(THEN, SINCE),
  });

  test(
    "after every sequence of runs the entries are those of the recorded choice",
    () => {
      fc.assert(
        fc.property(fc.array(RUN, { minLength: 1, maxLength: 7 }), (runs) => {
          place = machine(program);
          const model: Model = { seat: null, recorded: false };
          let zone = THEN;
          for (const { run, timezone } of runs) {
            zone = run === "check" ? zone : timezone;
            RUNS[run](model, envOf(place, zone));
            const expected =
              model.seat === null
                ? {}
                : (model.seat === "writing" ? writing : reading)(program, place);
            expect(given(program, place)).toEqual(expected);
            if (!model.recorded) continue;
            expect(recordOf(place, program)!["read_only"]).toBe(
              model.seat === "read-only" ? true : undefined,
            );
            const wrote = run === "check" || run.startsWith("install") || run === "update";
            if (wrote) expect(verify(target, envOf(place, zone)).status).toBe("ok");
          }
          rmSync(join(place.home, ".."), { recursive: true, force: true });
        }),
        { numRuns: 40 },
      );
    },
    SEQUENCES_BUDGET_MS,
  );
}

/** A program whose settings file an install writes itself. */
function narrowedWithoutHash(program: SeatProgram): void {
  const { target } = program;

  test("a registration of a version that kept no hash is ours, and is narrowed", () => {
    const place = machine(program);
    install(target, envOf(place, THEN));
    forget(place.vault, target, "hash");
    install(target, envOf(place, SINCE, READING));
    expect(given(program, place)).toEqual(reading(program, place));
  });
}

/** A program whose entries stand in a file. */
function keptFile(program: SeatProgram): void {
  const { target } = program;

  test("an entry the user changed is kept, and the refusal leaves the choice as it was", () => {
    const place = machine(program);
    const env = envOf(place, THEN);
    install(target, env);
    const file = program.file!(place);
    const edited = read(file).replace('"--writer-only"', '"--writer-only", "--verbose"');
    put(file, edited);
    expect(() => install(target, { ...env, ...READING })).toThrow(/by hand|hand-edited/);
    expect(read(file)).toBe(edited);
    expect(recordOf(place, program)!["read_only"]).toBeUndefined();
  });

  test("another brain does not widen the seat, nor does a record that is gone", () => {
    const place = machine(program);
    install(target, envOf(place, THEN, READING));
    const second = { ...place, vault: placeIn(mkTemp("o2b-seat-second-")).vault };
    install(target, envOf(second, THEN));
    expect(given(program, place)).toEqual(reading(program, second));
    expect(recordOf(second, program)!["read_only"]).toBe(true);
    forget(second.vault, target, "record");
    install(target, envOf(second, THEN));
    expect(given(program, place)).toEqual(reading(program, second));
    expect(recordOf(second, program)!["read_only"]).toBe(true);
    install(target, envOf(second, THEN, WRITING));
    expect(given(program, place)).toEqual(writing(program, second));
  });
}
