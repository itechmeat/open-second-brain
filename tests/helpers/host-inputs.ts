/**
 * The host inputs entry code supplies to portable code, for tests that call
 * that code directly: the owner protection of the custody files, the
 * platform directories and the device id of this process and, for a doctor pass, the search
 * index stamp the attestation manifest reads. Each call reads the process
 * afresh, so a test that changes the environment sees its change.
 */

import { defaultConfigPath, readDeviceId } from "../../src/core/config.ts";
import { resolveNamedSecret } from "../../src/core/brain/secrets/index.ts";
import { restrictToOwner } from "../../src/core/runtime/owner-acl.ts";
import { processDirsEnv } from "../../src/core/runtime/platform-dirs.ts";
import { attestationIndexStampReader } from "../../src/core/search/attestation-index-stamp.ts";
import { decisionThresholdsPathFor } from "../../src/core/decision-model/config.ts";

/** Owner protection and the platform directories, as entry code supplies them. */
export function host(): {
  readonly protectToOwner: typeof restrictToOwner;
  readonly platformDirsEnv: ReturnType<typeof processDirsEnv>;
  readonly markSource: ReturnType<typeof processDirsEnv>;
  readonly readDeviceId: typeof readDeviceId;
  readonly env: NodeJS.ProcessEnv;
  readonly thresholdsPath: string;
  readonly resolveSecret: typeof resolveNamedSecret;
} {
  const platformDirsEnv = processDirsEnv();
  return {
    protectToOwner: restrictToOwner,
    platformDirsEnv,
    markSource: platformDirsEnv,
    readDeviceId,
    env: process.env,
    thresholdsPath: decisionThresholdsPathFor(process.env, defaultConfigPath()),
    resolveSecret: resolveNamedSecret,
  };
}

/** The index stamp read of entry code: the stamp of `vault` on this machine. */
export function attestationIndexStamp(vault: string): string | null {
  return attestationIndexStampReader(processDirsEnv())(vault);
}

/** {@link host} plus the index stamp read a doctor pass takes. */
export function doctorHost(): ReturnType<typeof host> & {
  readonly readIndexStamp: typeof attestationIndexStamp;
} {
  return { ...host(), readIndexStamp: attestationIndexStamp };
}
