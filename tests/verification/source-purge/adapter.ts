/**
 * One device with one folder of sources and the entries made from it, driven
 * through `src/core/sources/source-cleanup.ts` as
 * `verification/source-purge/mapping.md` says. The device has its own folder:
 * home, configuration, store and state.
 *
 * A confirmation is one call, so what the model does between two of its
 * appends happens inside that call: the recovery point the removal is made
 * behind and the append of removals are wrapped while the confirmation runs,
 * and give the turn to {@link ForgetHooks}.
 */
import { spyOn } from "bun:test";
import { join } from "node:path";

import { defaultConfigPath, readDeviceId } from "../../../src/core/config.ts";
import { openRules } from "../../../src/core/rules/index.ts";
import { processDirsEnv } from "../../../src/core/runtime/index.ts";
import {
  deleteBySource,
  openSourceFolder,
  SourceFolderError,
  type SourceCleanupPlan,
} from "../../../src/core/sources/source-cleanup.ts";
import * as appender from "../../../src/core/store/appender.ts";
import { PREFERENCE_REMOVE_KIND } from "../../../src/core/store/constants.ts";
import { SIGNAL_REMOVED_KIND } from "../../../src/core/store/fold-signals.ts";
import { LANE_ENTRY_REMOVE_KIND } from "../../../src/core/store/lane-records.ts";
import { readLaneText, removeLanePage, writeLanePage } from "../../../src/core/store/lane-pages.ts";
import { switchDevice } from "../../core/brain/store-only/fixtures.ts";
import { makeStoreEnv } from "../../core/store/fixtures/store-env.ts";
import { SNAPSHOT_GATE, SOURCE_CLEANUP_EFFECTS } from "../../helpers/destructive-effects.ts";
import { testRulePolicy } from "../../helpers/rule-policy.ts";

const { memoryPageExists, writePreference, writeSignal } = await openRules().groups(
  "pages",
  "preferences",
  "signals",
);

/** The entries of the model: the page before and after its file was taken in again, and the rest. */
export type Name = "page" | "again" | "signal" | "rule" | "late";
export const NAMES: ReadonlyArray<Name> = ["page", "again", "signal", "rule", "late"];
/** Which of the entries a set holds. */
export type Held = Readonly<Record<Name, boolean>>;
export const heldOf = (has: (name: Name) => boolean): Held =>
  Object.fromEntries(NAMES.map((name) => [name, has(name)])) as Record<Name, boolean>;

const FOLDER = "Clients/Acme";
const FILES = [`${FOLDER}/a.md`, `${FOLDER}/dossier/b.md`] as const;
const PAGE = "Brain/sources/acme.md";
const AGAIN = "Une page reprise.";
const REMOVALS: ReadonlySet<string> = new Set([
  LANE_ENTRY_REMOVE_KIND,
  PREFERENCE_REMOVE_KIND,
  SIGNAL_REMOVED_KIND,
]);

/** What happens at the points of a confirmation another process can act at. */
export interface ForgetHooks {
  /** The plan was compared and accepted; nothing is removed yet. */
  readonly traced: () => void;
  /** The records of the signals and pages are in the shared partition. */
  readonly shared: () => void;
  /** Those of the private partition are there too; no rule is removed yet. */
  readonly signals: () => void;
}

/** The process of the forget is gone: whatever it still does writes nothing. */
export class ProcessLost extends Error {
  override readonly name = "ProcessLost";
}

export class World {
  private readonly env = makeStoreEnv("o2b-source-purge-", { legacyTree: false });
  private readonly vault = this.env.vault;
  private readonly paths = new Map<Name, string>([
    ["page", PAGE],
    ["again", PAGE],
  ]);
  /** The hash the latest preview answered. */
  private hash: string | null = null;

  /** The page, a private signal of `files` files of the folder, and the rule on it. */
  constructor(files: 1 | 2) {
    try {
      switchDevice(this.env.storeRoot, "dev-a");
      this.writePage("Une page.");
      this.paths.set("signal", this.writeSignal("signal", FILES.slice(0, files), true));
      const slug = "garder";
      writePreference(
        this.vault,
        {
          slug,
          topic: slug,
          principle: "Garder le titre.",
          created_at: "2026-06-12T00:00:00Z",
          unconfirmed_until: "2026-06-19T00:00:00Z",
          status: "confirmed",
          evidenced_by: [`[[${this.paths.get("signal")!.slice("Brain/inbox/".length, -3)}]]`],
        },
        {
          policy: testRulePolicy,
          platformDirsEnv: processDirsEnv(),
          configPath: defaultConfigPath(),
        },
      );
      this.paths.set("rule", `Brain/preferences/pref-${slug}.md`);
    } catch (err) {
      this.close();
      throw err;
    }
  }

  close(): void {
    this.env.cleanup();
  }

  private writePage(text: string): void {
    const meta = { kind: "brain-source", source_path: FILES[0] };
    writeLanePage(this.vault, join(this.vault, PAGE), meta, text, { overwrite: true });
  }

