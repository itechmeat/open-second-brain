/**
 * The place of a live session: a mount namespace that starts empty and
 * shows a home of its own, the build under test read-only, the programs of
 * the system and nothing else of the machine.
 *
 * The network is the machine's, because a session must reach its model.
 * So a service that listens on this machine can be reached from inside.
 * A command that is run `offline` reaches neither.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readlinkSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join, posix } from "node:path";

import {
  NO_REPAIRS,
  placeEnvironment,
  runToEnd,
  type Isolation,
  type Mount,
  type Place,
  type RunOptions,
} from "./place.ts";

const HOME = "/home/dev";
export const BUILD = "/opt/build";
/** Programs the benchmark brings along, ahead of those of the system. */
export const TOOLS = "/opt/tools";

/** What programs need of the machine's configuration; the accounts are written anew. */
const ETC = [
  "alternatives",
  "ca-certificates",
  "ca-certificates.conf",
  "hosts",
  "ld.so.cache",
  "ld.so.conf",
  "ld.so.conf.d",
  "localtime",
  "nsswitch.conf",
  "pki",
  "resolv.conf",
  "ssl",
];
/** Files of a place that are shown elsewhere in it. */
export const OWN = ".place";
const PROGRAMS = ["/bin", "/lib", "/lib32", "/lib64", "/sbin"];

const show = (from: string, to: string, write = false): string[] => [
  write ? "--bind" : "--ro-bind",
  from,
  to,
];

function systemMounts(): string[] {
  const args = show("/usr", "/usr");
  for (const path of PROGRAMS.filter((name) => existsSync(name))) {
    args.push(
      ...(lstatSync(path).isSymbolicLink()
        ? ["--symlink", readlinkSync(path), path]
        : show(path, path)),
    );
  }
  for (const name of ETC) {
    const path = join("/etc", name);
    // The name service is often a link to a folder that is not shown.
    if (existsSync(path)) args.push(...show(realpathSync(path), path));
  }
  return args;
}

function mountArguments(mount: Mount): string[] {
  return "from" in mount ? show(mount.from, mount.to, mount.write) : ["--tmpfs", mount.cover];
}

/** The place has account files of its own, so a process in it sees none of the machine's. */
const ACCOUNT_FILES = ["passwd", "group"] as const;

const account = () => ({
  user: process.getuid?.() ?? 1000,
  group: process.getgid?.() ?? 1000,
});

/** The arguments of `bwrap` for one process of a place, up to its command. */
export function isolatedArguments(options: {
  readonly outside: string;
  readonly build: string;
  readonly cwd?: string;
  readonly mounts?: readonly Mount[];
  readonly offline?: boolean;
}): string[] {
  const { user, group } = account();
  return [
    ...["--tmpfs", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "--tmpfs", "/run"],
    ...systemMounts(),
    ...show(options.outside, HOME, true),
    ...["--tmpfs", posix.join(HOME, OWN)],
    ...ACCOUNT_FILES.flatMap((name) =>
      show(join(options.outside, OWN, name), posix.join("/etc", name)),
    ),
    ...show(options.build, BUILD),
    ...show(process.execPath, posix.join(TOOLS, "bun")),
    ...(options.mounts ?? []).flatMap(mountArguments),
    "--uid",
    String(user),
    "--gid",
    String(group),
    "--unshare-user",
    "--unshare-pid",
    "--unshare-ipc",
    "--unshare-uts",
    ...(options.offline === true ? ["--unshare-net"] : []),
    "--hostname",
    "dev",
    "--die-with-parent",
    "--new-session",
    "--chdir",
    options.cwd ?? HOME,
    "--",
  ];
}

const PATH = [posix.join(HOME, "bin"), TOOLS, "/usr/local/bin", "/usr/bin", "/bin"];
/** Every namespace a place or a trial asks for, so that none is missed in the middle of a run. */
const PROBE = [
  ...["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp"],
  ...["--unshare-user", "--unshare-pid", "--unshare-ipc", "--unshare-uts", "--unshare-net"],
  ...["--hostname", "dev", "--new-session", "--", "/bin/true"],
];

/** Places made of namespaces, on the platform that has them. */
export function namespaces(platform: string = process.platform): Isolation {
  return {
    unavailable() {
      if (platform !== "linux") return `${platform} has no mount namespaces to hide the real home`;
      const bwrap = Bun.which("bwrap");
      if (bwrap === null) return "bwrap is not installed, and nothing else hides the real home";
      const { exitCode, stderr } = Bun.spawnSync([bwrap, ...PROBE], { stderr: "pipe" });
      return exitCode === 0
        ? null
        : `bwrap makes no namespace here: ${stderr.toString().trim().slice(-200)}`;
    },
    enter(outside, build): Place {
      const { user, group } = account();
      mkdirSync(join(outside, OWN), { recursive: true });
      writeFileSync(join(outside, OWN, "passwd"), `dev:x:${user}:${group}::${HOME}:/bin/bash\n`);
      writeFileSync(join(outside, OWN, "group"), `dev:x:${group}:\n`);
      const command = (
        argv: readonly string[],
        options: Pick<RunOptions, "cwd" | "mounts" | "offline">,
      ): string[] => [
        Bun.which("bwrap")!,
        ...isolatedArguments({ ...options, outside, build }),
        ...argv,
      ];
      const environment = (extra?: Readonly<Record<string, string>>): Record<string, string> =>
        placeEnvironment(HOME, PATH, extra);
      return {
        outside,
        home: HOME,
        build: BUILD,
        source: build,
        run: (argv, { cwd, mounts, offline, env, ...rest } = {}) =>
          runToEnd(
            command(argv, {
              ...(cwd === undefined ? {} : { cwd }),
              ...(mounts === undefined ? {} : { mounts }),
              ...(offline === undefined ? {} : { offline }),
            }),
            environment({ ...NO_REPAIRS, ...env }),
            rest,
          ),
        start: (argv, { env, ...options } = {}) =>
          Bun.spawn(command(argv, options), {
            env: environment(env),
            stdin: "pipe",
            stdout: "pipe",
            stderr: "pipe",
          }),
      };
    },
  };
}
