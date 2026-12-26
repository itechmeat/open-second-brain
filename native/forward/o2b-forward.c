/*
 * o2b-forward: the stdio forwarder of the shared MCP process.
 *
 * `scripts/o2b mcp ...` runs this program instead of a Bun server of its own
 * when the switch of the shared process is on and the binary for the platform
 * exists. It connects the session's stdin and stdout to the shared process's
 * Unix socket and copies bytes both ways; it holds no MCP state but the
 * session's handshake lines, which it replays to the next server after a loss.
 *
 *   o2b-forward <code-root> <bun> mcp [argv...]
 *   o2b-forward --print-socket <code-root> <bun> mcp [argv...]
 *   o2b-forward --surroundings
 *
 * What it does, in order (docs/mcp.md "Shared server"):
 *
 * 1. Reads the installed version from <code-root>/package.json and derives the
 *    socket path from the code root, the version, the machine config file the
 *    session reads (--config, else OPEN_SECOND_BRAIN_CONFIG, else the
 *    XDG_CONFIG_HOME or HOME default) and HOME (64-bit FNV-1a; the TypeScript
 *    twin is src/core/serving/shared-socket.ts, a test holds them equal).
 *    The socket folder is $XDG_RUNTIME_DIR/open-second-brain, else
 *    $TMPDIR/open-second-brain-<uid>; it must be a real folder of this user
 *    with mode 0700, or the session runs as a process of its own.
 *    A machine config that says `mcp_shared_server: off` ends here with a
 *    server of the session's own, unless the variable says on. So does a
 *    session whose inherited rights cannot all be read (read_inherited):
 *    nothing says that they are those of the other sessions.
 * 2. Connects. When nothing answers, it takes the start lock beside the
 *    socket (flock), connects once more, and otherwise starts
 *    `<bun> run <root>/src/cli/main.ts mcp shared serve --socket <path>`
 *    detached (own session, folder /, stdin and stdout /dev/null, stderr to
 *    the log beside the socket). It learns how that process ended when it
 *    ends before anybody answers: exit code 2 says that this machine cannot
 *    share, after any other end it starts another one, and after the second
 *    end that was no orderly one it gives up. When half of the time passed
 *    without an end or an answer it starts one more: the first may be one
 *    that waits. All of this and step 3, over every try, take at most
 *    O2B_FORWARD_START_MS milliseconds (default 5000).
 * 3. Sends the hello (protocol, version, root, argv, folder, environment, what
 *    the session inherited) and
 *    reads one line back. A welcome starts the copy; a refusal of a process
 *    that is ending is asked again as in step 2; every other refusal, like
 *    every failure before the first byte of stdin is read, replaces this
 *    program with `<bun> run <root>/src/cli/main.ts mcp [argv...]`, the path
 *    a session took before the shared process existed.
 * 4. Copies whole lines both ways with poll(). When the socket ends while
 *    stdin is open (the shared process crashed or was drained), every request
 *    it had taken and not answered is answered here with a JSON-RPC error,
 *    once. The error does not say that nothing was done, since the process may
 *    have done it, or may still be doing it, and the request is never sent
 *    again from here. A line the process took no byte of goes to the next
 *    server.
 *    After each of the first RECONNECTS losses it connects again (starting a
 *    process if needed), sends the hello and the cached `initialize` and
 *    `notifications/initialized` lines, drops the answer to that `initialize`,
 *    and goes on. A connection that lasted STEADY_MS begins the count of
 *    losses again. The machine config is read once more before each of them:
 *    a switch that says off by now ends in step 5.
 *    A process that owes an answer and says nothing for ASK_MS is asked, below
 *    the JSON-RPC lines, whether it is there; one that says nothing for
 *    QUIET_SPANS times that counts as lost, and is not asked again: step 5.
 * 5. After the next loss, a silent process or a switch that says off, and when
 *    no shared process can be reached or one
 *    welcomes the session and does not answer the replayed `initialize`, it
 *    starts the Bun server of its own as a child, says so in one line on
 *    stderr, replays the same lines to it and stays with it: it never goes
 *    back to a shared process. That child is the command of step 3, the
 *    ordinary server of a session: it takes no lock, socket or module of the
 *    shared process. Its end ends the session with exit code 1.
 * 6. Ends when stdin ends: it half-closes the socket, copies what is still
 *    coming to stdout, and exits when the socket ends.
 *
 * What does not depend on the system lies in forward-core.h, which the
 * forwarder for Windows (o2b-forward-win.c) includes too. Standard C and POSIX
 * only; no library beyond the C library.
 */

#define _GNU_SOURCE
#ifdef __APPLE__
#include <dlfcn.h>
#endif
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/file.h>
#include <sys/ioctl.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#include "forward-core.h"

extern char **environ;

static const char *g_root;
static const char *g_bun;
static int g_argc;     /* words after "mcp" */
static char **g_argv;  /* argv pointing at "mcp" */
static char g_version[64];
static char g_sock[256], g_lock[256], g_log[256];
static char g_config_arg[4096];

/* ---------- small helpers ---------- */

static ms_t now_ms(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return (ms_t)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
}

static void sleep_ms(long ms) {
  struct timespec ts = {ms / 1000, (ms % 1000) * 1000000};
  while (nanosleep(&ts, &ts) != 0 && errno == EINTR) {
  }
}

static void note(const char *what) {
  /* One line on stderr, which the host keeps as the server's log. */
  fprintf(stderr, "o2b mcp: %s\n", what);
}

static int write_all(int fd, const char *buf, size_t len) {
  while (len > 0) {
    ssize_t n = write(fd, buf, len);
    if (n < 0) {
      if (errno == EINTR) continue;
      return -1;
    }
    buf += n;
    len -= (size_t)n;
  }
  return 0;
}

static int to_session(const char *data, size_t len) { return write_all(1, data, len); }

static void set_cloexec(int fd) { fcntl(fd, F_SETFD, FD_CLOEXEC); }

