/*
 * o2b-forward: the stdio forwarder of the shared MCP process.
 *
 * `scripts/o2b mcp ...` runs this program instead of a Bun server of its own
 * when OPEN_SECOND_BRAIN_SHARED_SERVER=on and the binary for the platform
 * exists. It connects the session's stdin and stdout to the shared process's
 * Unix socket and copies bytes both ways; it holds no MCP state but the
 * session's handshake lines, which it replays to the next server after a loss.
 *
 *   o2b-forward <code-root> <bun> mcp [argv...]
 *   o2b-forward --print-socket <code-root> <bun> mcp [argv...]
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
 * 2. Connects. When nothing answers, it takes the start lock beside the
 *    socket (flock), connects once more, and otherwise starts
 *    `<bun> run <root>/src/cli/main.ts mcp shared serve --socket <path>`
 *    detached (own session, folder /, stdin and stdout /dev/null, stderr to
 *    the log beside the socket), waiting at most O2B_FORWARD_START_MS
 *    milliseconds (default 5000) for it to answer.
 * 3. Sends the hello (protocol, version, root, argv, folder, environment) and
 *    reads one line back. A welcome starts the copy; a refusal, like every
 *    failure before the first byte of stdin is read, replaces this program
 *    with `<bun> run <root>/src/cli/main.ts mcp [argv...]`, the path a
 *    session took before the shared process existed.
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
 *    and goes on.
 * 5. After the next loss, and when no shared process can be reached or one
 *    welcomes the session and does not answer the replayed `initialize`, it
 *    starts the Bun server of its own as a child, says so in one line on
 *    stderr, replays the same lines to it and stays with it: it never goes
 *    back to a shared process. That child is the command of step 3, the
 *    ordinary server of a session: it takes no lock, socket or module of the
 *    shared process. Its end ends the session with exit code 1.
 * 6. Ends when stdin ends: it half-closes the socket, copies what is still
 *    coming to stdout, and exits when the socket ends.
 *
 * Standard C and POSIX only; no library beyond the C library.
 */

#define _GNU_SOURCE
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
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/types.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

extern char **environ;

#define PROTOCOL 1
#define LINE_MAX_BYTES (1024 * 1024)
/* The longest hello the server reads (SHARED_HELLO_MAX_BYTES in
   src/core/serving/shared/protocol.ts; a test holds the two equal). */
#define HELLO_MAX_BYTES (1024 * 1024)
#define HELLO_REPLY_MS 10000
/* How long a shared process may take to answer the replayed `initialize`. */
#define REPLAY_REPLY_MS 30000
/* The losses of the shared process after which a session connects to it again;
   after the next one it goes on with a server of its own (reconnect). */
#define RECONNECTS 3

/*
 * Variables that name one session, its agent or its secret, never the shared
 * process (SHARED_SESSION_ONLY_ENV in src/core/runtime/connection-context.ts; a test holds
 * the two lists equal): removed from the environment the shared process starts
 * with, so the first session's identity is not the process's own.
 */
static const char *const SESSION_ONLY_ENV[] = {
    "OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE",
    "OPEN_SECOND_BRAIN_SESSION_ID",
    "CLAUDE_CODE_SESSION_ID",
    "OPEN_SECOND_BRAIN_SESSION_ROLE",
    "OPEN_SECOND_BRAIN_LANE_ID",
    "OPEN_SECOND_BRAIN_WORK_ID",
    "VAULT_AGENT_NAME",
};

static const char *g_root;
static const char *g_bun;
static int g_argc;     /* words after "mcp" */
static char **g_argv;  /* argv pointing at "mcp" */
static char g_version[64];
static char g_sock[256], g_lock[256], g_log[256];
static char g_config_arg[4096];

/* ---------- small helpers ---------- */

