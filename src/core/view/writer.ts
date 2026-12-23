/**
 * The view writer role on this machine (design D7, task 2.7): claim it on
 * the first initialising or migrating machine, ask for it with
 * `o2b view writer --here` (or `--force`), and hand it over when the user
 * moved it elsewhere. The fold that decides who holds the role and the
 * shared role state live in `core/topics/writer-state.ts`; this module
 * writes the claim and request records.
 *
 * Rules:
 *
 *  - **Claim once.** A machine claims only when its catch-up shows no
 *    writer (the fold turns any valid claim into a writer, so a known
 *    claim stops it too; a malformed one does not). Two machines that
 *    claim before either claim has synced both write one; the fold picks
 *    the lowest (clock, device).
 *  - **A fresh claim waits one catch-up.** A device that holds the role
 *    through its own claim renders only from the pass after the one that
 *    first saw it hold the role (`claimSettled`), so a claim that loses
 *    to one still in transit has a pass to learn of it.
 *  - **Release under the render lock.** The current writer releases a
 *    pending request while it holds the device-local render lock, so a
 *    render in progress finishes before the release is written and none
 *    starts after it.
 *  - **Force warns.** A forced request takes the role at once; the old
 *    writer may render once more before the request reaches it.
 */

import { requirePolicyOperations } from "../paths/index.ts";
import type { AppendResult } from "../store/appender.ts";
import { AUTHORITY_FIELD } from "../store/constants.ts";
import { VIEW_WRITER_CLAIM_KIND, VIEW_WRITER_REQUEST_KIND } from "../topics/index.ts";
import type { AnyStoreHandle, ViewWriterState, ViewWriterWriteOptions } from "../topics/index.ts";

import type { ViewWriterRole } from "./ports.ts";

export type ClaimResult =
  | { readonly claimed: true; readonly record: AppendResult }
  | { readonly claimed: false; readonly writer: string | null };

/**
 * Refuse a claim or a request whose caller left out a member of the writer
 * role. Checked here, so that making a store loads no file of a pass.
 */
function requireWriterRole(role: Partial<ViewWriterRole> | undefined, entry: string): void {
  requirePolicyOperations(role, ["appendSetting", "assertClockShape", "readViewWriter"], entry);
}

/**
 * Record this device as the view writer unless a writer is already known
 * (a valid claim folds into one; a malformed claim stops nothing). Called
 * by store creation and by the migration.
 */
export function claimViewWriter(
  store: AnyStoreHandle,
  options: ViewWriterWriteOptions & { readonly role: ViewWriterRole },
): ClaimResult {
  requireWriterRole(options.role, "claimViewWriter");
  options.role.assertClockShape(store, options);
  const state = options.role.readViewWriter(store, options.now);
  // A valid claim always gives the role to someone, so only a known
  // writer stops the claim: a malformed claim (`rejected`) must not keep
  // every machine from ever claiming.
  if (state.writer !== null) return { claimed: false, writer: state.writer };
  const record = options.role.appendSetting(
    store,
    VIEW_WRITER_CLAIM_KIND,
    { [AUTHORITY_FIELD]: "human", device: store.device },
    options,
  );
  return { claimed: true, record };
}

export type RequestResult =
  | { readonly status: "already-writer"; readonly state: ViewWriterState }
  | {
      readonly status: "requested" | "forced" | "taken";
      readonly previous: string | null;
      readonly record: AppendResult;
      readonly warning: string | null;
    };

/**
 * Ask for the view writer role on this device (`o2b view writer --here`).
 * `taken`: there was no writer, so the role is this device's now;
 * `requested`: the current writer releases it at its next catch-up;
 * `forced`: the role is this device's now, and the old writer may render
 * once more before it learns of the move.
 */
export function requestViewWriter(
  store: AnyStoreHandle,
  options: ViewWriterWriteOptions & { readonly role: ViewWriterRole; readonly force: boolean },
): RequestResult {
  requireWriterRole(options.role, "requestViewWriter");
  options.role.assertClockShape(store, options);
  const state = options.role.readViewWriter(store, options.now);
  if (state.writer === store.device && state.pending === null) {
    return { status: "already-writer", state };
  }
  const record = options.role.appendSetting(
    store,
    VIEW_WRITER_REQUEST_KIND,
    { [AUTHORITY_FIELD]: "human", device: store.device, force: options.force },
    options,
  );
  if (state.writer === null || state.writer === store.device) {
    return { status: "taken", previous: state.writer, record, warning: null };
  }
  if (!options.force) {
    return { status: "requested", previous: state.writer, record, warning: null };
  }
  return {
    status: "forced",
    previous: state.writer,
    record,
    warning:
      `the role moved without a release from ${state.writer}; if that machine is still running, ` +
      "it may render the view once more before this change reaches it, and stops at its first " +
      "catch-up after that",
  };
}