/*
 * Send to a shared process, which may stop reading at any moment: 0, or -1 when
 * it is gone or made no room by `deadline`. `sent` counts what it took.
 */
static int send_by(int s, const char *data, size_t len, size_t *sent, ms_t deadline) {
  while (*sent < len) {
    ssize_t n = send(s, data + *sent, len - *sent, MSG_DONTWAIT);
    if (n >= 0) {
      *sent += (size_t)n;
      continue;
    }
    if (errno == EINTR) continue;
    if (errno != EAGAIN && errno != EWOULDBLOCK) return -1;
    ms_t left = deadline - now_ms();
    if (left <= 0) {
      errno = ETIMEDOUT;
      return -1;
    }
    struct pollfd p = {s, POLLOUT, 0};
    poll(&p, 1, (int)left);
  }
  return 0;
}

/* ---------- what this process inherited ---------- */

/* The limits that end a program or fail its reads and writes. The soft limit of open files is
   left out: the runtime raises it itself. So are those of core dumps and locked memory. */
static int read_limits(void) {
  static const struct {
    const char *name;
    int which;
  } limits[] = {{"fsize", RLIMIT_FSIZE}, {"as", RLIMIT_AS},       {"data", RLIMIT_DATA},
                {"cpu", RLIMIT_CPU},     {"nproc", RLIMIT_NPROC}, {"stack", RLIMIT_STACK},
                {"nofile", RLIMIT_NOFILE}};
  buf_t text = {0};
  char one[64];
  int bad = 0, whole = 1;
  for (size_t i = 0; !bad && i < sizeof limits / sizeof *limits; i++) {
    struct rlimit l;
    whole = getrlimit(limits[i].which, &l) == 0;
    if (!whole) break;
    if (limits[i].which == RLIMIT_NOFILE) l.rlim_cur = l.rlim_max;
    snprintf(one, sizeof one, "%s%s=%llu/%llu", i ? " " : "", limits[i].name,
             (unsigned long long)l.rlim_cur, (unsigned long long)l.rlim_max);
    bad = buf_str(&text, one);
  }
  bad = bad || fact("limits", whole ? text.data : NULL);
  free(text.data);
  return bad;
}

static int by_gid(const void *a, const void *b) {
  const gid_t x = *(const gid_t *)a, y = *(const gid_t *)b;
  return x < y ? -1 : x > y;
}

/* The group of new files and the groups that open others, which a user may be given and taken
   while programs run. */
static int read_groups(void) {
  int n = getgroups(0, NULL);
  gid_t *all = n < 0 ? NULL : malloc(((size_t)n + 1) * sizeof *all);
  if (all) n = getgroups(n, all);
  if (!all || n < 0) {
    free(all);
    return fact("groups", NULL);
  }
  qsort(all, (size_t)n, sizeof *all, by_gid);
  buf_t text = {0};
  char one[24];
  snprintf(one, sizeof one, "%lu:", (unsigned long)getegid());
  int bad = buf_str(&text, one);
  for (int i = 0; !bad && i < n; i++) {
    if (i > 0 && all[i] == all[i - 1]) continue;
    snprintf(one, sizeof one, " %lu", (unsigned long)all[i]);
    bad = buf_str(&text, one);
  }
  bad = bad || fact("groups", text.data);
  free(text.data);
  free(all);
  return bad;
}

#ifdef __APPLE__

/* A sandbox names no profile a program could compare, so only its absence is a value. The
   system has no header for the question. */
static int read_confinement(void) {
  int (*check)(pid_t, const char *, int, ...) = NULL;
  *(void **)&check = dlsym(RTLD_DEFAULT, "sandbox_check");
  return fact("confinement", check && check(getpid(), NULL, 0) == 0 ? "none" : NULL);
}

static int read_kernel_facts(void) { return read_confinement(); }

#else

/* The start of a small file of /proc into `out`: its length, or -1. */
static ssize_t small_file(const char *path, char *out, size_t size) {
  int fd = open(path, O_RDONLY | O_CLOEXEC);
  if (fd < 0) return -1;
  ssize_t n = read(fd, out, size - 1);
  int err = errno;
  close(fd);
  errno = err;
  if (n >= 0) out[n] = 0;
  return n;
}

/* A namespace by its number. A kernel without one of a kind has no two of it. */
static int read_namespace(const char *name, const char *file) {
  char path[64], id[64];
  snprintf(path, sizeof path, "/proc/self/ns/%s", file);
  ssize_t n = readlink(path, id, sizeof id - 1);
  if (n > 0) {
    id[n] = 0;
    return fact(name, id);
  }
  return fact(name, errno == ENOENT && access("/proc/self/ns/mnt", F_OK) == 0 ? "none" : NULL);
}

/* The word after `name` on its line of /proc/self/status, or NULL. */
static const char *status_word(const char *status, const char *name, char out[32]) {
  const size_t n = strlen(name);
  for (const char *at = status; at; at = strchr(at, '\n')) {
    at += *at == '\n';
    if (strncmp(at, name, n) != 0 || at[n] != ':') continue;
    at += n + 1 + strspn(at + n + 1, " \t");
    const size_t len = strcspn(at, " \t\n");
    if (len == 0 || len >= 32) return NULL;
    memcpy(out, at, len);
    out[len] = 0;
    return out;
  }
  return NULL;
}

/*
 * What the kernel lets this process do. A system call filter does not say what
 * it lets through, and neither does a file system sandbox (Landlock), which any
 * process with NoNewPrivs may have: only the absence of both is a value.
 */
