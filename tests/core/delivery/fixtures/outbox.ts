/** Builders of the capture outbox's tests: a scratch folder, entries, and what lies in the outbox. */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  type CapturableEntry,
  type CaptureContext,
  type CaptureDrainResult,
  type CaptureOutcome,
  type CaptureSteps,
  type DrainCaptureOutboxOptions,
  drainCaptureOutbox,
  writeCaptureEntry,
} from "../../../../src/core/delivery/anticipatory-queue.ts";
import {
  type CaptureEntry,
  captureEntryOf,
  captureSettingsOf,
} from "../../../../src/core/delivery/capture-entry.ts";
import { standInSteps } from "./capture-stand-in.ts";

export const T0 = Date.parse("2026-12-25T10:00:00.000Z");
export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
export const DAY = 24 * 60 * MINUTE;

/** The settings and the folder every entry of these tests is recorded under, unless it says otherwise. */
export const OWN = { settings: captureSettingsOf({ VAULT_DIR: "/vault/a" }), cwd: "/work" };

export interface Scratch {
  readonly root: string;
  readonly outbox: string;
  readonly store: string;
  cleanup(): void;
}

export function makeScratch(): Scratch {
  const root = mkdtempSync(join(process.env["O2B_TEST_TMPDIR"] ?? tmpdir(), "o2b-outbox-"));
  const store = join(root, "store");
  mkdirSync(store);
  return {
    root,
    outbox: join(root, "outbox"),
    store,
    cleanup: () => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
  };
}

export interface EventOf {
  readonly at?: number;
  readonly event?: string;
  readonly session?: string | null;
  readonly prompt?: string;
  readonly transcript?: string;
  readonly vault?: string;
  readonly cwd?: string;
  /** More of the environment the event is recorded under. */
  readonly env?: NodeJS.ProcessEnv;
}

export async function entryOf(event: EventOf = {}): Promise<CaptureEntry> {
  const session = event.session === undefined ? "s1" : event.session;
  const entry = await captureEntryOf(
    {
      hook_event_name: event.event ?? "UserPromptSubmit",
      ...(session === null ? {} : { session_id: session }),
      ...(event.prompt === undefined ? {} : { prompt: event.prompt }),
      ...(event.transcript === undefined ? {} : { transcript_path: event.transcript }),
    },
    {
      cwd: event.cwd ?? OWN.cwd,
      env: { VAULT_DIR: event.vault ?? "/vault/a", ...event.env },
      now: new Date(event.at ?? T0),
      suppressed: () => false,
    },
  );
  if (entry === null) throw new Error("the event left no entry");
  return entry;
}

/** Write one event into the outbox; its entry and the name of its file. */
export async function put(
  outbox: string,
  event: EventOf = {},
): Promise<{ readonly entry: CaptureEntry; readonly name: string }> {
  const entry = await entryOf(event);
  const write = writeCaptureEntry(outbox, entry);
  if (!write.written) throw new Error(`the entry was not written: ${write.reason}`);
  return { entry, name: write.name };
}

export function waitingIn(outbox: string): string[] {
  return existsSync(outbox)
    ? readdirSync(outbox)
        .filter((name) => name.endsWith(".json"))
        .toSorted()
    : [];
}

export function parkedIn(outbox: string): string[] {
  const dir = join(outbox, "parked");
  return existsSync(dir) ? readdirSync(dir).toSorted() : [];
}

/** How one attempt on an entry ends, for a test that has no store. */
export type Attempt = (entry: CapturableEntry, context: CaptureContext) => Promise<CaptureOutcome>;

/** The steps of a capture that ends as `attempt` says and whose end parts find nothing to do. */
export function stepsOf(attempt: Attempt): CaptureSteps {
  return {
    capture: async (entry, context) => ({
      refused: (await attempt(entry, context)) === "refused",
      resumed: context.resumed(),
    }),
    endParts: async () => "done",
  };
}

type DrainOptions = Partial<Omit<DrainCaptureOutboxOptions, keyof CaptureSteps>>;

/** A drain an hour after `T0`, with nothing captured apart unless the test says how. */
export function drainWith(
  outbox: string,
  steps: CaptureSteps,
  options: DrainOptions = {},
): Promise<CaptureDrainResult> {
  return drainCaptureOutbox(outbox, {
    own: OWN,
    now: () => T0 + 60 * MINUTE,
    captureApart: async () => {
      throw new Error("no entry of this test belongs elsewhere");
    },
    ...options,
    ...steps,
  });
}

export function drain(
  outbox: string,
  { capture, ...options }: DrainOptions & { readonly capture: Attempt },
): Promise<CaptureDrainResult> {
  return drainWith(outbox, stepsOf(capture), options);
}

/** A drain that captures into the stand-in store. */
export function drainInto(
  { outbox, store }: Pick<Scratch, "outbox" | "store">,
  options: DrainOptions = {},
): Promise<CaptureDrainResult> {
  return drainWith(outbox, standInSteps(store), options);
}