static long now_ms(void) {
  struct timespec ts;
  clock_gettime(CLOCK_MONOTONIC, &ts);
  return (long)ts.tv_sec * 1000 + ts.tv_nsec / 1000000;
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

static void set_cloexec(int fd) { fcntl(fd, F_SETFD, FD_CLOEXEC); }

/* A growable byte buffer. */
typedef struct {
  char *data;
  size_t len, cap;
} buf_t;

static int buf_add(buf_t *b, const char *s, size_t n) {
  if (b->len + n + 1 > b->cap) {
    size_t cap = b->cap ? b->cap : 4096;
    while (cap < b->len + n + 1) cap *= 2;
    char *d = realloc(b->data, cap);
    if (!d) return -1;
    b->data = d;
    b->cap = cap;
  }
  memcpy(b->data + b->len, s, n);
  b->len += n;
  b->data[b->len] = 0;
  return 0;
}

static int buf_str(buf_t *b, const char *s) { return buf_add(b, s, strlen(s)); }

/* Append `s` as a JSON string literal. */
static int buf_json(buf_t *b, const char *s) {
  if (buf_str(b, "\"")) return -1;
  for (const unsigned char *p = (const unsigned char *)s; *p; p++) {
    char esc[8];
    if (*p == '"' || *p == '\\') {
      esc[0] = '\\';
      esc[1] = (char)*p;
      if (buf_add(b, esc, 2)) return -1;
    } else if (*p < 0x20) {
      snprintf(esc, sizeof esc, "\\u%04x", *p);
      if (buf_str(b, esc)) return -1;
    } else if (buf_add(b, (const char *)p, 1)) {
      return -1;
    }
  }
  return buf_str(b, "\"");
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
    snprintf(line, sizeof line, "%s; running this session as a process of its own", why);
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

static uint64_t fnv_add(uint64_t h, const char *s, int nul) {
  for (const unsigned char *p = (const unsigned char *)s; *p; p++) {
    h ^= *p;
    h *= 0x100000001b3ULL;
  }
  if (nul) h *= 0x100000001b3ULL; /* the NUL byte: h ^= 0 then multiply */
  return h;
}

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
  char *p = strstr(text, "\"version\"");
  if (!p) return -1;
  p = strchr(p + 9, '"');
  if (!p) return -1;
  char *q = strchr(++p, '"');
  if (!q || (size_t)(q - p) >= sizeof g_version) return -1;
  memcpy(g_version, p, (size_t)(q - p));
  g_version[q - p] = 0;
  return 0;
}

/* The --config value, made absolute against this folder (the server runs in /). */
static void find_config_arg(void) {
  const char *found = NULL;
  for (int i = 1; i <= g_argc; i++) {
    const char *w = g_argv[i];
    if (strcmp(w, "--config") == 0 && i + 1 <= g_argc) {
      found = g_argv[i + 1];
      i++;
    } else if (strncmp(w, "--config=", 9) == 0) {
      found = w + 9;
    }
  }
  g_config_arg[0] = 0;
  if (!found || !found[0]) return;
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
  uint64_t h = 0xcbf29ce484222325ULL;
  h = fnv_add(h, g_root, 1);
  h = fnv_add(h, g_version, 1);
  h = fnv_add(h, config, 1);
  h = fnv_add(h, env_or_empty("HOME"), 0);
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
  if (connect(s, (struct sockaddr *)&a, sizeof a) != 0) {
    close(s);
    return -1;
  }
  return s;
}

/* Start the shared process, detached; the caller holds the start lock. */
static void start_shared(void) {
  pid_t pid = fork();
  if (pid < 0) return;
  if (pid > 0) {
    int status;
    waitpid(pid, &status, 0); /* the middle child exits at once */
    return;
  }
  setsid();
  if (fork() != 0) _exit(0); /* the server is nobody's child */
  if (chdir("/") != 0) _exit(1);
  int devnull = open("/dev/null", O_RDWR);
  struct stat st;
  int trunc = (stat(g_log, &st) == 0 && st.st_size > 4 * 1024 * 1024) ? O_TRUNC : O_APPEND;
  int log = open(g_log, O_WRONLY | O_CREAT | trunc, 0600);
  if (devnull >= 0) {
    dup2(devnull, 0);
    dup2(devnull, 1);
  }
  if (log >= 0) dup2(log, 2);
  else if (devnull >= 0) dup2(devnull, 2);
  /* The server keeps nothing of this session but its three standard
     descriptors: not the two opened here, not one the host handed down. */
  long open_max = sysconf(_SC_OPEN_MAX);
  if (open_max < 0 || open_max > 65536) open_max = 65536;
  for (int fd = 3; fd < open_max; fd++) close(fd);
  for (size_t k = 0; k < sizeof SESSION_ONLY_ENV / sizeof *SESSION_ONLY_ENV; k++)
    unsetenv(SESSION_ONLY_ENV[k]);
  char entry[4096];
  snprintf(entry, sizeof entry, "%s/src/cli/main.ts", g_root);
  char *args[12 + BUN_FLAGS];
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
  if (g_config_arg[0]) {
    args[i++] = "--config";
    args[i++] = g_config_arg;
  }
  args[i] = NULL;
  /* The runtime's repeating heap timer off (SHARED_GC_TIMER_ENV in
     src/core/serving/shared-socket.ts): an idle shared process then barely wakes. */
  setenv("BUN_GC_TIMER_DISABLE", "1", 1);
  execvp(g_bun, args);
  _exit(127);
}

static long start_budget_ms(void) {
  const char *v = getenv("O2B_FORWARD_START_MS");
  long ms = v ? strtol(v, NULL, 10) : 0;
  return ms > 0 && ms <= 60000 ? ms : 5000;
}

/* A connected socket to the shared process, starting one when needed; -1 on failure. */
static int reach_shared(const char **why) {
  int s = try_connect();
  if (s >= 0) return s;
  int lk = open(g_lock, O_RDWR | O_CREAT, 0600);
  if (lk < 0) {
    *why = "the start lock cannot be opened";
    return -1;
  }
  set_cloexec(lk);
  long deadline = now_ms() + start_budget_ms();
  while (flock(lk, LOCK_EX | LOCK_NB) != 0) {
    if (errno != EWOULDBLOCK && errno != EINTR) {
      close(lk);
      *why = "the start lock cannot be taken";
      return -1;
    }
    if (now_ms() > deadline) {
      close(lk);
      *why = "the shared server did not start in time";
      return -1;
    }
    sleep_ms(10);
  }
  s = try_connect();
  if (s < 0) {
    start_shared();
    while ((s = try_connect()) < 0 && now_ms() < deadline) sleep_ms(20);
  }
  close(lk); /* releases the start lock */
  if (s < 0) *why = "the shared server did not start in time";
  return s;
}

/* ---------- the hello ---------- */

/* The hello line of this session into `out`, newline included: 0, or -1. */
static int build_hello(buf_t *out) {
  buf_t b = {0};
  char cwd[4096];
  if (!getcwd(cwd, sizeof cwd)) return -1;
  char num[32];
  snprintf(num, sizeof num, "%d", PROTOCOL);
  int bad = buf_str(&b, "{\"o2b_hello\":1,\"protocol\":") || buf_str(&b, num) ||
            buf_str(&b, ",\"version\":") || buf_json(&b, g_version) ||
            buf_str(&b, ",\"root\":") || buf_json(&b, g_root) || buf_str(&b, ",\"argv\":[");
  for (int i = 1; !bad && i <= g_argc; i++) {
    bad = (i > 1 && buf_str(&b, ",")) || buf_json(&b, g_argv[i]);
  }
  bad = bad || buf_str(&b, "],\"cwd\":") || buf_json(&b, cwd) || buf_str(&b, ",\"env\":{");
  int first = 1;
  for (char **e = environ; !bad && *e; e++) {
    char *eq = strchr(*e, '=');
    if (!eq || eq == *e) continue;
    char *name = strndup(*e, (size_t)(eq - *e));
    if (!name) {
      bad = 1;
      break;
    }
    bad = (!first && buf_str(&b, ",")) || buf_json(&b, name) || buf_str(&b, ":") ||
          buf_json(&b, eq + 1);
    free(name);
    first = 0;
  }
  bad = bad || buf_str(&b, "}}\n");
  if (bad) {
    free(b.data);
    return -1;
  }
  *out = b;
  return 0;
}

/* What a wait for a line ends with besides 0 and -1: the peer hung up first. */
#define PEER_CLOSED (-2)
/* What a replay ends with besides those: the host ended the session meanwhile. */
#define HOST_GONE (-3)

/* Whether the error of a read or a write says that the peer is gone. */
static int peer_gone(int err) { return err == EPIPE || err == ECONNRESET || err == ENOTCONN; }

/*
 * Read one line from `s` within `ms`: 0 and the line, PEER_CLOSED when the peer
 * hung up before it, or -1. Bytes after it are kept in `rest`.
 */
static int read_line(int s, buf_t *line, buf_t *rest, long ms) {
  long deadline = now_ms() + ms;
  char chunk[65536];
  for (;;) {
    char *nl = line->len ? memchr(line->data, '\n', line->len) : NULL;
    if (nl) {
      size_t keep = (size_t)(nl - line->data);
      if (buf_add(rest, nl + 1, line->len - keep - 1)) return -1;
      line->len = keep;
      line->data[keep] = 0;
      return 0;
    }
    if (line->len > LINE_MAX_BYTES) return -1;
    long left = deadline - now_ms();
    if (left <= 0) return -1;
    struct pollfd p = {s, POLLIN, 0};
    int r = poll(&p, 1, (int)left);
    if (r < 0 && errno == EINTR) continue;
    if (r <= 0) return -1;
    ssize_t n = read(s, chunk, sizeof chunk);
    if (n < 0 && errno == EINTR) continue;
    if (n == 0 || (n < 0 && peer_gone(errno))) return PEER_CLOSED;
    if (n < 0) return -1;
    if (buf_add(line, chunk, (size_t)n)) return -1;
  }
}

/*
 * 0: welcomed (bytes after the reply in `rest`); 1: refused (message in
 * `why_buf`); PEER_CLOSED: the peer hung up without an answer; -1: broken.
 */
static int handshake(int s, const buf_t *hello, buf_t *rest, char *why_buf, size_t why_len) {
  errno = 0;
  if (write_all(s, hello->data, hello->len) != 0) return peer_gone(errno) ? PEER_CLOSED : -1;
  buf_t line = {0};
  int rc = read_line(s, &line, rest, HELLO_REPLY_MS);
  if (rc != 0) {
    free(line.data);
    return rc;
  }
  int out;
  if (strstr(line.data, "\"o2b_welcome\"")) {
    out = 0;
  } else {
    snprintf(why_buf, why_len, "the shared server refused this session: %.400s", line.data);
    out = 1;
  }
  free(line.data);
  return out;
}

/*
 * A welcomed connection to the shared process (bytes after its reply in
 * `rest`), or -1 with the reason in `why_buf`. A peer that hangs up on the
 * hello is a process that is ending: the kernel closes the connections of a
 * killed process one by one, so its listening socket can take one more
 * connection after the session's own broke. That is no answer about the next
 * process, so the connection is tried again within the start budget, and
 * starts one when nothing listens any more. A refusal and a silent server are
 * answers, and are not asked again. A hello longer than the server reads is
 * never sent: every server would hang up on it, so no wait changes that.
 */
static int open_shared(buf_t *rest, char *why_buf, size_t why_len) {
  long deadline = now_ms() + start_budget_ms();
  buf_t hello = {0};
  if (build_hello(&hello) != 0) {
    snprintf(why_buf, why_len, "the hello of this session cannot be written");
    return -1;
  }
  int s = -1;
  if (hello.len > HELLO_MAX_BYTES) {
    snprintf(why_buf, why_len,
             "the environment of this session is larger than the shared server reads");
    free(hello.data);
    return -1;
  }
  for (;;) {
    const char *why = NULL;
    s = reach_shared(&why);
    if (s < 0) {
      snprintf(why_buf, why_len, "%s", why);
      break;
    }
    int h = handshake(s, &hello, rest, why_buf, why_len);
    if (h == 0) break;
    close(s);
    s = -1;
    rest->len = 0; /* nothing a refusing peer sent reaches the next server */
    if (h != PEER_CLOSED || now_ms() >= deadline) {
      if (h <= 0) snprintf(why_buf, why_len, "the shared server did not answer the hello");
      break;
    }
    sleep_ms(20);
  }
  free(hello.data);
  return s;
}

/* ---------- the copy ---------- */

/*
 * The top level of one JSON-RPC line: the raw text of its "id" value (a
 * number or a closed string, as written) and of its "method" value (a closed
 * string). Nested objects, arrays and strings are skipped, so an "id" or a
 * "method" inside "params" is never taken for the message's own. -1 when the
 * line is not an object or a string in it never closes; an id that is neither
 * a closed string nor a number token is not taken.
 */
typedef struct {
  const char *id;
  size_t id_len;
  const char *method; /* the string literal, quotes included */
  size_t method_len;
} frame_t;

/* l[i] is an opening quote: the index after its closing one, or 0 when it never closes. */
static size_t skip_string(const char *l, size_t i, size_t len) {
  for (i++; i < len; i++) {
    if (l[i] == '\\') i++;
    else if (l[i] == '"') return i + 1;
  }
  return 0;
}

static int number_char(char c) {
  return (c >= '0' && c <= '9') || c == '-' || c == '+' || c == '.' || c == 'e' || c == 'E';
}

static int scan_frame(const char *l, size_t len, frame_t *f) {
  f->id = NULL;
  f->id_len = 0;
  f->method = NULL;
  f->method_len = 0;
  if (memchr(l, 0, len)) return -1; /* a NUL is no JSON */
  size_t i = 0;
  while (i < len && (l[i] == ' ' || l[i] == '\t' || l[i] == '\r')) i++;
  if (i >= len || l[i] != '{') return -1;
  i++;
  int depth = 1;
  int expect_key = 1;
  const char *key = NULL;
  size_t key_len = 0;
  while (i < len && depth > 0) {
    char c = l[i];
    if (c == '"') {
      size_t end = skip_string(l, i, len);
      if (end == 0) return -1;
      if (depth == 1 && expect_key) {
        key = l + i + 1;
        key_len = end - i - 2;
      } else if (depth == 1 && key && key_len == 2 && memcmp(key, "id", 2) == 0) {
        f->id = l + i;
        f->id_len = end - i;
      } else if (depth == 1 && key && key_len == 6 && memcmp(key, "method", 6) == 0) {
        f->method = l + i;
        f->method_len = end - i;
      }
      i = end;
      continue;
    }
    if (c == '{' || c == '[') {
      depth++;
    } else if (c == '}' || c == ']') {
      depth--;
    } else if (depth == 1 && c == ':') {
      expect_key = 0;
    } else if (depth == 1 && c == ',') {
      expect_key = 1;
      key = NULL;
    } else if (depth == 1 && !expect_key && key && key_len == 2 && memcmp(key, "id", 2) == 0 &&
               number_char(c)) {
      size_t start = i;
      while (i < len && number_char(l[i])) i++;
      f->id = l + start;
      f->id_len = i - start;
      continue;
    }
    i++;
  }
  return depth == 0 ? 0 : -1;
}

/* Whether a frame's method is `name`. */
static int method_is(const frame_t *f, const char *name) {
  size_t n = strlen(name);
  return f->method && f->method_len == n + 2 && memcmp(f->method + 1, name, n) == 0;
}

/* The ids of requests the session sent that the server has not answered yet. */
static char **g_pending;
static size_t g_pending_len, g_pending_cap;

static void pending_add(const char *id, size_t len) {
  if (g_pending_len == g_pending_cap) {
    size_t cap = g_pending_cap ? g_pending_cap * 2 : 16;
    char **d = realloc(g_pending, cap * sizeof *d);
    if (!d) return;
    g_pending = d;
    g_pending_cap = cap;
  }
  char *copy = strndup(id, len);
  if (copy) g_pending[g_pending_len++] = copy;
}

static void pending_remove(const char *id, size_t len) {
  for (size_t i = 0; i < g_pending_len; i++) {
    if (strlen(g_pending[i]) == len && memcmp(g_pending[i], id, len) == 0) {
      free(g_pending[i]);
      g_pending[i] = g_pending[--g_pending_len];
      return;
    }
  }
}

/* A line the session sent: a request (an id and a method) is in flight until answered. */
static void note_outgoing(const char *line, size_t len) {
  frame_t f;
  if (scan_frame(line, len, &f) == 0 && f.id && f.method) pending_add(f.id, f.id_len);
}

/* A line the server sent: an answer (an id, no method) ends that request. */
static void note_incoming(const char *line, size_t len) {
  frame_t f;
  if (scan_frame(line, len, &f) == 0 && f.id && !f.method) pending_remove(f.id, f.id_len);
}

/* What the session reads for a request in flight at a loss. Neither text says
   that nothing was done: the lost server may have done it, or still do it. */
static const char LOST_SHARED[] =
    "the shared MCP server stopped while this request ran; the session continues on a new "
    "server. The request may have been carried out, in full or in part: check its effect "
    "before you send it again";
static const char LOST_OWN[] =
    "the MCP server of this session stopped while this request ran, and the session ends. The "
    "request may have been carried out, in full or in part: check its effect before you send it "
    "again in a new session";

/* Answer every request in flight with an error: the server that held it is gone. */
static int answer_pending(const char *message) {
  int rc = 0;
  for (size_t i = 0; i < g_pending_len; i++) {
    buf_t b = {0};
    if (buf_str(&b, "{\"jsonrpc\":\"2.0\",\"id\":") == 0 && buf_str(&b, g_pending[i]) == 0 &&
        buf_str(&b, ",\"error\":{\"code\":-32603,\"message\":") == 0 &&
        buf_json(&b, message) == 0 && buf_str(&b, "}}\n") == 0) {
      if (write_all(1, b.data, b.len) != 0) rc = -1;
    }
    free(b.data);
    free(g_pending[i]);
  }
  g_pending_len = 0;
  return rc;
}

static buf_t g_init, g_inited; /* cached handshake lines, newline included */

/* Look at whole lines of stdin as they pass, to cache the handshake. */
static buf_t g_inbuf;
static void watch_stdin(const char *data, size_t n) {
  if (g_init.len && g_inited.len) return;
  buf_add(&g_inbuf, data, n);
  char *start = g_inbuf.data;
  char *end = g_inbuf.data + g_inbuf.len;
  char *nl;
  while ((nl = memchr(start, '\n', (size_t)(end - start))) != NULL) {
    size_t len = (size_t)(nl - start) + 1;
    frame_t f;
    if (scan_frame(start, len - 1, &f) == 0) {
      if (!g_init.len && f.id && method_is(&f, "initialize")) buf_add(&g_init, start, len);
      else if (!g_inited.len && method_is(&f, "notifications/initialized"))
        buf_add(&g_inited, start, len);
    }
    start = nl + 1;
  }
  size_t left = (size_t)(end - start);
  memmove(g_inbuf.data, start, left);
  g_inbuf.len = left;
  if (g_inbuf.len > LINE_MAX_BYTES) g_inbuf.len = 0; /* a giant line is never a handshake */
}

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

/*
 * Set while the answer to a replayed `initialize` is awaited: from_server drops
 * that one line, which the session read when it opened.
 */
static int g_replaying;

/* Bytes of each direction since its last whole line, and whole lines no server took. */
static buf_t g_up, g_down;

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
  errno = 0;
  if (write_all(s, g_init.data, g_init.len) != 0) return peer_gone(errno) ? PEER_CLOSED : -1;
  if (rest->len && from_server(rest->data, rest->len) != 0) return HOST_GONE;
  long deadline = now_ms() + REPLAY_REPLY_MS;
  char chunk[65536];
  /* Stdin is asked for its end alone, its lines wait for the new server. */
  struct pollfd p[2] = {{s, POLLIN, 0}, {0, 0, 0}};
  while (g_replaying) {
    long left = deadline - now_ms();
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
    if (n < 0 && errno == EINTR) continue;
    if (n == 0 || (n < 0 && peer_gone(errno))) return PEER_CLOSED;
    if (n < 0) return -1;
    if (from_server(chunk, (size_t)n) != 0) return HOST_GONE;
  }
  errno = 0;
  if (write_all(s, g_inited.data, g_inited.len) != 0) return peer_gone(errno) ? PEER_CLOSED : -1;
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
  snprintf(line, sizeof line, "%s; continuing with a server of this session's own", why);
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
 * is ending, as in open_shared: the next one is asked within the start budget.
 * In every other case it is a server of the session's own.
 */
static int reconnect(int losses) {
  if (losses > RECONNECTS) return go_own("the shared server was lost too often");
  long deadline = now_ms() + start_budget_ms();
  for (;;) {
    buf_t rest = {0};
    char why[512];
    int s = open_shared(&rest, why, sizeof why);
    int rc = s < 0 ? -1 : replay(s, &rest);
    free(rest.data);
    if (s >= 0 && rc == 0) return s;
    g_replaying = 0;
    g_down.len = 0;
    if (s < 0) return go_own(why);
    close(s);
    if (rc == HOST_GONE) return rc;
    if (rc != PEER_CLOSED) return go_own("the shared server does not answer the handshake");
    sleep_ms(20);
    if (now_ms() >= deadline) return go_own("the shared server cannot be reached");
  }
}

/*
 * Whether a line of the server is an answer (an id, no method). The first one
 * after a replay is that of the `initialize`: every server answers it before
 * what follows, and ids are not compared, since a server may write one another
 * way than the session did.
 */
static int is_answer(const char *line, size_t len) {
  frame_t f;
  return scan_frame(line, len, &f) == 0 && f.id && !f.method;
}

/* Take what came from the server: write its whole lines to the session, noting answers. */
static int from_server(const char *data, size_t n) {
  if (buf_add(&g_down, data, n)) return -1;
  char *start = g_down.data;
  char *end = g_down.data + g_down.len;
  char *nl;
  char *done = start; /* written to the session, or dropped, up to here */
  int rc = 0;
  while ((nl = memchr(start, '\n', (size_t)(end - start))) != NULL) {
    if (g_replaying && is_answer(start, (size_t)(nl - start))) {
      g_replaying = 0;
      if (start > done) rc = write_all(1, done, (size_t)(start - done));
      done = nl + 1;
      if (rc != 0) break;
    } else {
      note_incoming(start, (size_t)(nl - start));
    }
    start = nl + 1;
  }
  if (rc == 0 && start > done) rc = write_all(1, done, (size_t)(start - done));
  size_t left = (size_t)(end - start);
  memmove(g_down.data, start, left);
  g_down.len = left;
  return rc;
}

/*
 * Take what came from the session: send its whole lines to the server, noting
 * requests. When the server is gone (-1), the lines it took no byte of stay in
 * `g_up` for the next one; a line it took a part of counts as sent, so none is
 * ever sent twice.
 */
static int from_session(int s, const char *data, size_t n) {
  if (buf_add(&g_up, data, n)) return -1;
  size_t whole = g_up.len;
  while (whole > 0 && g_up.data[whole - 1] != '\n') whole--;
  size_t sent = 0;
  int rc = 0;
  while (sent < whole) {
    ssize_t w = write(s, g_up.data + sent, whole - sent);
    if (w < 0 && errno == EINTR) continue;
    if (w < 0) {
      rc = -1;
      break;
    }
    sent += (size_t)w;
  }
  size_t start = 0;
  while (start < sent) {
    size_t len = (size_t)((char *)memchr(g_up.data + start, '\n', whole - start) -
                          (g_up.data + start)) + 1;
    watch_stdin(g_up.data + start, len);
    note_outgoing(g_up.data + start, len - 1);
    start += len;
  }
  memmove(g_up.data, g_up.data + start, g_up.len - start);
  g_up.len -= start;
  return rc;
}

/* Count what is left in `g_up` as sent, when no other server will take it: its requests are
   in flight. */
static void note_rest(void) {
  size_t start = 0;
  while (start < g_up.len) {
    char *nl = memchr(g_up.data + start, '\n', g_up.len - start);
    size_t len = nl ? (size_t)(nl - (g_up.data + start)) : g_up.len - start;
    note_outgoing(g_up.data + start, len);
    start += len + 1;
  }
  g_up.len = 0;
}

static int copy_loop(int s) {
  char chunk[65536];
  int stdin_open = 1;
  int losses = 0;
  for (;;) {
    struct pollfd p[2] = {{stdin_open ? 0 : -1, POLLIN, 0}, {s, POLLIN, 0}};
    int r = poll(p, 2, -1);
    if (r < 0) {
      if (errno == EINTR) continue;
      return 1;
    }
    if (p[1].revents) {
      ssize_t n = read(s, chunk, sizeof chunk);
      if (n < 0 && errno == EINTR) continue;
      if (n > 0) {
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
          note("the server of this session's own ended; ending this session");
          return 1;
        }
        s = reconnect(++losses);
        if (s == HOST_GONE) return 0;
        if (s < 0) {
          note_rest();
          answer_pending(LOST_OWN);
          note("the server of this session's own cannot be started; ending this session");
          return 1;
        }
        /* The lines the lost server took nothing of. */
        if (from_session(s, "", 0) != 0) shutdown(s, SHUT_WR);
        continue;
      }
    }
    if (stdin_open && p[0].revents) {
      ssize_t n = read(0, chunk, sizeof chunk);
      if (n < 0 && errno == EINTR) continue;
      if (n > 0) {
        if (from_session(s, chunk, (size_t)n) != 0) {
          /* the read side shows the break on the next turn */
          shutdown(s, SHUT_WR);
        }
      } else {
        stdin_open = 0;
        if (g_up.len && write_all(s, g_up.data, g_up.len) == 0) note_rest();
        shutdown(s, SHUT_WR);
      }
    }
  }
}

