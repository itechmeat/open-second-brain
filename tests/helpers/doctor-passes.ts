/**
 * The doctor's three passes as their source lists them (OpenSpec change
 * `decouple-store-and-diagnostics`, task 4.1): the full pass of a vault
 * with its `Brain/` tree, the pass of a switched machine whose vault still
 * holds the archived tree, and the store-side pass of a store-only vault.
 * Each is read from the list literals of `src/core/brain/doctor/run.ts` and
 * `src/core/brain/doctor/store-side-pass.ts`, and each check is resolved
 * to the object the pass runs, through the import that names it. The
 * installation and machine checks a pass destructures from its
 * registration are resolved through the imports of
 * `src/core/brain/doctor/installation-checks.ts`, which assembles the one
 * the passes run by default.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..", "..");
export const DOCTOR_SOURCE = join(ROOT, "src", "core", "brain", "doctor", "run.ts");
export const STORE_SIDE_SOURCE = join(ROOT, "src", "core", "brain", "doctor", "store-side-pass.ts");
export const INSTALLATION_SOURCE = join(
  ROOT,
  "src",
  "core",
  "brain",
  "doctor",
  "installation-checks.ts",
);

/** The list literals a pass is assembled from, by their constant names. */
const FULL_LIST = "DOCTOR_CHECKS";
const STORE_RECORD_LIST = "STORE_RECORD_CHECKS";
const ARCHIVE_VAULT_LIST = "ARCHIVE_VAULT_CHECKS";
const STORE_SIDE_LIST = "STORE_SIDE_CHECKS";
/** The local array the archived-tree pass runs. */
const ARCHIVED_RUN_LIST = "checks";
const SPREAD = "...";

/** One check of a pass: the name the source gives it, and the module that exports it. */
export interface PassCheck {
  readonly name: string;
  readonly module: string;
}

export interface DoctorPasses {
  readonly full: ReadonlyArray<PassCheck>;
  readonly archivedTree: ReadonlyArray<PassCheck>;
  readonly storeOnly: ReadonlyArray<PassCheck>;
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

/** The identifiers of the array literal assigned to `name` in `source`, in order. */
function listMembers(source: string, name: string): string[] {
  const at = new RegExp(`\\b(?:const|let) ${name}\\b[^=]*=\\s*(?:Object\\.freeze\\()?\\[`).exec(
    source,
  );
  if (at === null) throw new Error(`no list literal named ${name}`);
  const start = at.index + at[0].length;
  const end = source.indexOf("]", start);
  return stripComments(source.slice(start, end))
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item !== "");
}

/** Every named import of `source` (a file at `path`), local name to resolved module path. */
function importsOf(source: string, path: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const match of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*"(\.[^"]+)";/g)) {
    const module = resolve(dirname(path), match[2]!);
    for (const raw of match[1]!.split(",")) {
      const item = raw.trim().replace(/^type\s+/, "");
      if (item === "") continue;
      const [imported, local] = item.split(/\s+as\s+/);
      out.set((local ?? imported)!.trim(), module);
    }
  }
  return out;
}

function resolveChecks(
  names: ReadonlyArray<string>,
  imports: ReadonlyMap<string, string>,
  ownPath: string,
): PassCheck[] {
  return names.map((name) => ({ name, module: imports.get(name) ?? ownPath }));
}

