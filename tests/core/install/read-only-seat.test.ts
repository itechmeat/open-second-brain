/**
 * The seat of a program ({@link describeSeat}), for each one whose settings
 * file an install writes itself. Those with a command line of their own hold
 * to it in the tests of their adapters.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";

import { openInstall } from "../../../src/core/install/index.ts";
import { withHostCommands, withoutHostCommands } from "./fixtures/host-files.ts";
import { describeSeat } from "./fixtures/seat-law.ts";
import { FILE_PROGRAMS } from "./fixtures/seat-programs.ts";

const { defaultRegistry } = await openInstall().adapters();

beforeAll(withoutHostCommands);
afterAll(withHostCommands);

test("every program with a server entry is among them", () => {
  const seated = defaultRegistry.list().filter(({ readsOnly }) => readsOnly !== undefined);
  // The generic target names no program; its own test holds the seat of its file.
  const programs = seated.map(({ target }) => target).filter((target) => target !== "generic");
  const here = new Set(FILE_PROGRAMS.map(({ target }) => target as string));
  expect([...here].toSorted()).toEqual(programs.toSorted());
});

for (const program of FILE_PROGRAMS) describeSeat(program);