static int read_rights(void) {
  char status[8192], word[32];
  if (small_file("/proc/self/status", status, sizeof status) <= 0) status[0] = 0;
  static const char *const sets[] = {"CapPrm", "CapEff", "CapBnd", "CapAmb"};
  buf_t caps = {0};
  int bad = 0, whole = 1;
  for (int i = 0; !bad && i < 4; i++) {
    const char *set = status_word(status, sets[i], word);
    whole = whole && set;
    bad = buf_str(&caps, i ? " " : "") || buf_str(&caps, set ? set : "");
  }
  bad = bad || fact("capabilities", whole ? caps.data : NULL);
  free(caps.data);
  const char *kept = status_word(status, "NoNewPrivs", word);
  int free_ = kept && strcmp(kept, "0") == 0;
  const char *filter = status_word(status, "Seccomp", word);
  free_ = free_ && filter && strcmp(filter, "0") == 0;
  return bad || fact("rights", free_ ? "whole" : NULL) ? -1 : 0;
}

/* The label of the security module; every profile that confines nothing is one. */
static int read_confinement(void) {
  char label[4096];
  ssize_t n = small_file("/proc/self/attr/current", label, sizeof label);
  if (n < 0) return fact("confinement", errno == EINVAL || errno == ENOENT ? "none" : NULL);
  size_t len = strcspn(label, "\n");
  label[len] = 0;
  if (len == 0 || (size_t)n == sizeof label - 1) return fact("confinement", len ? NULL : "none");
  /* "a program (unconfined)" of AppArmor. */
  const char *mode = strrchr(label, '(');
  return fact("confinement", mode && strcmp(mode, "(unconfined)") == 0 ? "unconfined" : label);
}

static int read_kernel_facts(void) {
  return read_namespace("mount", "mnt") || read_namespace("network", "net") ||
                 read_namespace("user", "user") || read_namespace("process", "pid") ||
                 read_namespace("host", "uts") || read_namespace("time", "time") ||
                 read_rights() || read_confinement()
             ? -1
             : 0;
}

#endif

/*
 * Fill `g_inherited`: 0, or -1 without memory. A fact counts when another value
 * of it would change what a session reads, writes or reaches, or the files it
 * leaves. Left out: the control group, priorities and processors, which decide
 * how fast and not what; the keyring, which nothing here reads; the terminal,
 * the folder, the signals and the open files, which start_shared sets anew.
 */
static int read_inherited(void) {
  struct stat top;
  char text[64];
  const mode_t mask = umask(077);
  umask(mask);
  snprintf(text, sizeof text, "%04o", (unsigned)mask);
  int bad = fact("umask", text);
  const int seen = stat("/", &top) == 0;
  if (seen) {
    snprintf(text, sizeof text, "%llu:%llu", (unsigned long long)top.st_dev,
             (unsigned long long)top.st_ino);
  }
  return bad || fact("root", seen ? text : NULL) || read_groups() || read_limits() ||
                 read_kernel_facts() || buf_str(&g_inherited, "}")
             ? -1
             : 0;
}

/* ---------- the old path ---------- */

/* Bun reads .env, bunfig.toml, tsconfig.json and .npmrc from the folder it
   starts in, the project the host opened: an empty file stands in for each
   (the list of scripts/_bun-precheck.sh). Adds BUN_FLAGS words to `args` from
   index `i` on and returns the next index. */
#define BUN_FLAGS 4
static int add_bun_flags(char **args, int i) {
  args[i++] = "--no-install";
  args[i++] = "--config=/dev/null";
  args[i++] = "--env-file=/dev/null";
  args[i++] = "--tsconfig-override=/dev/null";
  return i;
}

/* Replace this program with the Bun server of its own. Never returns. */
static void run_own_server(const char *why) {
  if (why) {
    char line[512];
    snprintf(line, sizeof line, OWN_FROM_THE_START, why);
    note(line);
  }
  char entry[4096];
  snprintf(entry, sizeof entry, "%s/src/cli/main.ts", g_root);
  char **args = calloc((size_t)g_argc + 5 + BUN_FLAGS, sizeof *args);
  if (!args) _exit(127);
  int i = 0;
  args[i++] = (char *)g_bun;
  args[i++] = "run";
  i = add_bun_flags(args, i);
  args[i++] = entry;
  for (int k = 0; k <= g_argc; k++) args[i++] = g_argv[k]; /* "mcp" and its words */
  args[i] = NULL;
  execvp(g_bun, args);
  perror("o2b mcp: cannot run bun");
  _exit(127);
}

/* ---------- where the shared process lives ---------- */

static const char *env_or_empty(const char *name) {
  const char *v = getenv(name);
  return v ? v : "";
}

static int read_version(void) {
  char path[4096];
  snprintf(path, sizeof path, "%s/package.json", g_root);
  FILE *f = fopen(path, "r");
  if (!f) return -1;
  char text[8192];
  size_t n = fread(text, 1, sizeof text - 1, f);
  fclose(f);
  text[n] = 0;
  return version_in(text, g_version, sizeof g_version);
}

/* The --config value, made absolute against this folder (the server runs in /). */
static void find_config_arg(void) {
  const char *found = config_word(g_argc, g_argv);
  g_config_arg[0] = 0;
  if (!found) return;
  if (found[0] == '/') {
    snprintf(g_config_arg, sizeof g_config_arg, "%s", found);
    return;
  }
  char cwd[2048];
  if (getcwd(cwd, sizeof cwd)) snprintf(g_config_arg, sizeof g_config_arg, "%s/%s", cwd, found);
}

/* `s` without trailing slashes (one `/` stays), as `len`. */
static size_t trimmed_len(const char *s) {
  size_t n = strlen(s);
  while (n > 1 && s[n - 1] == '/') n--;
  return n;
}

/*
 * The machine config this launcher reads, by the plain rules the TypeScript
 * twin `configForKey` (src/core/serving/shared-socket.ts) states: --config, else
 * OPEN_SECOND_BRAIN_CONFIG (a leading ~/ against HOME), else
 * $XDG_CONFIG_HOME/open-second-brain/config.yaml, else
 * $HOME/.config/open-second-brain/config.yaml.
 */
