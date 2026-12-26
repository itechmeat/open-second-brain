/**
 * What a session start hands in to be told where a project stands (change
 * session-start-context, design D2): the records earlier sessions left, the
 * events of this device's log and the present checkout. The caller reads
 * them; nothing in this group reads a store, a vault or a repository.
 */

import type { CheckoutState } from "../../audit/lineage/git-identity.ts";

/** A handoff or a digest of an earlier session. */
export interface ResumeRecord {
  readonly kind: "handoff" | "digest";
  /** When it was written, ISO-8601. */
  readonly at: string;
  /** The stamp of the session it is about, `null` when it names none. */
  readonly session: string | null;
  readonly agent: string | null;
  /** The project key it was written under; a record without one is never shown. */
  readonly project: string | null;
  /** The state of the checkout it was written in, `null` when it records none. */
  readonly workspace: CheckoutState | null;
  /** Never shown, and still a record its session left. */
  readonly private: boolean;
  readonly request: string | null;
  readonly nextSteps: ReadonlyArray<string>;
  /** The files it names. */
  readonly files: ReadonlyArray<string>;
}

/** One event of this device's log; a list of them stands in the order they were appended. */
export interface ResumeEvent {
  /** ISO-8601. */
  readonly at: string;
  /** The kind as it is shown, such as `note`. */
  readonly kind: string;
  /**
   * The stamps of the session it names. More than one on an event that
   * carries both the launcher's name for the session and the host's id.
   */
  readonly sessions: ReadonlyArray<string>;
  readonly agent: string | null;
  readonly project: string | null;
  /** What it says, `null` for an event that only marks a moment. */
  readonly text: string | null;
  /** Whether it records the end of its session. */
  readonly ends: boolean;
}

/** One of the newest commits of a checkout. */
export interface CommitSubject {
  readonly id: string;
  /** `YYYY-MM-DD`. */
  readonly date: string;
  readonly subject: string;
}

/** The checkout a session starts in, and what can be asked of it. */
export interface ResumeCheckout {
  /** Its state as a record written now would keep it. */
  readonly state: CheckoutState | null;
  readonly branch: string | null;
  readonly commits: ReadonlyArray<CommitSubject>;
  /** The folder of the working tree. */
  readonly root: string | null;
  /** The names of its local branches: asked only when a record is of another branch. */
  readonly branches: () => ReadonlyArray<string>;
  /** Whether it holds a commit, `null` when that is not known. */
  readonly holdsCommit: (id: string) => boolean | null;
  /** Whether nothing stands at an absolute path. */
  readonly gone: (path: string) => boolean;
}

/** A session end that waits to be captured, as its place in the queue describes it. */
export interface WaitingEnd {
  /** The first characters of the session's stamp. */
  readonly session: string;
  /** When the session ended, as an ISO time. */
  readonly at: string;
}

/** Everything a start knows of a project. */
export interface ResumeFacts {
  readonly project: { readonly key: string; readonly name: string };
  /** The stamps of the session that starts. */
  readonly self: ReadonlyArray<string>;
  readonly now: Date;
  readonly checkout: ResumeCheckout;
  readonly records: ReadonlyArray<ResumeRecord>;
  /**
   * From when on `records` holds every handoff and digest this machine may
   * show; `null` when that is not known.
   */
  readonly recordsSince: string | null;
  readonly events: ReadonlyArray<ResumeEvent>;
  /** The session ends this machine took and has not yet written into the log. */
  readonly waitingEnds: ReadonlyArray<WaitingEnd>;
  /**
   * Whether what an event says may be told, asked only of an event that is to
   * be shown: to judge every note of a month would take the time of the start.
   */
  readonly tells: (event: ResumeEvent) => boolean;
}
