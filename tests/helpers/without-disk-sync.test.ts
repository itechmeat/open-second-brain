/** The flush is left out for a module that imported it by name, and put back. */
import { expect, test } from "bun:test";
import { closeSync, fsyncSync, openSync } from "node:fs";
import { devNull } from "node:os";

import { withoutDiskSync } from "./without-disk-sync.ts";

/** A descriptor that is not open: a real flush of it throws. */
function closedDescriptor(): number {
  const fd = openSync(devNull, "r");
  closeSync(fd);
  return fd;
}

test("no flush is made until it is put back", () => {
  const fd = closedDescriptor();
  expect(() => fsyncSync(fd)).toThrow();
  const restore = withoutDiskSync();
  try {
    expect(() => fsyncSync(fd)).not.toThrow();
  } finally {
    restore();
  }
  expect(() => fsyncSync(fd)).toThrow();
});
