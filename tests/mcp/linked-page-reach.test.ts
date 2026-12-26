/**
 * A page reached through a link inside the vault, below local reach and for
 * a model on another machine: the compiled digests, the lists, the log and
 * the store's entries stay closed by the place the link leads to, and an
 * ordinary note behind a link stays open.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { TRANSPORT_REACH } from "../../src/core/paths/index.ts";
import { restrictToOwner } from "../../src/core/runtime/index.ts";
import {
  isPathReadableAtReach,
  sendableVisibility,
} from "../../src/core/sources/provenance/reach-read.ts";
import { readableAtContextReach } from "../../src/mcp/brain/reach-readable.ts";
import type { ServerContext } from "../../src/mcp/tool-contract.ts";
import { switchDevice } from "../core/brain/fixtures/memory-twins.ts";
import { makeStoreEnv, type StoreEnv } from "../core/store/fixtures/store-env.ts";

let env: StoreEnv | undefined;
afterEach(() => {
  env?.cleanup();
  env = undefined;
});

/** Pages the product compiles, which cannot say what they name. */
const COMPILED = ["active.md", "lessons.md", "_INDEX.md", "clusters/one.md", "log/2026-01-02.md"];
const PLAIN = "---\ntitle: plain\n---\nbody\n";

/** A vault with a linked folder of the brain, a linked note and a loop. */
function vaultWithLinks(): string {
  env = makeStoreEnv("o2b-linked-page-", { dualWrite: false });
  const vault = env.vault;
  for (const rel of [...COMPILED.map((name) => `Brain/${name}`), "notes/open.md"]) {
    mkdirSync(dirname(join(vault, rel)), { recursive: true });
    writeFileSync(join(vault, rel), PLAIN);
  }
  symlinkSync(join(vault, "Brain"), join(vault, "notes", "own"), "junction");
  symlinkSync(join(vault, "notes"), join(vault, "again"), "junction");
  return vault;
}

function remote(vault: string): ServerContext {
  return {
    protectToOwner: restrictToOwner,
    vault,
    vaultOrNull: vault,
    configPath: env!.configPath,
    repoRoot: null,
    agentName: "me-agent",
    reach: TRANSPORT_REACH.remote,
  } as ServerContext;
}

describe("a page behind a link inside the vault", () => {
  test("a compiled page is closed to a remote reader and to a sender", () => {
    const vault = vaultWithLinks();
    for (const name of COMPILED) {
      for (const rel of [`notes/own/${name}`, `again/own/${name}`]) {
        expect([rel, isPathReadableAtReach(vault, rel, TRANSPORT_REACH.remote, new Map())]).toEqual(
          [rel, false],
        );
        expect([rel, sendableVisibility(vault, rel, new Map())]).toEqual([rel, null]);
        expect(readableAtContextReach(remote(vault))(rel)).toBe(false);
        expect(isPathReadableAtReach(vault, rel, TRANSPORT_REACH.local, new Map())).toBe(true);
      }
    }
  });

  test("where Brain is itself a link, a compiled page is closed at its real place too", () => {
    const vault = vaultWithLinks();
    writeFileSync(join(vault, "Brain/open.md"), PLAIN);
    renameSync(join(vault, "Brain"), join(vault, "data"));
    symlinkSync(join(vault, "data"), join(vault, "Brain"), "junction");
    writeFileSync(join(vault, "notes/data.md"), PLAIN);
    const said = (rel: string) => [
      rel,
      isPathReadableAtReach(vault, rel, TRANSPORT_REACH.remote, new Map()),
      sendableVisibility(vault, rel, new Map()) !== null,
      readableAtContextReach(remote(vault))(rel),
    ];
    const check = (): void => {
      for (const name of COMPILED) {
        for (const rel of [`data/${name}`, `Brain/${name}`, `notes/own/${name}`]) {
          expect(said(rel)).toEqual([rel, false, false, false]);
        }
        expect(isPathReadableAtReach(vault, `data/${name}`, TRANSPORT_REACH.local, new Map())).toBe(
          true,
        );
      }
      for (const rel of ["notes/data.md", "notes/open.md"]) {
        expect(said(rel)).toEqual([rel, true, true, true]);
      }
    };
    check();
    switchDevice(env!);
    check();
  });

  test("an ordinary note behind a link is open as before", () => {
    const vault = vaultWithLinks();
    for (const rel of ["notes/open.md", "again/open.md"]) {
      expect(isPathReadableAtReach(vault, rel, TRANSPORT_REACH.remote, new Map())).toBe(true);
      expect(sendableVisibility(vault, rel, new Map())).toEqual([]);
      expect(readableAtContextReach(remote(vault))(rel)).toBe(true);
    }
  });

  test("on a machine with the brain store a leftover file is judged as at its own path", () => {
    const vault = vaultWithLinks();
    switchDevice(env!);
    const readable = readableAtContextReach(remote(vault));
    for (const name of COMPILED)
      expect([name, readable(`notes/own/${name}`)]).toEqual([name, false]);
    expect(readable("again/open.md")).toBe(true);
  });
});