static void config_for_key(char *out, size_t size) {
  if (g_config_arg[0]) {
    snprintf(out, size, "%s", g_config_arg);
    return;
  }
  const char *home = env_or_empty("HOME");
  int hl = (int)trimmed_len(home);
  if (!home[0]) hl = 0;
  const char *over = env_or_empty("OPEN_SECOND_BRAIN_CONFIG");
  if (over[0]) {
    if (strcmp(over, "~") == 0) snprintf(out, size, "%.*s", hl, home);
    else if (strncmp(over, "~/", 2) == 0) snprintf(out, size, "%.*s/%s", hl, home, over + 2);
    else snprintf(out, size, "%s", over);
    return;
  }
  const char *xdg = env_or_empty("XDG_CONFIG_HOME");
  if (xdg[0]) {
    char base[4096];
    if (strcmp(xdg, "~") == 0) snprintf(base, sizeof base, "%.*s", hl, home);
    else if (strncmp(xdg, "~/", 2) == 0) snprintf(base, sizeof base, "%.*s/%s", hl, home, xdg + 2);
    else snprintf(base, sizeof base, "%s", xdg);
    snprintf(out, size, "%.*s/open-second-brain/config.yaml", (int)trimmed_len(base), base);
    return;
  }
  snprintf(out, size, "%.*s/.config/open-second-brain/config.yaml", hl, home);
}

/* ---------- the switch ---------- */

/* Whether the machine config says `mcp_shared_server: off` (setting_word). A config that is
   there and cannot be read may say off. */
static int setting_is_off(void) {
  char path[4096];
  config_for_key(path, sizeof path);
  FILE *f = fopen(path, "r");
  if (!f) return errno != ENOENT;
  buf_t text = {0};
  char chunk[4096];
  size_t got;
  int broken = 0;
  while (!broken && (got = fread(chunk, 1, sizeof chunk, f)) > 0) broken = buf_add(&text, chunk, got);
  broken = broken || ferror(f);
  int word = broken ? -1 : setting_word(text.data, text.len);
  free(text.data);
  fclose(f);
  return broken || word == 0;
}

/* Whether the session shall not be shared: the launcher read the variable alone, and a host
   started from a desktop has none, so the machine config can still say off. */
static int switched_off(void) {
  const char *variable = env_or_empty("OPEN_SECOND_BRAIN_SHARED_SERVER");
  int word = on_off_word(variable, strlen(variable));
  return word == 0 || (word < 0 && setting_is_off());
}

/* 0 when the paths are set and the folder is this user's alone. */
static int derive_paths(int make_dir, const char **why) {
  char dir[200];
  const char *runtime = getenv("XDG_RUNTIME_DIR");
  if (runtime && runtime[0] == '/') {
    if (snprintf(dir, sizeof dir, "%.*s/open-second-brain", (int)trimmed_len(runtime), runtime) >=
        (int)sizeof dir) {
      *why = "the socket folder path is too long";
      return -1;
    }
  } else {
    const char *tmp = getenv("TMPDIR");
    if (!tmp || tmp[0] != '/') tmp = "/tmp";
    size_t tl = strlen(tmp);
    while (tl > 1 && tmp[tl - 1] == '/') tl--;
    if (snprintf(dir, sizeof dir, "%.*s/open-second-brain-%u", (int)tl, tmp, (unsigned)getuid()) >=
        (int)sizeof dir) {
      *why = "the socket folder path is too long";
      return -1;
    }
  }
  char config[4096];
  config_for_key(config, sizeof config);
  const uint64_t h = key_of(g_root, g_version, config, env_or_empty("HOME"));
  char stem[224];
  snprintf(stem, sizeof stem, "%s/s-%016llx", dir, (unsigned long long)h);
  snprintf(g_sock, sizeof g_sock, "%s.sock", stem);
  snprintf(g_lock, sizeof g_lock, "%s.start", stem);
  snprintf(g_log, sizeof g_log, "%s.log", stem);
  if (strlen(g_sock) >= sizeof(((struct sockaddr_un *)0)->sun_path)) {
    *why = "the socket path is too long";
    return -1;
  }
  if (!make_dir) return 0;
  if (mkdir(dir, 0700) != 0 && errno != EEXIST) {
    *why = "the socket folder cannot be made";
    return -1;
  }
  struct stat st;
  if (lstat(dir, &st) != 0 || !S_ISDIR(st.st_mode) || st.st_uid != getuid() ||
      (st.st_mode & 077) != 0) {
    *why = "the socket folder is not a folder only this user can enter";
    return -1;
  }
  return 0;
}

static int try_connect(void) {
  int s = socket(AF_UNIX, SOCK_STREAM, 0);
  if (s < 0) return -1;
  set_cloexec(s);
  struct sockaddr_un a;
  memset(&a, 0, sizeof a);
  a.sun_family = AF_UNIX;
  memcpy(a.sun_path, g_sock, strlen(g_sock));
  /* A process that takes nobody fills its queue: this one asks again instead of waiting in it.
     It stays so: not every system lets one send alone go without waiting. */
  fcntl(s, F_SETFL, fcntl(s, F_GETFL) | O_NONBLOCK);
  if (connect(s, (struct sockaddr *)&a, sizeof a) != 0) {
    close(s);
    return -1;
  }
  return s;
}

/* What the program in between tells of a process that a signal ended. */
#define BY_SIGNAL 255

/* The shared process itself: never returns. */
static void run_shared(void) {
  for (size_t k = 0; k < SESSION_ONLY_COUNT; k++) unsetenv(SESSION_ONLY_ENV[k]);
  char entry[4096];
  snprintf(entry, sizeof entry, "%s/src/cli/main.ts", g_root);
  char *args[14 + BUN_FLAGS];
  int i = 0;
  args[i++] = (char *)g_bun;
  args[i++] = "run";
  i = add_bun_flags(args, i);
  args[i++] = entry;
  args[i++] = "mcp";
  args[i++] = "shared";
  args[i++] = "serve";
  args[i++] = "--socket";
  args[i++] = g_sock;
  args[i++] = "--surroundings";
  args[i++] = g_inherited.data;
  if (g_config_arg[0]) {
    args[i++] = "--config";
    args[i++] = g_config_arg;
  }
  args[i] = NULL;
  /* The runtime's repeating heap timer off (SHARED_GC_TIMER_ENV in
     src/core/serving/shared-socket.ts): an idle shared process then barely wakes. */
  setenv("BUN_GC_TIMER_DISABLE", "1", 1);
  /* A host may block a signal, and that would last for every session. */
  sigset_t none;
  sigemptyset(&none);
  sigprocmask(SIG_SETMASK, &none, NULL);
  execvp(g_bun, args);
  _exit(127);
}