  private writeSignal(slug: string, files: ReadonlyArray<string>, isPrivate = false): string {
    const { id } = writeSignal(
      this.vault,
      {
        topic: slug,
        signal: "positive",
        agent: "tester",
        principle: `Garder ${slug}.`,
        created_at: "2026-06-12T00:00:00Z",
        date: "2026-06-12",
        slug,
        source: files.map((file) => `[[${file}]]`),
        ...(isPrivate ? { visibility: ["private"] } : {}),
      },
      { policy: testRulePolicy, platformDirsEnv: processDirsEnv(), readDeviceId },
    );
    return `Brain/inbox/${id}.md`;
  }

  // The other processes.

  arrive(): void {
    this.paths.set("late", this.writeSignal("late", [FILES[1]]));
  }

  takeIn(): void {
    this.writePage(AGAIN);
  }

  leave(): void {
    removeLanePage(this.vault, join(this.vault, PAGE), SNAPSHOT_GATE);
  }

  /** The entries a reader of the store finds. */
  entries(): Held {
    const text = readLaneText(this.vault, join(this.vault, PAGE));
    return heldOf((name) => {
      if (name === "page") return text !== null && !text.includes(AGAIN);
      if (name === "again") return text?.includes(AGAIN) === true;
      const path = this.paths.get(name);
      return path !== undefined && memoryPageExists(this.vault, path);
    });
  }

  // The forget.

  private async forget(expectHash: string | null, hooks?: ForgetHooks): Promise<SourceCleanupPlan> {
    const scope = await openSourceFolder(this.vault, FOLDER);
    return deleteBySource(
      this.vault,
      FOLDER,
      {
        ...SOURCE_CLEANUP_EFFECTS,
        snapshotGate: ((at, reason, op, opts) =>
          SNAPSHOT_GATE(
            at,
            reason,
            (snapshot) => {
              hooks?.traced();
              return op(snapshot);
            },
            opts,
          )) as typeof SNAPSHOT_GATE,
      },
      {
        policy: testRulePolicy,
        platformDirsEnv: processDirsEnv(),
        scope,
        ...(expectHash === null ? {} : { confirm: true, expectHash }),
      },
    );
  }

  /** The preview: what it says would go. Its hash is the one a confirmation names. */
  async preview(): Promise<Held> {
    const { derived, purge } = await this.forget(null);
    if (purge === undefined || purge.hash === null) {
      throw new Error("the preview of the folder gave no hash to confirm");
    }
    this.hash = purge.hash;
    const now = this.entries();
    const paths = new Set(derived.map(({ path }) => path));
    return heldOf((name) =>
      name === "page" || name === "again"
        ? paths.has(PAGE) && now[name]
        : paths.has(this.paths.get(name) ?? ""),
    );
  }

  /** The confirmation of the latest preview: `done`, `refused`, or `lost` when a hook ended it. */
  async confirm(hooks: ForgetHooks): Promise<"done" | "refused" | "lost"> {
    const append = appender.appendRecords;
    let lost = false;
    let outside = false;
    /** What a hook threw that is no end of the process: a fault of the test. */
    const thrown: unknown[] = [];
    const passed = new Set<keyof ForgetHooks>();
    /** Give the turn to the other processes once; they write as themselves. */
    const at = (point: keyof ForgetHooks): void => {
      if (passed.has(point)) return;
      passed.add(point);
      outside = true;
      try {
        hooks[point]();
      } catch (err) {
        lost = true;
        if (!(err instanceof ProcessLost)) thrown.push(err);
        throw err;
      } finally {
        outside = false;
      }
    };
    const ended = (): "lost" => {
      if (thrown.length > 0) throw thrown[0];
      return "lost";
    };
    const spy = spyOn(appender, "appendRecords").mockImplementation((store, inputs, options) => {
      if (outside) return append(store, inputs, options);
      if (lost) throw new ProcessLost();
      if (!inputs.some(({ kind }) => REMOVALS.has(kind))) return append(store, inputs, options);
      if (inputs.some(({ kind }) => kind === PREFERENCE_REMOVE_KIND)) {
        at("shared");
        at("signals");
        return append(store, inputs, options);
      }
      // A step with nothing for a partition makes no append there.
      if (inputs[0]!.partition !== "shared") at("shared");
      const afterShard = (): void => {
        options?.afterShard?.();
        at("shared");
      };
      const results = append(store, inputs, { ...options, afterShard });
      at("signals");
      return results;
    });
    try {
      await this.forget(this.hash, { ...hooks, traced: () => at("traced") });
      if (lost) return ended();
      at("shared");
      at("signals");
      return "done";
    } catch (err) {
      if (lost) return ended();
      if (err instanceof SourceFolderError && err.code === "plan-changed") return "refused";
      throw err;
    } finally {
      spy.mockRestore();
    }
  }
}