int main(int argc, char **argv) {
  signal(SIGPIPE, SIG_IGN);
  int print_only = argc > 1 && strcmp(argv[1], "--print-socket") == 0;
  int base = print_only ? 2 : 1;
  if (argc < base + 3 || strcmp(argv[base + 2], "mcp") != 0) {
    fprintf(stderr, "usage: o2b-forward [--print-socket] <code-root> <bun> mcp [argv...]\n");
    return 2;
  }
  g_root = argv[base];
  g_bun = argv[base + 1];
  g_argv = argv + base + 2;
  g_argc = argc - (base + 3);
  if (read_version() != 0) run_own_server("cannot read the installed version");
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
  /* The shared process would refuse such a session (it never holds a
     session's secret): it runs as a process of its own, starting nothing. */
  const char *passphrase = getenv("OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE");
  if (passphrase && passphrase[0]) run_own_server("the session carries the secret store's passphrase");
  if (derive_paths(1, &why) != 0) run_own_server(why);
  buf_t rest = {0};
  char refusal[512];
  int s = open_shared(&rest, refusal, sizeof refusal);
  if (s < 0) run_own_server(refusal);
  if (rest.len && from_server(rest.data, rest.len) != 0) return 0;
  free(rest.data);
  return copy_loop(s);
}