/*
 * One start of the shared process: the program in between, and this side of a
 * pair with it. The shared process must be nobody's child, since some hosts
 * end the children of a server, and only a parent learns how a process ended.
 * So a program in between is its parent while this one waits for an answer,
 * tells one byte when it ends, and is gone as soon as this side is closed.
 */
typedef struct {
  pid_t pid;
  int fd;
} start_t;

/* Start the shared process, detached; the caller holds the start lock. -1 when that failed. */
static int start_shared(start_t *st) {
  int sv[2];
  if (socketpair(AF_UNIX, SOCK_STREAM, 0, sv) != 0) return -1;
  set_cloexec(sv[0]);
  set_cloexec(sv[1]);
  st->pid = fork();
  if (st->pid != 0) {
    close(sv[1]);
    if (st->pid < 0) {
      close(sv[0]);
      return -1;
    }
    st->fd = sv[0];
    return 0;
  }
  setsid();
  if (chdir("/") != 0) _exit(1);
  int devnull = open("/dev/null", O_RDWR);
  /* Without it the server would keep the host's own input and output. */
  if (devnull < 0) _exit(1);
  struct stat info;
  /* Always to append: another process may write to the same log. */
  int trunc = stat(g_log, &info) == 0 && info.st_size > LOG_MAX_BYTES ? O_TRUNC : 0;
  int log = open(g_log, O_WRONLY | O_CREAT | O_APPEND | trunc, 0600);
  dup2(devnull, 0);
  dup2(devnull, 1);
  dup2(log >= 0 ? log : devnull, 2);
  /* The server keeps nothing of this session but its three standard
     descriptors: not those opened here, not one the host handed down. */
  long open_max = sysconf(_SC_OPEN_MAX);
  if (open_max < 0 || open_max > 65536) open_max = 65536;
  for (int fd = 3; fd < open_max; fd++)
    if (fd != sv[1]) close(fd);
  pid_t server = fork();
  if (server < 0) _exit(1);
  if (server == 0) run_shared();
  for (;;) {
    int status;
    pid_t gone = waitpid(server, &status, WNOHANG);
    if (gone == server) {
      unsigned char how = WIFEXITED(status) ? (unsigned char)WEXITSTATUS(status) : BY_SIGNAL;
      write_all(sv[1], (const char *)&how, 1);
      _exit(0);
    }
    /* The other side is closed: somebody answers, or the forwarder is gone. */
    struct pollfd p = {sv[1], POLLIN, 0};
    if (poll(&p, 1, 20) > 0) _exit(0);
  }
}

/* Let go of a start: the program in between ends, the shared process stays. */
static void start_left(start_t *st) {
  close(st->fd);
  while (waitpid(st->pid, NULL, 0) < 0 && errno == EINTR) {
  }
}

/* How the process of a start ended, or -1 while it runs. */
static int start_ended(const start_t *st) {
  struct pollfd p = {st->fd, POLLIN, 0};
  if (poll(&p, 1, 0) <= 0) return -1;
  unsigned char how;
  return read(st->fd, &how, 1) == 1 ? how : BY_SIGNAL;
}

/* The way to a shared process that welcomes the session: one time limit over every try. */
typedef struct {
  ms_t deadline;
  int broken; /* starts that ended in no orderly way */
} way_t;

static way_t way_begins(void) {
  way_t w = {now_ms() + ms_of(getenv("O2B_FORWARD_START_MS"), START_MOST_MS, START_MS), 0};
  return w;
}

/*
 * Start shared processes until one answers; the caller holds the start lock.
 * The connected socket, or -1.
 */
static int start_until_answered(way_t *w, const char **why) {
  start_t starts[STARTS];
  int running = 0;
  int s = -1;
  ms_t half = now_ms() + (w->deadline - now_ms()) / 2;
  *why = WHY_LATE;
  for (;;) {
    for (int i = 0; i < running;) {
      int how = start_ended(&starts[i]);
      if (how < 0) {
        i++;
        continue;
      }
      start_left(&starts[i]);
      starts[i] = starts[--running];
      if (how == CANNOT_SHARE) {
        *why = WHY_CANNOT_SHARE;
        goto out;
      }
      if (how != SERVED_ALREADY && how != NO_PLACE && ++w->broken >= 2) {
        *why = WHY_ENDED_TWICE;
        goto out;
      }
    }
    /* Looked at after the ends: one that ended because another serves is no reason to start. */
    if ((s = try_connect()) >= 0 || now_ms() >= w->deadline) goto out;
    if (running == 0 || (running < STARTS && now_ms() >= half)) {
      if (start_shared(&starts[running]) == 0) {
        running++;
      } else if (running == 0) { /* else the one that runs may still answer */
        *why = WHY_NOT_STARTED;
        goto out;
      }
    }
    sleep_ms(20);
  }
out:
  while (running > 0) start_left(&starts[--running]);
  return s;
}

