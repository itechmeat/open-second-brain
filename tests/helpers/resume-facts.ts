/** The facts a session start hands to the resume block, with everything a test does not name left plain. */
import {
  branchFingerprint,
  type CheckoutState,
} from "../../src/core/audit/lineage/git-identity.ts";
import type {
  ResumeCheckout,
  ResumeEvent,
  ResumeFacts,
  ResumeRecord,
} from "../../src/core/project-history/index.ts";

export const RESUME_NOW = new Date("2026-06-10T12:00:00Z");
export const REPOSITORY = "app-one@1a2b3c4d";
export const MAIN = "main";
export const HERE = "a".repeat(40);
export const DEVICE = "device-one";

/** A state of `app-one` on `branch`, written on this device. */
export function stateOn(branch: string, commit: string = HERE, device = DEVICE): CheckoutState {
  return { repository: REPOSITORY, branch: branchFingerprint(REPOSITORY, branch), commit, device };
}

/** Minutes before {@link RESUME_NOW}, as a record writes a time. */
export function before(minutes: number): string {
  return new Date(RESUME_NOW.getTime() - minutes * 60_000).toISOString().replace(".000Z", "Z");
}

export function resumeCheckout(over: Partial<ResumeCheckout> = {}): ResumeCheckout {
  return {
    state: stateOn(MAIN),
    branch: MAIN,
    commits: [],
    root: "/work/app-one",
    branches: () => [MAIN],
    holdsCommit: () => true,
    gone: () => false,
    ...over,
  };
}

export function resumeRecord(over: Partial<ResumeRecord> = {}): ResumeRecord {
  return {
    kind: "handoff",
    at: before(120),
    session: "session-a",
    agent: "agent-a",
    project: "app-one",
    workspace: null,
    private: false,
    request: "Add the gate",
    nextSteps: ["Wire the documents"],
    files: [],
    ...over,
  };
}

/** A note of session `session`, `minutes` before now. */
export function note(minutes: number, text: string, session = "session-a"): ResumeEvent {
  return {
    at: before(minutes),
    kind: "note",
    sessions: [session],
    agent: "agent-a",
    project: "app-one",
    text,
    ends: false,
  };
}

/** The end of a session as the log records it: no project, no text. */
export function ended(minutes: number, ...sessions: string[]): ResumeEvent {
  return {
    at: before(minutes),
    kind: "session-lifecycle",
    sessions,
    agent: "agent-a",
    project: null,
    text: null,
    ends: true,
  };
}

export function resumeFacts(over: Partial<ResumeFacts> = {}): ResumeFacts {
  return {
    project: { key: "app-one", name: "app-one" },
    self: ["session-now"],
    now: RESUME_NOW,
    checkout: resumeCheckout(),
    records: [],
    recordsSince: "2026-05-01T00:00:00Z",
    events: [],
    waitingEnds: [],
    tells: () => true,
    ...over,
  };
}
