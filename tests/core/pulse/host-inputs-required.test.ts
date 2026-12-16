import { describe, expect, test } from "bun:test";

import { refreshPulse } from "../../../src/core/pulse/snapshot.ts";
import { spawnPulseWatch } from "../../../src/core/pulse/watch.ts";
import {
  PulseLaunchOperationsError,
  PulseViewOperationsError,
  requirePulseViewOperations,
  type PulseLaunchOperations,
  type PulseViewOperations,
} from "../../../src/core/pulse/view-operations.ts";
import type { StoreHandle } from "../../../src/core/store/store-open.ts";

const VIEW_WITHOUT_LAUNCH = {
  renderPage: () => "",
  refreshPage: () => "nothing",
  pageFile: () => null,
  pageLocation: () => null,
} as unknown as PulseViewOperations;

describe("pulse host inputs are required", () => {
  test("a missing view operations record is refused by name", () => {
    expect(() => requirePulseViewOperations(undefined, "refreshPulse")).toThrow(
      PulseViewOperationsError,
    );
  });

  test("a missing launch operations record is refused before any read or write", () => {
    expect(() =>
      refreshPulse({} as StoreHandle, { now: () => 0, view: VIEW_WITHOUT_LAUNCH }),
    ).toThrow(PulseLaunchOperationsError);
  });

  test("a watch start without launch operations is refused before any read or write", () => {
    expect(() =>
      spawnPulseWatch({} as StoreHandle, undefined, undefined as unknown as PulseLaunchOperations),
    ).toThrow(PulseLaunchOperationsError);
  });
});