/* A connected socket to the shared process, starting one when needed; -1 on failure. */
static int reach_shared(way_t *w, const char **why) {
  int s = try_connect();
  if (s >= 0) return s;
  int lk = open(g_lock, O_RDWR | O_CREAT, 0600);
  if (lk < 0) {
    *why = "the start lock cannot be opened";
    return -1;
  }
  set_cloexec(lk);
  while (flock(lk, LOCK_EX | LOCK_NB) != 0) {
    if (errno != EWOULDBLOCK && errno != EINTR) {
      close(lk);
      *why = "the start lock cannot be taken";
      return -1;
    }
    if (now_ms() > w->deadline) {
      close(lk);
      *why = WHY_LATE;
      return -1;
    }
    sleep_ms(10);
  }
  s = start_until_answered(w, why);
  close(lk); /* releases the start lock */
  return s;
}

/* ---------- the hello ---------- */

/* The hello line of this session into `out`, newline included: 0, or -1. */
static int build_hello(buf_t *out) {
  buf_t b = {0};
  char cwd[4096];
  if (!getcwd(cwd, sizeof cwd)) return -1;
  int bad = hello_begin(&b, g_version, g_root, g_argc, g_argv, cwd);
  for (char **e = environ; !bad && *e; e++) bad = hello_env(&b, *e);
  bad = bad || hello_inherited(&b) || buf_str(&b, "}\n");
  if (bad) {
    free(b.data);
    return -1;
  }
  *out = b;
  return 0;
}

/* Whether the error of a read says nothing about the peer, so that it is tried again. */
static int read_again(int err) { return err == EINTR || err == EAGAIN || err == EWOULDBLOCK; }

/* Whether the error of a read or a write says that the peer is gone. */
static int peer_gone(int err) { return err == EPIPE || err == ECONNRESET || err == ENOTCONN; }

/*
 * Read one line from `s` by `deadline`: 0 and the line, PEER_CLOSED when the peer
 * hung up before it, or -1. Bytes after it are kept in `rest`.
 */
static int read_line(int s, buf_t *line, buf_t *rest, ms_t deadline) {
  char chunk[READ_CHUNK_BYTES];
  for (;;) {
    int cut = cut_line(line, rest);
    if (cut != 0) return cut > 0 ? 0 : -1;
    if (line->len > LINE_MAX_BYTES) return -1;
    ms_t left = deadline - now_ms();
    if (left <= 0) return -1;
    struct pollfd p = {s, POLLIN, 0};
    int r = poll(&p, 1, (int)left);
    if (r < 0 && errno == EINTR) continue;
    if (r <= 0) return -1;
    ssize_t n = read(s, chunk, sizeof chunk);
    if (n < 0 && read_again(errno)) continue;
    if (n == 0 || (n < 0 && peer_gone(errno))) return PEER_CLOSED;
    if (n < 0) return -1;
    if (buf_add(line, chunk, (size_t)n)) return -1;
  }
}

/*
 * 0: welcomed (bytes after the reply in `rest`); 1: refused (message in
 * `why_buf`), or PEER_ENDING; PEER_CLOSED: the peer hung up without an answer; -1: broken.
 */
static int handshake(int s, const buf_t *hello, buf_t *rest, ms_t deadline, char *why_buf,
                     size_t why_len) {
  size_t sent = 0;
  errno = 0;
  if (send_by(s, hello->data, hello->len, &sent, deadline) != 0)
    return peer_gone(errno) ? PEER_CLOSED : -1;
  buf_t line = {0};
  int rc = read_line(s, &line, rest, deadline);
  if (rc != 0) {
    free(line.data);
    return rc;
  }
  int out = read_reply(line.data, why_buf, why_len);
  free(line.data);
  return out;
}

/*
 * A welcomed connection to the shared process (bytes after its reply in
 * `rest`), or -1 with the reason in `why_buf`. A peer that hangs up on the
 * hello is a process that is ending: the kernel closes the connections of a
 * killed process one by one, so its listening socket can take one more
 * connection after the session's own broke. That is no answer about the next
 * process, and neither is the refusal of one that says it is ending, so the
 * connection is tried again while the time of `way` lasts, and starts one when
 * nothing listens any more. Another refusal and a silent server are answers,
 * and are not asked again. A hello longer than the server reads is
 * never sent: every server would hang up on it, so no wait changes that.
 */
static int open_shared(way_t *way, buf_t *rest, char *why_buf, size_t why_len) {
  buf_t hello = {0};
  if (build_hello(&hello) != 0) {
    snprintf(why_buf, why_len, WHY_NO_HELLO);
    return -1;
  }
  int s = -1;
  if (hello.len > HELLO_MAX_BYTES) {
    snprintf(why_buf, why_len, WHY_LONG_HELLO);
    free(hello.data);
    return -1;
  }
  for (;;) {
    const char *why = NULL;
    s = reach_shared(way, &why);
    if (s < 0) {
      snprintf(why_buf, why_len, "%s", why);
      break;
    }
    int h = handshake(s, &hello, rest, way->deadline, why_buf, why_len);
    if (h == 0) break;
    close(s);
    s = -1;
    rest->len = 0; /* nothing a refusing peer sent reaches the next server */
    if ((h != PEER_CLOSED && h != PEER_ENDING) || now_ms() >= way->deadline) {
      if (h <= 0) snprintf(why_buf, why_len, WHY_NO_ANSWER);
      break;
    }
    sleep_ms(20);
  }
  free(hello.data);
  return s;
}

/* ---------- the copy ---------- */

static int from_server(const char *data, size_t n);

/* The server of this session's own, once it was started: the session stays with it. */
static pid_t g_own;

/* Start the Bun server of its own as a child on a socket pair; the pair's end, or -1. */
static int spawn_own_child(void) {
  int sv[2];
  if (socketpair(AF_UNIX, SOCK_STREAM, 0, sv) != 0) return -1;
  pid_t pid = fork();
  if (pid < 0) {
    close(sv[0]);
    close(sv[1]);
    return -1;
  }
  if (pid == 0) {
    dup2(sv[1], 0);
    dup2(sv[1], 1);
    close(sv[0]);
    close(sv[1]);
    run_own_server(NULL);
  }
  close(sv[1]);
  set_cloexec(sv[0]);
  g_own = pid;
  return sv[0];
}