/** The three passes, read from the source. */
export function doctorPasses(): DoctorPasses {
  const doctor = readFileSync(DOCTOR_SOURCE, "utf8");
  const storeSide = readFileSync(STORE_SIDE_SOURCE, "utf8");
  const installationImports = importsOf(
    readFileSync(INSTALLATION_SOURCE, "utf8"),
    INSTALLATION_SOURCE,
  );
  const doctorImports = new Map([...installationImports, ...importsOf(doctor, DOCTOR_SOURCE)]);
  const storeSideImports = new Map([
    ...installationImports,
    ...importsOf(storeSide, STORE_SIDE_SOURCE),
  ]);
  const storeOnly = resolveChecks(
    listMembers(storeSide, STORE_SIDE_LIST),
    storeSideImports,
    STORE_SIDE_SOURCE,
  );
  const lists = new Map<string, PassCheck[]>([
    [
      STORE_RECORD_LIST,
      resolveChecks(listMembers(doctor, STORE_RECORD_LIST), doctorImports, DOCTOR_SOURCE),
    ],
    [
      ARCHIVE_VAULT_LIST,
      resolveChecks(listMembers(doctor, ARCHIVE_VAULT_LIST), doctorImports, DOCTOR_SOURCE),
    ],
    [STORE_SIDE_LIST, storeOnly],
  ]);
  const archivedTree = listMembers(doctor, ARCHIVED_RUN_LIST).flatMap((item) => {
    if (!item.startsWith(SPREAD)) return resolveChecks([item], doctorImports, DOCTOR_SOURCE);
    const list = lists.get(item.slice(SPREAD.length));
    if (list === undefined)
      throw new Error(`the archived-tree pass spreads an unknown list ${item}`);
    return list;
  });
  return {
    full: resolveChecks(listMembers(doctor, FULL_LIST), doctorImports, DOCTOR_SOURCE),
    archivedTree,
    storeOnly,
  };
}

/** What the passes run: an object with a fail-soft flag and a `run`. */
export interface RunnableCheck {
  readonly failSoft: boolean;
  run(ctx: unknown, out: { issues: unknown[] }): void;
}

/** The one check `doctor.ts` defines itself, and the factory whose flag it carries. */
const LOCAL_CHECK = "staleDependencyCheck";
const STALE_DEPENDENCY_SOURCE = join(
  ROOT,
  "src",
  "core",
  "brain",
  "doctor",
  "stale-dependency-check.ts",
);

/**
 * The object a pass runs for `check`, or `null` for the check `doctor.ts`
 * defines itself (it is not exported, so it can be recorded but not
 * observed). Any other check the import map does not resolve is an error.
 */
export async function checkObject(check: PassCheck): Promise<RunnableCheck | null> {
  if (check.module === DOCTOR_SOURCE) {
    if (check.name === LOCAL_CHECK) return null;
    throw new Error(`${check.name} is defined in doctor.ts and has no recorded way to observe it`);
  }
  const module = (await import(check.module)) as Record<string, unknown>;
  const object = module[check.name];
  if (object === undefined) throw new Error(`${check.module} exports no ${check.name}`);
  return object as RunnableCheck;
}

/** The fail-soft flag of `check`, for the one local check read from its factory. */
export async function failSoftOf(check: PassCheck): Promise<boolean> {
  const object = await checkObject(check);
  if (object !== null) return object.failSoft;
  const { makeStaleDependencyCheck } = (await import(STALE_DEPENDENCY_SOURCE)) as {
    makeStaleDependencyCheck: (collector: () => never) => RunnableCheck;
  };
  return makeStaleDependencyCheck(() => {
    throw new Error("the recording never runs the check");
  }).failSoft;
}

/** One recorded check: its name, its module relative to the repository and its flag. */
export interface RecordedCheck {
  readonly name: string;
  readonly module: string;
  readonly failSoft: boolean;
}

export type PassRecording = Readonly<Record<keyof DoctorPasses, ReadonlyArray<RecordedCheck>>>;

/** The recorded checks of one pass. */
async function recordList(list: ReadonlyArray<PassCheck>): Promise<RecordedCheck[]> {
  return Promise.all(
    list.map(async (check) => ({
      name: check.name,
      module: check.module
        .slice(ROOT.length + 1)
        .split("\\")
        .join("/"),
      failSoft: await failSoftOf(check),
    })),
  );
}

/** The recording of `passes`, as `tests/fixtures/doctor-pass-recording.json` holds it. */
export async function passRecording(passes: DoctorPasses): Promise<PassRecording> {
  return {
    full: await recordList(passes.full),
    archivedTree: await recordList(passes.archivedTree),
    storeOnly: await recordList(passes.storeOnly),
  };
}