/* Wait a moment for the child whose socket ended; one that lingers is left to init. */
static void reap_own(void) {
  for (int i = 0; i < 100 && waitpid(g_own, NULL, WNOHANG) == 0; i++) sleep_ms(10);
}

/* Whether the host closed our stdin and left nothing in it, nor in `g_up`. */
static int host_gone(void) {
  int unread = 0;
  return g_up.len == 0 && ioctl(0, FIONREAD, &unread) == 0 && unread == 0;
}

/*
 * Send the session's cached handshake to the shared process `s` and wait for
 * its answer, which from_server drops (`rest` came after the welcome): 0,
 * PEER_CLOSED when the peer hung up meanwhile, HOST_GONE when the host ended
 * the session meanwhile, or -1 when it stayed silent or broke.
 */
static int replay(int s, const buf_t *rest) {
  g_replaying = g_init.len > 0;
  ms_t deadline = now_ms() + REPLAY_REPLY_MS;
  size_t sent = 0;
  errno = 0;
  if (send_by(s, g_init.data, g_init.len, &sent, deadline) != 0)
    return peer_gone(errno) ? PEER_CLOSED : -1;
  if (rest->len && from_server(rest->data, rest->len) != 0) return HOST_GONE;
  char chunk[READ_CHUNK_BYTES];
  /* Stdin is asked for its end alone, its lines wait for the new server. */
  struct pollfd p[2] = {{s, POLLIN, 0}, {0, 0, 0}};
  while (g_replaying) {
    ms_t left = deadline - now_ms();
    if (left <= 0) return -1;
    int r = poll(p, 2, (int)left);
    if (r < 0 && errno == EINTR) continue;
    if (r <= 0) return -1;
    if (p[1].revents) {
      if ((p[1].revents & POLLHUP) && host_gone()) return HOST_GONE;
      p[1].fd = -1; /* closed with lines left to serve: not asked again */
    }
    if (!p[0].revents) continue;
    ssize_t n = read(s, chunk, sizeof chunk);
    if (n < 0 && read_again(errno)) continue;
    if (n == 0 || (n < 0 && peer_gone(errno))) return PEER_CLOSED;
    if (n < 0) return -1;
    if (from_server(chunk, (size_t)n) != 0) return HOST_GONE;
  }
  sent = 0;
  errno = 0;
  if (send_by(s, g_inited.data, g_inited.len, &sent, deadline) != 0)
    return peer_gone(errno) ? PEER_CLOSED : -1;
  return 0;
}

/*
 * Go on with a server of this session's own, for good: its socket, or -1. The
 * handshake is sent and not waited for. from_server drops its answer whenever
 * it comes, and the end of the child, a failed start included, shows on the
 * socket, so a slow start never ends the session.
 */
static int go_own(const char *why) {
  char line[640];
  snprintf(line, sizeof line, OWN_FROM_NOW_ON, why);
  note(line);
  int s = spawn_own_child();
  if (s < 0) return -1;
  g_replaying = g_init.len > 0;
  if (write_all(s, g_init.data, g_init.len) != 0 ||
      write_all(s, g_inited.data, g_inited.len) != 0) {
    shutdown(s, SHUT_WR); /* the read side shows the end */
  }
  return s;
}

/*
 * After the loss number `losses` of the shared process: a new upstream with the
 * handshake replayed; -1 when none could be made, HOST_GONE when the session
 * ended meanwhile. Up to RECONNECTS losses it is a shared process again. One
 * that hangs up between its welcome and its answer to the handshake is one that
 * is ending, as in open_shared: the next one is asked within the same time.
 * In every other case it is a server of the session's own, and so it is once
 * the switch says off: it is asked before each try.
 */
static int reconnect(int losses) {
  if (losses > RECONNECTS) return go_own(WHY_LOST_OFTEN);
  way_t way = way_begins();
  for (;;) {
    if (switched_off()) return go_own(WHY_SWITCHED_OFF);
    buf_t rest = {0};
    char why[512];
    int s = open_shared(&way, &rest, why, sizeof why);
    int rc = s < 0 ? -1 : replay(s, &rest);
    free(rest.data);
    if (s >= 0 && rc == 0) return s;
    g_replaying = 0;
    g_down.len = 0;
    if (s < 0) return go_own(why);
    close(s);
    if (rc == HOST_GONE) return rc;
    if (rc != PEER_CLOSED) return go_own(WHY_NO_REPLAY);
    sleep_ms(20);
    if (now_ms() >= way.deadline) return go_own(WHY_UNREACHED);
  }
}

/* What a send ends with when the server made no room for QUIET_SPANS spans. */
#define SILENT 2

/* The first `len` bytes of `g_up` to the server, as many as it takes into `sent`: 0, -1 when it
   is gone, or SILENT. A server of the session's own has all the time it wants. */
static int send_up(int s, size_t len, size_t *sent, ms_t ask) {
  for (int spans = 0; spans < QUIET_SPANS;) {
    const size_t before = *sent;
    if (send_by(s, g_up.data, len, sent, now_ms() + ask) == 0) return 0;
    if (errno != ETIMEDOUT) return -1;
    spans = g_own || *sent > before ? 0 : spans + 1;
  }
  return SILENT;
}

/*
 * Take what came from the session: send its whole lines to the server, noting
 * requests. When the server is gone or silent (as send_up), the lines it took
 * no byte of stay in `g_up` for the next one; a line it took a part of counts
 * as sent, so none is ever sent twice.
 */
static int from_session(int s, const char *data, size_t n, ms_t ask) {
  if (buf_add(&g_up, data, n)) return -1;
  size_t whole = g_up.len;
  while (whole > 0 && g_up.data[whole - 1] != '\n') whole--;
  size_t sent = 0;
  int rc = send_up(s, whole, &sent, ask);
  up_taken(sent);
  return rc;
}

static int copy_loop(int s) {
  char chunk[READ_CHUNK_BYTES];
  int stdin_open = 1;
  int losses = 0;
  ms_t since = now_ms();
  const ms_t steady = ms_of(getenv("O2B_FORWARD_STEADY_MS"), STEADY_MS, STEADY_MS);
  quiet_t quiet = {ms_of(getenv("O2B_FORWARD_ASK_MS"), ASK_MS, ASK_MS), 0, 0, 0};
  int silent = 0;
  for (;;) {
    /* An idle session waits without a clock. After the end of the input nothing can be asked. */
    const int owed = !g_own && stdin_open && g_pending_len > 0;
    if (!owed) quiet_ends(&quiet);
    struct pollfd p[2] = {{stdin_open ? 0 : -1, POLLIN, 0}, {s, POLLIN, 0}};
    int r = silent ? 0 : poll(p, 2, owed ? (int)quiet_left(&quiet, now_ms()) : -1);
    if (r < 0) {
      if (errno == EINTR) continue;
      return 1;
    }
    if (owed && !p[1].revents) {
      const int turn = quiet_turn(&quiet, now_ms());
      if (turn == QUIET_LOST) silent = 1;
      /* A socket without room says as much as no answer does. Between whole lines, always. */
      if (turn == QUIET_ASK)
        quiet.asked = send(s, ASK_LINE, sizeof ASK_LINE - 1, MSG_DONTWAIT) == sizeof ASK_LINE - 1;
    }
    if (p[1].revents || silent) {
      /* What came while it took nothing is read before it is given up. */
      ssize_t n = read(s, chunk, sizeof chunk);
      if (n < 0 && silent && errno != EINTR) n = 0;
      if (n < 0 && read_again(errno)) continue;
      if (n > 0) {
        quiet_ends(&quiet);
        if (from_server(chunk, (size_t)n) != 0) return 0; /* the host stopped reading */
      } else {
        close(s);
        if (g_own) reap_own();
        /* Half a line from the server is half an answer: dropped, its request answered below. */
        g_down.len = 0;
        g_replaying = 0;
        if (g_own || !stdin_open) note_rest();
        /* With the input closed this loss is the end, whoever served the session. */
        if (answer_pending(g_own || !stdin_open ? LOST_OWN : LOST_SHARED) != 0) return 0;
        if (!stdin_open) return 0; /* the session's end */
        if (g_own) {
          note(NOTE_OWN_ENDED);
          return 1;
        }
        if (now_ms() - since >= steady) losses = 0;
        /* A silent process keeps its place: another try would find it again. */
        s = silent ? go_own(WHY_SILENT) : reconnect(++losses);
        silent = 0;
        quiet_ends(&quiet); /* that silence says nothing about the next server */
        since = now_ms();
        if (s == HOST_GONE) return 0;
        if (s < 0) {
          note_rest();
          answer_pending(LOST_OWN);
          note(NOTE_OWN_NOT_STARTED);
          return 1;
        }
        /* The lines the lost server took nothing of. */
        const int sent = from_session(s, "", 0, quiet.ask);
        silent = sent == SILENT;
        if (sent == -1) shutdown(s, SHUT_WR);
        continue;
      }
    }
    if (stdin_open && p[0].revents) {
      ssize_t n = read(0, chunk, sizeof chunk);
      if (n < 0 && errno == EINTR) continue;
      if (n > 0) {
        const int sent = from_session(s, chunk, (size_t)n, quiet.ask);
        silent = sent == SILENT;
        /* the read side shows the break on the next turn */
        if (sent == -1) shutdown(s, SHUT_WR);
      } else {
        stdin_open = 0;
        size_t sent = 0;
        const int last = g_up.len ? send_up(s, g_up.len, &sent, quiet.ask) : 0;
        if (last != -1) note_rest();
        silent = last == SILENT;
        shutdown(s, SHUT_WR);
      }
    }
  }
}

int main(int argc, char **argv) {
  signal(SIGPIPE, SIG_IGN);
  /* A host that ignores the end of its children hands that down, and the end of a start
     would then never be told. */
  signal(SIGCHLD, SIG_DFL);
  if (argc == 2 && strcmp(argv[1], "--surroundings") == 0) {
    if (read_inherited() != 0) return 1;
    printf("%s\n", g_inherited.data);
    return 0;
  }
  int print_only = argc > 1 && strcmp(argv[1], "--print-socket") == 0;
  int base = print_only ? 2 : 1;
  if (argc < base + 3 || strcmp(argv[base + 2], "mcp") != 0) {
    fprintf(stderr, USAGE_TEXT "\n");
    return 2;
  }
  g_root = argv[base];
  g_bun = argv[base + 1];
  g_argv = argv + base + 2;
  g_argc = argc - (base + 3);
  if (read_version() != 0) run_own_server(WHY_NO_VERSION);
  find_config_arg();
  const char *why = NULL;
  if (print_only) {
    if (derive_paths(0, &why) != 0) {
      fprintf(stderr, "%s\n", why);
      return 1;
    }
    printf("%s\n", g_sock);
    return 0;
  }
  if (switched_off()) run_own_server(NULL);
  /* The shared process would refuse such a session (it never holds a
     session's secret): it runs as a process of its own, starting nothing. */
  const char *passphrase = getenv("OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE");
  if (passphrase && passphrase[0]) run_own_server(WHY_PASSPHRASE);
  char refusal[512];
  if (read_inherited() != 0) run_own_server(WHY_NO_HELLO);
  if (g_unread) {
    snprintf(refusal, sizeof refusal, WHY_APART, g_unread);
    run_own_server(refusal);
  }
  if (derive_paths(1, &why) != 0) run_own_server(why);
  buf_t rest = {0};
  way_t way = way_begins();
  int s = open_shared(&way, &rest, refusal, sizeof refusal);
  if (s < 0) run_own_server(refusal);
  if (rest.len && from_server(rest.data, rest.len) != 0) return 0;
  free(rest.data);
  return copy_loop(s);
}
