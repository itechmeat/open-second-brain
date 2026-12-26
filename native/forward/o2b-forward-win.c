/*
 * o2b-forward for Windows: the stdio forwarder of the shared MCP process.
 *
 * `scripts\o2b.cmd mcp ...` runs this program instead of a Bun server of its
 * own when the switch is on. It does what o2b-forward.c does on Linux and
 * macOS, whose head comment tells it step by step, and says the same words;
 * what does not depend on the system lies in forward-core.h, which both
 * include. This is what Windows makes different:
 *
 *   o2b-forward.exe <code-root> <bun> mcp [argv...]
 *   o2b-forward.exe --print-socket <code-root> <bun> mcp [argv...]
 *
 * 1. The address is a file, `<LOCALAPPDATA>\open-second-brain\run\s-<key>.sock`,
 *    whose two lines are the name of a pipe and a word. The word goes into the
 *    hello (`o2b_door`): it says that this program can read the user's folder.
 *    The folder is made for the user, the system and the administrators, and
 *    neither the folder nor the pipe is used when somebody else owns it. The
 *    pipe is opened with identification rights only, so its server cannot act
 *    as the user.
 * 2. A busy pipe has a server: it is waited for within the time limit, and no
 *    other server is started for it. A pipe that denies access belongs to a
 *    process with other rights: the session runs a server of its own.
 * 3. A Windows program cannot be replaced by another one. "A server of its
 *    own" is a child with the same standard handles, whose exit code this
 *    program returns; a job object ends it when this program is ended.
 * 4. The shared process starts without a window, in a process group of its
 *    own and outside the job of the host, and gets the log and the null device
 *    and no other handle. Where the job of the host lets no process out, the
 *    shared process would end with the first host, so the session runs a
 *    server of its own.
 * 5. One thread reads the standard input; the main thread waits for it and for
 *    the pipe, whose reads and writes are overlapped, so neither ever keeps
 *    the other waiting.
 * 6. A pipe has no half-close: the end of the input is a line that holds only
 *    the byte 0x04, which no JSON text contains.
 * 7. Arguments, folder and environment are UTF-16 and are sent as UTF-8; text
 *    that is no UTF-16 leads to a server of the session's own. The code root is
 *    taken in the form the system returns for the opened folder, so a short
 *    name, a link or another letter case makes no second key.
 * 8. The launcher does not look at the words after `mcp`: when they are not
 *    those of a stdio session, this program runs the ordinary command.
 *
 * C11 and the Windows API (kernel32, advapi32) only.
 */

#ifndef UNICODE
#define UNICODE
#endif
#define WIN32_LEAN_AND_MEAN
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#include <windows.h>

#include <aclapi.h>
#include <sddl.h>
#include <wchar.h>

#include "forward-core.h"

/* The start-up code of the compiler expands `*` and `?` in arguments unless told not to. */
int _dowildcard = 0;

/* Paths of this length and more need the prefix that lifts the length limit of the system. */
#define LONG_PATH 240
#define PIPE_PREFIX "\\\\.\\pipe\\o2b-"
/* The digits of the pipe's name and of the word. */
#define WORD_DIGITS 32
#define ADDRESS_BYTES (sizeof PIPE_PREFIX - 1 + WORD_DIGITS + 1 + WORD_DIGITS + 1)
/* How long a file of the run folder that another program holds for a moment is asked for. */
#define HELD_FILE_MS 1000

#define WHY_NO_HOME "the environment names no folder of this user"
#define WHY_NO_FOLDER "the folder of the address cannot be made"
#define WHY_FOREIGN_FOLDER "the folder of the address is not a folder of this user"
#define WHY_NO_TEXT "the arguments, the folder or the environment of this session are no Unicode text"
#define WHY_OTHER_RIGHTS "the shared server runs with other rights"
#define WHY_FOREIGN_PIPE "the pipe of the shared server belongs to another user"
#define WHY_BUSY "the shared server takes no more connections"
#define WHY_JOB "a shared server would end with this host"
#define WHY_NO_LOCK_FILE "the start lock cannot be opened"
#define WHY_NO_LOCK "the start lock cannot be taken"

static const wchar_t *g_root; /* the code root, in the form the system returns */
static const wchar_t *g_bun;
static const wchar_t *g_bun_file; /* the same as a name to open */
static int g_argc;       /* words after "mcp" */
static wchar_t **g_wargv; /* argv pointing at "mcp" */
static char **g_argv;    /* the same in UTF-8 */
static char *g_root_text;
static char g_version[64];
static wchar_t *g_config_arg; /* the --config file, absolute, or NULL */
static wchar_t *g_sock;                                /* the address file, as others name it */
static const wchar_t *g_sock_file, *g_lock, *g_log; /* names to open */
static char g_word[WORD_DIGITS + 1]; /* the word of the address the link was opened with */

/* ---------- small helpers ---------- */

static ms_t now_ms(void) { return (ms_t)GetTickCount64(); }

/* The milliseconds left until `deadline`, for a wait. */
static DWORD left_ms(ms_t deadline) {
  const ms_t left = deadline - now_ms();
  return left > 0 ? (DWORD)left : 0;
}

/* Memory a start cannot do without. */
static void *must(void *p) {
  if (!p) ExitProcess(127);
  return p;
}

/*
 * One operation on a standard handle, waited for. The host chose how the
 * handle was opened: a pipe opened for overlapped use needs the structure, one
 * opened for ordinary use accepts it, and for a file or a console it would
 * name a position. 0 and the bytes in `n`, or -1.
 */
typedef struct {
  HANDLE h;
  int pipe;
  OVERLAPPED ov;
} stdio_t;

static void stdio_open(stdio_t *s, DWORD which) {
  memset(s, 0, sizeof *s);
  s->h = GetStdHandle(which);
  if (s->h == INVALID_HANDLE_VALUE) s->h = NULL;
  s->pipe = s->h && GetFileType(s->h) == FILE_TYPE_PIPE;
  if (s->pipe) s->ov.hEvent = CreateEventW(NULL, TRUE, FALSE, NULL);
}

static int stdio_done(stdio_t *s, BOOL ok, DWORD *n) {
  if (!s->pipe) return ok ? 0 : -1;
  if (!ok && GetLastError() != ERROR_IO_PENDING) return -1;
  return GetOverlappedResult(s->h, &s->ov, n, TRUE) ? 0 : -1;
}

static int stdio_write(stdio_t *s, const char *data, size_t len) {
  if (!s->h) return -1;
  while (len > 0) {
    DWORD n = 0;
    const DWORD part = len > 0x100000 ? 0x100000 : (DWORD)len;
    const BOOL ok = WriteFile(s->h, data, part, s->pipe ? NULL : &n, s->pipe ? &s->ov : NULL);
    if (stdio_done(s, ok, &n) != 0) return -1;
    if (n == 0) Sleep(1); /* a pipe that never waits, and is full */
    data += n;
    len -= n;
  }
  return 0;
}

static stdio_t g_stdout;

static int to_session(const char *data, size_t len) {
  return stdio_write(&g_stdout, data, len);
}

static void note(const char *what) {
  /* One line on stderr, which the host keeps as the server's log. */
  char line[800];
  int n = snprintf(line, sizeof line, "o2b mcp: %s\n", what);
  if (n < 0) return;
  if ((size_t)n >= sizeof line) {
    n = (int)sizeof line - 1;
    line[n - 1] = '\n';
  }
  stdio_t err;
  stdio_open(&err, STD_ERROR_HANDLE);
  stdio_write(&err, line, (size_t)n);
  if (err.ov.hEvent) CloseHandle(err.ov.hEvent);
}

/* `text` with the number of a system error. */
static const char *with_error(const char *text, DWORD error) {
  static char said[200];
  snprintf(said, sizeof said, "%s (error %lu)", text, (unsigned long)error);
  return said;
}

/* `s` as UTF-8, or NULL when it is no UTF-16 text. */
static char *utf8(const wchar_t *s) {
  int n = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, s, -1, NULL, 0, NULL, NULL);
  if (n <= 0) return NULL;
  char *out = must(malloc((size_t)n));
  WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, s, -1, out, n, NULL, NULL);
  return out;
}

static wchar_t *joined(const wchar_t *a, const wchar_t *b) {
  const size_t la = wcslen(a), lb = wcslen(b);
  wchar_t *out = must(malloc((la + lb + 1) * sizeof *out));
  memcpy(out, a, la * sizeof *out);
  memcpy(out + la, b, (lb + 1) * sizeof *out);
  return out;
}

/* The value of a variable, NULL when it is absent or empty. */
static wchar_t *env_of(const wchar_t *name) {
  for (DWORD size = 256;;) {
    wchar_t *v = must(malloc(size * sizeof *v));
    const DWORD n = GetEnvironmentVariableW(name, v, size);
    if (n > 0 && n < size) return v;
    free(v);
    if (n == 0) return NULL;
    size = n;
  }
}

static ms_t env_ms(const wchar_t *name, long most, long fallback) {
  wchar_t *v = env_of(name);
  char *text = v ? utf8(v) : NULL;
  const ms_t ms = ms_of(text, most, fallback);
  free(text);
  free(v);
  return ms;
}

/* ---------- paths ---------- */

static int is_separator(wchar_t c) { return c == L'\\' || c == L'/'; }

/* Whether `p` names a place whatever the folder is: a drive with its root, or a share. */
static int is_absolute(const wchar_t *p) {
  const wchar_t c = p[0] | 0x20;
  if (c >= L'a' && c <= L'z') return p[1] == L':' && is_separator(p[2]);
  return is_separator(p[0]) && is_separator(p[1]);
}

/* `path` as the system reads it from this folder: absolute, one kind of separator, without
   dots, and without a separator at the end but that of a root. */
static wchar_t *full_path(const wchar_t *path) {
  for (DWORD size = 512;;) {
    wchar_t *out = must(malloc(size * sizeof *out));
    DWORD n = GetFullPathNameW(path, size, out, NULL);
    if (n > 0 && n < size) {
      while (n > 3 && out[n - 1] == L'\\') out[--n] = 0;
      return out;
    }
    free(out);
    if (n == 0) return joined(path, L"");
    size = n;
  }
}

/* `full` (a result of full_path) as a name to open: a long one with the prefix that lifts the
   length limit, which switches off every other reading of the name too. */
static const wchar_t *to_open(const wchar_t *full) {
  if (wcslen(full) < LONG_PATH) return full;
  if (wcsncmp(full, L"\\\\?\\", 4) == 0 || wcsncmp(full, L"\\\\.\\", 4) == 0) return full;
  if (wcsncmp(full, L"\\\\", 2) == 0) return joined(L"\\\\?\\UNC\\", full + 2);
  return joined(L"\\\\?\\", full);
}

/* The folder `given` in the form the system returns for it, or NULL. */
static wchar_t *final_path(const wchar_t *given) {
  HANDLE h = CreateFileW(to_open(full_path(given)), FILE_READ_ATTRIBUTES,
                         FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL,
                         OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, NULL);
  if (h == INVALID_HANDLE_VALUE) return NULL;
  wchar_t *out = NULL;
  for (DWORD size = 512;;) {
    out = must(malloc(size * sizeof *out));
    const DWORD n = GetFinalPathNameByHandleW(h, out, size, FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
    if (n > 0 && n < size) break;
    free(out);
    out = NULL;
    if (n == 0) break;
    size = n + 1;
  }
  CloseHandle(h);
  if (!out) return NULL;
  if (wcsncmp(out, L"\\\\?\\UNC\\", 8) == 0) return joined(L"\\\\", out + 8);
  return wcsncmp(out, L"\\\\?\\", 4) == 0 ? out + 4 : out;
}

/* The content of a file into `out`, up to `most` bytes: 0, or the error. */
static DWORD read_file(const wchar_t *full, buf_t *out, size_t most) {
  HANDLE h = CreateFileW(to_open(full), GENERIC_READ,
                         FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL,
                         OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
  if (h == INVALID_HANDLE_VALUE) return GetLastError();
  char chunk[4096];
  DWORD error = 0;
  while (out->len < most) {
    DWORD n = 0;
    const size_t want = most - out->len < sizeof chunk ? most - out->len : sizeof chunk;
    if (!ReadFile(h, chunk, (DWORD)want, &n, NULL)) {
      error = GetLastError();
      break;
    }
    if (n == 0) break;
    if (buf_add(out, chunk, n)) {
      error = ERROR_NOT_ENOUGH_MEMORY;
      break;
    }
  }
  CloseHandle(h);
  return error;
}

/* `value` with a leading ~ read as the home folder (expandTilde in
   src/core/paths/config-file.ts for Windows). */
static wchar_t *without_tilde(wchar_t *value) {
  if (value[0] != L'~' || (value[1] && !is_separator(value[1]))) return value;
  const wchar_t *home = env_of(L"USERPROFILE");
  if (!home) home = L"";
  if (!value[1]) return joined(home, L"");
  return joined(joined(home, L"\\"), value + 2);
}

/* The per-machine application data folder; that of the home folder where the environment names
   no absolute one. NULL without either. */
static wchar_t *local_app_data(void) {
  wchar_t *local = env_of(L"LOCALAPPDATA");
  if (local && is_absolute(local)) return local;
  const wchar_t *home = env_of(L"USERPROFILE");
  return home ? joined(home, L"\\AppData\\Local") : NULL;
}

/*
 * The machine config this launcher reads, absolute, by the rules `configForKey`
 * (src/core/serving/shared-socket.ts) states for Windows: --config, else
 * OPEN_SECOND_BRAIN_CONFIG, else XDG_CONFIG_HOME, else the application data
 * folder.
 */
static wchar_t *config_file(void) {
  if (g_config_arg) return g_config_arg;
  wchar_t *over = env_of(L"OPEN_SECOND_BRAIN_CONFIG");
  if (over) return full_path(without_tilde(over));
  wchar_t *xdg = env_of(L"XDG_CONFIG_HOME");
  const wchar_t *base = xdg ? without_tilde(xdg) : local_app_data();
  if (!base) base = L"";
  return full_path(joined(base, L"\\open-second-brain\\config.yaml"));
}

/* Whether the machine config says `mcp_shared_server: off` (setting_word). A config that is
   there and cannot be read may say off. */
static int setting_is_off(void) {
  buf_t text = {0};
  const DWORD error = read_file(config_file(), &text, SIZE_MAX);
  if (error) {
    free(text.data);
    return error != ERROR_FILE_NOT_FOUND && error != ERROR_PATH_NOT_FOUND;
  }
  const int word = setting_word(text.data, text.len);
  free(text.data);
  return word == 0;
}

/* ---------- who owns it ---------- */

/* The user this program runs as, or NULL. */
static PSID this_user(void) {
  static union {
    TOKEN_USER user;
    char room[sizeof(TOKEN_USER) + SECURITY_MAX_SID_SIZE];
  } mine;
  static int known;
  if (!known) {
    HANDLE token;
    DWORD size;
    if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) return NULL;
    known = GetTokenInformation(token, TokenUser, &mine, sizeof mine, &size) != 0;
    CloseHandle(token);
  }
  return known ? mine.user.User.Sid : NULL;
}

/* Whether the user, the administrators or the system own the opened object: what a program
   with raised rights creates belongs to the administrators. */
static int trusted_owner(HANDLE h, SE_OBJECT_TYPE type) {
  PSID owner = NULL, user = this_user();
  PSECURITY_DESCRIPTOR sd = NULL;
  if (!user || GetSecurityInfo(h, type, OWNER_SECURITY_INFORMATION, &owner, NULL, NULL, NULL, &sd) !=
                   ERROR_SUCCESS) {
    return 0;
  }
  const int ok = owner && (EqualSid(owner, user) ||
                           IsWellKnownSid(owner, WinBuiltinAdministratorsSid) ||
                           IsWellKnownSid(owner, WinLocalSystemSid));
  LocalFree(sd);
  return ok;
}

/* Make the folder `full` for the user, the system and the administrators alone: 0 when it is
   there, else the error. */
static DWORD make_private_folder(const wchar_t *full) {
  PSID user = this_user();
  wchar_t *sid = NULL;
  if (!user || !ConvertSidToStringSidW(user, &sid)) return GetLastError();
  wchar_t text[512];
  swprintf(text, sizeof text / sizeof *text,
           L"O:%lsD:P(A;OICI;FA;;;%ls)(A;OICI;FA;;;SY)(A;OICI;FA;;;BA)", sid, sid);
  LocalFree(sid);
  SECURITY_ATTRIBUTES sa = {sizeof sa, NULL, FALSE};
  if (!ConvertStringSecurityDescriptorToSecurityDescriptorW(text, SDDL_REVISION_1,
                                                            &sa.lpSecurityDescriptor, NULL)) {
    return GetLastError();
  }
  const DWORD error = CreateDirectoryW(to_open(full), &sa) ? 0 : GetLastError();
  LocalFree(sa.lpSecurityDescriptor);
  return error == ERROR_ALREADY_EXISTS ? 0 : error;
}

/* Whether `full` is a folder, no link, and owned by somebody trusted_owner accepts. */
static int private_folder(const wchar_t *full) {
  HANDLE h = CreateFileW(to_open(full), READ_CONTROL | FILE_READ_ATTRIBUTES,
                         FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL,
                         OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
                         NULL);
  if (h == INVALID_HANDLE_VALUE) return 0;
  BY_HANDLE_FILE_INFORMATION info;
  const int ok = GetFileInformationByHandle(h, &info) &&
                 (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) &&
                 !(info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) &&
                 trusted_owner(h, SE_FILE_OBJECT);
  CloseHandle(h);
  return ok;
}

/* ---------- what this process inherited ---------- */

/* One answer about the token of this process into `out`: 0, or -1. */
static int token_says(HANDLE token, TOKEN_INFORMATION_CLASS what, void *out, DWORD size) {
  DWORD got;
  return GetTokenInformation(token, what, out, size, &got) ? 0 : -1;
}

/*
 * Fill `g_inherited` (read_inherited of o2b-forward.c): 0, or -1 without
 * memory. The logon says which drive letters and network connections there are,
 * the integrity level and the elevation which files and programs are in reach. A
 * restricted token and the container of an app do not say here what they keep
 * away, so only the absence of both is a value.
 */
static int read_inherited(void) {
  HANDLE token = NULL;
  TOKEN_STATISTICS stats;
  TOKEN_ELEVATION raised;
  union {
    TOKEN_MANDATORY_LABEL label;
    char room[sizeof(TOKEN_MANDATORY_LABEL) + SECURITY_MAX_SID_SIZE];
  } level;
  DWORD in_app = 1;
  char logon[40], integrity[24];
  const int opened = OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token) != 0;
  const int has_logon = opened && token_says(token, TokenStatistics, &stats, sizeof stats) == 0;
  const int has_raised = opened && token_says(token, TokenElevation, &raised, sizeof raised) == 0;
  const int has_level = opened && token_says(token, TokenIntegrityLevel, &level, sizeof level) == 0;
  const int whole = opened && token_says(token, TokenIsAppContainer, &in_app, sizeof in_app) == 0 &&
                    !in_app && !IsTokenRestricted(token);
  if (opened) CloseHandle(token);
  if (has_logon) {
    snprintf(logon, sizeof logon, "%lx:%lx", (unsigned long)stats.AuthenticationId.HighPart,
             (unsigned long)stats.AuthenticationId.LowPart);
  }
  if (has_level) {
    PSID sid = level.label.Label.Sid;
    snprintf(integrity, sizeof integrity, "%lu",
             (unsigned long)*GetSidSubAuthority(sid, (DWORD)(*GetSidSubAuthorityCount(sid) - 1)));
  }
  return fact("logon", has_logon ? logon : NULL) ||
                 fact("integrity", has_level ? integrity : NULL) ||
                 fact("elevation", !has_raised ? NULL : raised.TokenIsElevated ? "full" : "none") ||
                 fact("rights", whole ? "whole" : NULL) || buf_str(&g_inherited, "}")
             ? -1
             : 0;
}

/* ---------- the switch ---------- */

/* Whether the session shall not be shared (switched_off of o2b-forward.c). */
static int switched_off(void) {
  wchar_t *variable = env_of(L"OPEN_SECOND_BRAIN_SHARED_SERVER");
  char *said = variable ? utf8(variable) : NULL;
  const int word = said ? on_off_word(said, strlen(said)) : -1;
  free(said);
  free(variable);
  return word == 0 || (word < 0 && setting_is_off());
}

/* ---------- where the shared process lives ---------- */

/* 0 when the paths are set and the folder can be used. */
static int derive_paths(int make_dir, const char **why) {
  const wchar_t *base = local_app_data();
  if (!base || !is_absolute(base)) {
    *why = WHY_NO_HOME;
    return -1;
  }
  wchar_t *product = full_path(joined(base, L"\\open-second-brain"));
  wchar_t *dir = joined(product, L"\\run");
  const wchar_t *home_env = env_of(L"USERPROFILE");
  char *config = utf8(config_file());
  char *home = utf8(home_env ? home_env : L"");
  if (!config || !home || !g_root_text) {
    *why = WHY_NO_TEXT;
    return -1;
  }
  const uint64_t h = key_of(g_root_text, g_version, config, home);
  wchar_t name[24];
  swprintf(name, sizeof name / sizeof *name, L"\\s-%08lx%08lx", (unsigned long)(h >> 32),
           (unsigned long)(h & 0xffffffffUL));
  const wchar_t *stem = joined(dir, name);
  g_sock = joined(stem, L".sock");
  g_sock_file = to_open(g_sock);
  g_lock = to_open(joined(stem, L".start"));
  g_log = to_open(joined(stem, L".log"));
  if (!make_dir) return 0;
  DWORD error = 0;
  if (!CreateDirectoryW(to_open(product), NULL)) error = GetLastError();
  if (error == 0 || error == ERROR_ALREADY_EXISTS) error = make_private_folder(dir);
  if (error) {
    *why = with_error(WHY_NO_FOLDER, error);
    return -1;
  }
  if (!private_folder(dir)) {
    *why = WHY_FOREIGN_FOLDER;
    return -1;
  }
  return 0;
}

/* Whether the `n` characters of `s` are lower-case hexadecimal digits. */
static int is_word(const char *s, size_t n) {
  for (size_t i = 0; i < n; i++)
    if (!((s[i] >= '0' && s[i] <= '9') || (s[i] >= 'a' && s[i] <= 'f'))) return 0;
  return 1;
}

/* The address file: the pipe into `pipe` and the word into g_word. -1 when there is none;
   anything but the two lines, whole, is none. */
static int read_address(wchar_t pipe[sizeof PIPE_PREFIX + WORD_DIGITS]) {
  const size_t prefix = sizeof PIPE_PREFIX - 1, name = prefix + WORD_DIGITS;
  buf_t text = {0};
  const DWORD error = read_file(g_sock_file, &text, ADDRESS_BYTES + 1);
  const char *t = text.data;
  const int ok = !error && text.len == ADDRESS_BYTES && memcmp(t, PIPE_PREFIX, prefix) == 0 &&
                 is_word(t + prefix, WORD_DIGITS) && t[name] == '\n' &&
                 is_word(t + name + 1, WORD_DIGITS) && t[ADDRESS_BYTES - 1] == '\n';
  if (ok) {
    for (size_t i = 0; i < name; i++) pipe[i] = (wchar_t)t[i];
    pipe[name] = 0;
    memcpy(g_word, t + name + 1, WORD_DIGITS);
    g_word[WORD_DIGITS] = 0;
  }
  free(text.data);
  return ok ? 0 : -1;
}

/* ---------- the link to a server ---------- */

/*
 * The one connection of this program: the pipe of the shared process, or the
 * two pipes of a server of its own. A read and a write may be under way at
 * once; their buffers lie here, since the system uses them until each is done.
 */
static struct {
  HANDLE in, out;
  OVERLAPPED rd, wr;
  int reading, writing;
  DWORD rd_error; /* the read failed at once */
  int deaf;       /* a write failed: nothing more is sent, the read side shows the end */
  int ended;      /* the end of the input was told */
  buf_t sent;     /* the bytes of the write under way */
  char chunk[READ_CHUNK_BYTES];
} g_link;

static void link_open(HANDLE in, HANDLE out) {
  if (!g_link.rd.hEvent) {
    g_link.rd.hEvent = must(CreateEventW(NULL, TRUE, FALSE, NULL));
    g_link.wr.hEvent = must(CreateEventW(NULL, TRUE, FALSE, NULL));
  }
  g_link.in = in;
  g_link.out = out;
  g_link.reading = g_link.writing = g_link.deaf = g_link.ended = 0;
}

/* Give up what is under way and close the link. */
static void link_close(void) {
  DWORD n;
  if (g_link.reading && !g_link.rd_error) {
    CancelIoEx(g_link.in, &g_link.rd);
    GetOverlappedResult(g_link.in, &g_link.rd, &n, TRUE);
  }
  if (g_link.writing) {
    CancelIoEx(g_link.out, &g_link.wr);
    GetOverlappedResult(g_link.out, &g_link.wr, &n, TRUE);
  }
  g_link.reading = g_link.writing = 0;
  if (g_link.out && g_link.out != g_link.in) CloseHandle(g_link.out);
  if (g_link.in) CloseHandle(g_link.in);
  g_link.in = g_link.out = NULL;
}

/* PEER_CLOSED when the error of a read or a write says that the peer is gone, else -1. */
static int lost_by(DWORD error) {
  return error == ERROR_BROKEN_PIPE || error == ERROR_NO_DATA || error == ERROR_PIPE_NOT_CONNECTED
             ? PEER_CLOSED
             : -1;
}

/* Ask for the next bytes of the server; the event of `rd` tells when they, or the end, came. */
static void link_read_begin(void) {
  if (g_link.reading) return;
  g_link.reading = 1;
  g_link.rd_error = 0;
  if (ReadFile(g_link.in, g_link.chunk, sizeof g_link.chunk, NULL, &g_link.rd)) return;
  const DWORD error = GetLastError();
  if (error == ERROR_IO_PENDING) return;
  g_link.rd_error = error;
  SetEvent(g_link.rd.hEvent);
}

/* The number of bytes in `chunk`, or lost_by. */
static int link_read_end(void) {
  DWORD n = 0;
  g_link.reading = 0;
  if (g_link.rd_error) return lost_by(g_link.rd_error);
  if (!GetOverlappedResult(g_link.in, &g_link.rd, &n, TRUE)) return lost_by(GetLastError());
  return (int)n;
}

/* The system is done with the bytes of a write: the room of a long line goes back. */
static void link_sent(void) {
  g_link.sent.len = 0;
  buf_settle(&g_link.sent);
}

/*
 * Begin to send; no other write is under way. 0 when the system took the bytes
 * or keeps them until the server reads, lost_by when it took none.
 */
static int link_write_begin(const char *data, size_t len) {
  g_link.sent.len = 0;
  if (buf_add(&g_link.sent, data, len)) return -1;
  if (WriteFile(g_link.out, g_link.sent.data, (DWORD)len, NULL, &g_link.wr)) {
    link_sent();
    return 0;
  }
  const DWORD error = GetLastError();
  if (error != ERROR_IO_PENDING) return lost_by(error);
  g_link.writing = 1;
  return 0;
}

static int link_write_end(void) {
  DWORD n;
  g_link.writing = 0;
  const int rc =
      GetOverlappedResult(g_link.out, &g_link.wr, &n, TRUE) ? 0 : lost_by(GetLastError());
  link_sent();
  return rc;
}

/* Send all of it by `deadline`: 0, or as link_write_begin. */
static int link_write(const char *data, size_t len, ms_t deadline) {
  if (len == 0) return 0;
  const int rc = link_write_begin(data, len);
  if (rc != 0 || !g_link.writing) return rc;
  if (WaitForSingleObject(g_link.wr.hEvent, left_ms(deadline)) != WAIT_OBJECT_0) return -1;
  return link_write_end();
}

/* Read one line by `deadline`: 0 and the line, PEER_CLOSED when the peer hung up before it, or
   -1. Bytes after it are kept in `rest`. */
static int read_line(buf_t *line, buf_t *rest, ms_t deadline) {
  for (;;) {
    const int cut = cut_line(line, rest);
    if (cut != 0) return cut > 0 ? 0 : -1;
    if (line->len > LINE_MAX_BYTES) return -1;
    link_read_begin();
    if (WaitForSingleObject(g_link.rd.hEvent, left_ms(deadline)) != WAIT_OBJECT_0) return -1;
    const int n = link_read_end();
    if (n < 0) return n;
    if (buf_add(line, g_link.chunk, (size_t)n)) return -1;
  }
}

/* ---------- starting a program ---------- */

/* Append one argument to a command line, so that the program reads it back as it is: the
   rules of the C runtime of Windows. */
static void add_argument(wchar_t **line, size_t *len, size_t *cap, const wchar_t *arg) {
  const size_t most = *len + 2 * wcslen(arg) + 4;
  if (most > *cap) {
    *cap = most * 2;
    *line = must(realloc(*line, *cap * sizeof **line));
  }
  wchar_t *p = *line + *len;
  if (*len) *p++ = L' ';
  if (arg[0] && !wcspbrk(arg, L" \t\r\n\v\f\"")) {
    while (*arg) *p++ = *arg++;
  } else {
    *p++ = L'"';
    for (;; arg++) {
      size_t slashes = 0;
      while (*arg == L'\\') {
        slashes++;
        arg++;
      }
      /* Backslashes count double before a quote, the closing one included. */
      const size_t written = !*arg ? slashes * 2 : *arg == L'"' ? slashes * 2 + 1 : slashes;
      for (size_t i = 0; i < written; i++) *p++ = L'\\';
      if (!*arg) break;
      *p++ = *arg;
    }
    *p++ = L'"';
  }
  *p = 0;
  *len = (size_t)(p - *line);
}

/* The command line `<bun> run <flags> <entry> <words...>`. Bun reads .env, bunfig.toml,
   tsconfig.json and .npmrc from the folder it starts in, the project the host opened: an empty
   file stands in for each (the list of scripts/_bun-precheck.sh). */
static wchar_t *bun_line(const wchar_t *const *words, int count) {
  wchar_t *none = joined(g_root, L"\\scripts\\_empty-settings");
  wchar_t *entry = joined(g_root, L"\\src\\cli\\main.ts");
  wchar_t *line = NULL;
  size_t len = 0, cap = 0;
  add_argument(&line, &len, &cap, g_bun);
  add_argument(&line, &len, &cap, L"run");
  add_argument(&line, &len, &cap, L"--no-install");
  static const wchar_t *const flags[] = {L"--config=%ls", L"--env-file=%ls",
                                         L"--tsconfig-override=%ls"};
  for (int i = 0; i < 3; i++) {
    const size_t size = wcslen(flags[i]) + wcslen(none) + 1;
    wchar_t *flag = must(malloc(size * sizeof *flag));
    swprintf(flag, size, flags[i], none);
    add_argument(&line, &len, &cap, flag);
    free(flag);
  }
  add_argument(&line, &len, &cap, entry);
  free(entry);
  free(none);
  for (int i = 0; i < count; i++) add_argument(&line, &len, &cap, words[i]);
  return line;
}

/*
 * Start Bun with `line`, suspended, and the standard handles `std`. With
 * `only`, the program inherits these handles and no other. 0, or the error.
 */
static DWORD start_bun(wchar_t *line, HANDLE std[3], int only, wchar_t *env, const wchar_t *folder,
                       DWORD flags, PROCESS_INFORMATION *pi) {
  STARTUPINFOEXW si;
  memset(&si, 0, sizeof si);
  si.StartupInfo.cb = sizeof si;
  si.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
  si.StartupInfo.hStdInput = std[0];
  si.StartupInfo.hStdOutput = std[1];
  si.StartupInfo.hStdError = std[2];
  HANDLE handed[3]; /* the system refuses a list that names one twice */
  int count = 0;
  for (int i = 0; i < 3; i++) {
    if (!std[i] || std[i] == INVALID_HANDLE_VALUE) continue;
    SetHandleInformation(std[i], HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);
    int seen = 0;
    for (int k = 0; k < count; k++) seen = seen || handed[k] == std[i];
    if (!seen) handed[count++] = std[i];
  }
  BOOL inherit = TRUE;
  if (only) {
    if (count == 0) {
      inherit = FALSE;
    } else {
      SIZE_T size = 0;
      InitializeProcThreadAttributeList(NULL, 1, 0, &size);
      si.lpAttributeList = must(malloc(size));
      if (!InitializeProcThreadAttributeList(si.lpAttributeList, 1, 0, &size)) {
        const DWORD error = GetLastError();
        free(si.lpAttributeList);
        return error;
      }
      if (!UpdateProcThreadAttribute(si.lpAttributeList, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST,
                                     handed, (SIZE_T)count * sizeof *handed, NULL, NULL)) {
        const DWORD error = GetLastError();
        DeleteProcThreadAttributeList(si.lpAttributeList);
        free(si.lpAttributeList);
        return error;
      }
    }
  }
  flags |= CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT | EXTENDED_STARTUPINFO_PRESENT;
  const DWORD error = CreateProcessW(g_bun_file, line, NULL, NULL, inherit, flags, env, folder,
                                     &si.StartupInfo, pi)
                          ? 0
                          : GetLastError();
  if (si.lpAttributeList) {
    DeleteProcThreadAttributeList(si.lpAttributeList);
    free(si.lpAttributeList);
  }
  return error;
}

/* ---------- a server of the session's own ---------- */

/* The server of this session's own, once it was started: the session stays with it. */
static HANDLE g_own;
static HANDLE g_own_job;
/* Whether that server took the place of this program, with the same standard handles. */
static int g_replaced;

/* What the job of the server of its own does: end it when this program is gone, or nothing. A
   program that server starts is outside of it either way. */
static void own_job(int ends_it) {
  JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits;
  memset(&limits, 0, sizeof limits);
  limits.BasicLimitInformation.LimitFlags =
      JOB_OBJECT_LIMIT_BREAKAWAY_OK | JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK |
      (ends_it ? JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE : 0);
  SetInformationJobObject(g_own_job, JobObjectExtendedLimitInformation, &limits, sizeof limits);
}

/* A key or the end of a console reaches the server of its own too, and it needs its time to
   end in order. In its place, this program ends after it; beside it, this program goes first
   and takes it along no more. */
static BOOL WINAPI on_console(DWORD event) {
  if (!g_replaced) {
    own_job(0);
    return FALSE;
  }
  if (event != CTRL_C_EVENT && event != CTRL_BREAK_EVENT) Sleep(INFINITE);
  return TRUE;
}

/* Start `<bun> run <root>\src\cli\main.ts mcp [argv...]`: 0, or the error. */
static DWORD start_own(HANDLE std[3], int only) {
  PROCESS_INFORMATION pi;
  wchar_t *line = bun_line((const wchar_t *const *)g_wargv, g_argc + 1);
  /* Without a console of this program's the child would open a window of its own. */
  const DWORD error =
      start_bun(line, std, only, NULL, NULL, GetConsoleCP() ? 0 : CREATE_NO_WINDOW, &pi);
  free(line);
  if (error) return error;
  g_own_job = CreateJobObjectW(NULL, NULL);
  if (g_own_job) {
    own_job(1);
    AssignProcessToJobObject(g_own_job, pi.hProcess);
  }
  SetConsoleCtrlHandler(on_console, TRUE);
  ResumeThread(pi.hThread);
  CloseHandle(pi.hThread);
  g_own = pi.hProcess;
  return 0;
}

/* Let the Bun server of its own take the place of this program. Never returns. */
static void run_own_server(const char *why) {
  if (why) {
    char line[640];
    snprintf(line, sizeof line, OWN_FROM_THE_START, why);
    note(line);
  }
  HANDLE std[3] = {GetStdHandle(STD_INPUT_HANDLE), GetStdHandle(STD_OUTPUT_HANDLE),
                   GetStdHandle(STD_ERROR_HANDLE)};
  g_replaced = 1;
  const DWORD error = start_own(std, 0);
  if (error) {
    note(with_error("cannot run bun", error));
    ExitProcess(127);
  }
  DWORD code = 1;
  WaitForSingleObject(g_own, INFINITE);
  GetExitCodeProcess(g_own, &code);
  ExitProcess(code);
}

/*
 * A pipe to a child: this side for overlapped use, the other an ordinary
 * handle, as a program expects its standard handles. Nobody can come between:
 * the pipe has one place, and the open below takes it or fails.
 */
static int child_pipe(int to_child, HANDLE *mine, HANDLE *theirs) {
  static unsigned count;
  wchar_t name[96];
  swprintf(name, sizeof name / sizeof *name, L"\\\\.\\pipe\\o2b-own-%lx-%lx-%x",
           (unsigned long)GetCurrentProcessId(), (unsigned long)GetTickCount64(), count++);
  *mine = CreateNamedPipeW(name,
                           (to_child ? PIPE_ACCESS_OUTBOUND : PIPE_ACCESS_INBOUND) |
                               FILE_FLAG_OVERLAPPED | FILE_FLAG_FIRST_PIPE_INSTANCE,
                           PIPE_TYPE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS, 1, 65536, 65536,
                           0, NULL);
  if (*mine == INVALID_HANDLE_VALUE) return -1;
  *theirs = CreateFileW(name, to_child ? GENERIC_READ : GENERIC_WRITE, 0, NULL, OPEN_EXISTING,
                        FILE_ATTRIBUTE_NORMAL, NULL);
  if (*theirs != INVALID_HANDLE_VALUE) return 0;
  CloseHandle(*mine);
  return -1;
}

/* Start the Bun server of its own as a child whose two pipes become the link: 0, or -1. */
static int spawn_own_child(void) {
  HANDLE to_own, own_in, from_own, own_out;
  if (child_pipe(1, &to_own, &own_in) != 0) return -1;
  if (child_pipe(0, &from_own, &own_out) != 0) {
    CloseHandle(to_own);
    CloseHandle(own_in);
    return -1;
  }
  HANDLE std[3] = {own_in, own_out, GetStdHandle(STD_ERROR_HANDLE)};
  const DWORD error = start_own(std, 1);
  CloseHandle(own_in);
  CloseHandle(own_out);
  if (error) {
    CloseHandle(to_own);
    CloseHandle(from_own);
    return -1;
  }
  link_open(from_own, to_own);
  return 0;
}

/* ---------- starting and finding the shared process ---------- */

/* What a look at the address finds. */
#define NOBODY 0
#define CONNECTED 1
#define BUSY 2   /* a server, whose every place is taken for the moment */
#define BARRED 3 /* a server this session must not or cannot use: the reason in `why` */

/* Open the link to the shared process. */
static int try_connect(const char **why) {
  wchar_t pipe[sizeof PIPE_PREFIX + WORD_DIGITS];
  if (read_address(pipe) != 0) return NOBODY;
  HANDLE h = CreateFileW(
      pipe, GENERIC_READ | GENERIC_WRITE, 0, NULL, OPEN_EXISTING,
      FILE_FLAG_OVERLAPPED | SECURITY_SQOS_PRESENT | SECURITY_IDENTIFICATION, NULL);
  if (h == INVALID_HANDLE_VALUE) {
    const DWORD error = GetLastError();
    if (error == ERROR_PIPE_BUSY) return BUSY;
    if (error != ERROR_ACCESS_DENIED) return NOBODY;
    *why = WHY_OTHER_RIGHTS;
    return BARRED;
  }
  if (!trusted_owner(h, SE_KERNEL_OBJECT)) {
    CloseHandle(h);
    *why = WHY_FOREIGN_PIPE;
    return BARRED;
  }
  link_open(h, h);
  return CONNECTED;
}

/* Whether the entry `NAME=value` is the variable `name`, whose letter case does not count. */
static int entry_is(const wchar_t *entry, const char *name) {
  size_t i = 0;
  for (; name[i]; i++)
    if (entry[i] > 0x7f || lower((char)entry[i]) != lower(name[i])) return 0;
  return entry[i] == L'=';
}

/*
 * The environment of the shared process: this one without what names the
 * session, and without the folders of its drives (entries that begin with
 * `=`), and with the runtime's repeating heap timer off (SHARED_GC_TIMER_ENV in
 * src/core/serving/shared-socket.ts), so that an idle shared process barely
 * wakes. The system wants the entries sorted by name.
 */
static wchar_t *shared_environment(void) {
  static const char timer[] = "BUN_GC_TIMER_DISABLE";
  static const wchar_t timer_off[] = L"BUN_GC_TIMER_DISABLE=1";
  const int timer_len = (int)sizeof timer - 1;
  wchar_t *all = must(GetEnvironmentStringsW());
  size_t len = 1;
  for (const wchar_t *e = all; *e; e += wcslen(e) + 1) len += wcslen(e) + 1;
  wchar_t *out = must(malloc((len + sizeof timer_off / sizeof *timer_off + 1) * sizeof *out));
  wchar_t *p = out;
  int placed = 0;
  for (const wchar_t *e = all; *e; e += wcslen(e) + 1) {
    int drop = e[0] == L'=' || entry_is(e, timer);
    for (size_t i = 0; !drop && i < SESSION_ONLY_COUNT; i++) drop = entry_is(e, SESSION_ONLY_ENV[i]);
    if (drop) continue;
    if (!placed && CompareStringOrdinal(e, (int)wcscspn(e, L"="), timer_off, timer_len, TRUE) ==
                       CSTR_GREATER_THAN) {
      memcpy(p, timer_off, sizeof timer_off);
      p += sizeof timer_off / sizeof *timer_off;
      placed = 1;
    }
    const size_t n = wcslen(e) + 1;
    memcpy(p, e, n * sizeof *p);
    p += n;
  }
  if (!placed) {
    memcpy(p, timer_off, sizeof timer_off);
    p += sizeof timer_off / sizeof *timer_off;
  }
  *p = 0;
  FreeEnvironmentStringsW(all);
  return out;
}

/* Open a file of the run folder; one that another program holds for a moment, or that is
   being removed, is asked for again within `deadline`. */
static HANDLE open_beside(const wchar_t *name, DWORD access, DWORD share, DWORD how,
                          ms_t deadline) {
  const ms_t most = now_ms() + HELD_FILE_MS;
  for (;;) {
    HANDLE h = CreateFileW(name, access, share, NULL, how, FILE_ATTRIBUTE_NORMAL, NULL);
    if (h != INVALID_HANDLE_VALUE) return h;
    const DWORD error = GetLastError();
    const int passes = error == ERROR_SHARING_VIOLATION || error == ERROR_ACCESS_DENIED ||
                       error == ERROR_DELETE_PENDING;
    if (!passes || now_ms() >= most || now_ms() >= deadline) {
      SetLastError(error);
      return h;
    }
    Sleep(10);
  }
}

/* The log of the shared process, to append to, or INVALID_HANDLE_VALUE. */
static HANDLE open_log(void) {
  const DWORD share = FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE;
  const ms_t now = now_ms();
  HANDLE h = open_beside(g_log, FILE_GENERIC_WRITE & ~FILE_WRITE_DATA, share, OPEN_ALWAYS, now);
  LARGE_INTEGER size;
  if (h == INVALID_HANDLE_VALUE || !GetFileSizeEx(h, &size) || size.QuadPart <= LOG_MAX_BYTES) {
    return h;
  }
  HANDLE anew = open_beside(g_log, GENERIC_WRITE, share, TRUNCATE_EXISTING, now);
  if (anew != INVALID_HANDLE_VALUE) CloseHandle(anew);
  return h;
}

/*
 * Start the shared process, detached; the caller holds the start lock. Its
 * handle, which tells how it ended, or NULL and the reason. It keeps nothing of
 * this session: not its console, its folder, its handles, nor its job.
 */
static HANDLE start_shared(const char **why) {
  wchar_t facts[1024]; /* ASCII alone, and far shorter */
  if (MultiByteToWideChar(CP_UTF8, 0, g_inherited.data, -1, facts, 1024) == 0) facts[0] = 0;
  const wchar_t *words[9] = {L"mcp",  L"shared",          L"serve", L"--socket",
                             g_sock, L"--surroundings", facts};
  int count = 7;
  if (g_config_arg) {
    words[count++] = L"--config";
    words[count++] = g_config_arg;
  }
  wchar_t folder[MAX_PATH] = L"C:\\";
  if (GetSystemWindowsDirectoryW(folder, MAX_PATH) > 3) folder[3] = 0; /* the root of its drive */
  HANDLE null = CreateFileW(L"NUL", GENERIC_READ | GENERIC_WRITE,
                            FILE_SHARE_READ | FILE_SHARE_WRITE, NULL, OPEN_EXISTING, 0, NULL);
  HANDLE log = open_log();
  HANDLE std[3] = {null, null, log == INVALID_HANDLE_VALUE ? null : log};
  wchar_t *line = bun_line(words, count);
  wchar_t *env = shared_environment();
  const DWORD flags = CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP;
  PROCESS_INFORMATION pi = {0};
  DWORD error = start_bun(line, std, 1, env, folder, flags | CREATE_BREAKAWAY_FROM_JOB, &pi);
  /* The job of the host lets nobody ask to leave it, but may let every process out unasked. */
  if (error == ERROR_ACCESS_DENIED) error = start_bun(line, std, 1, env, folder, flags, &pi);
  /* Jobs lie in one another, and a process leaves them from the inner one out, up to the first
     that keeps it, without a word: only one that is in no job outlives the host. */
  BOOL inside = TRUE;
  if (!error && (!IsProcessInJob(pi.hProcess, NULL, &inside) || inside)) {
    TerminateProcess(pi.hProcess, 1);
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    pi.hProcess = NULL;
    *why = WHY_JOB;
  }
  if (error) *why = with_error(WHY_NOT_STARTED, error);
  if (!error && pi.hProcess) {
    ResumeThread(pi.hThread);
    CloseHandle(pi.hThread);
  }
  free(line);
  free(env);
  if (null != INVALID_HANDLE_VALUE) CloseHandle(null);
  if (log != INVALID_HANDLE_VALUE) CloseHandle(log);
  return error ? NULL : pi.hProcess;
}

/* The way to a shared process that welcomes the session: one time limit over every try. */
typedef struct {
  ms_t deadline;
  int broken; /* starts that ended in no orderly way */
} way_t;

static way_t way_begins(void) {
  way_t w = {now_ms() + env_ms(L"O2B_FORWARD_START_MS", START_MOST_MS, START_MS), 0};
  return w;
}

/* Start shared processes until one answers; the caller holds the start lock. 0 with the link
   open, or -1. */
static int start_until_answered(way_t *w, const char **why) {
  HANDLE starts[STARTS];
  int running = 0;
  int rc = -1;
  const ms_t half = now_ms() + (w->deadline - now_ms()) / 2;
  for (;;) {
    for (int i = 0; i < running;) {
      DWORD how = 1;
      if (WaitForSingleObject(starts[i], 0) != WAIT_OBJECT_0) {
        i++;
        continue;
      }
      GetExitCodeProcess(starts[i], &how);
      CloseHandle(starts[i]);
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
    const int found = try_connect(why);
    if (found == CONNECTED) rc = 0;
    if (found == CONNECTED || found == BARRED) goto out;
    if (now_ms() >= w->deadline) {
      *why = found == BUSY ? WHY_BUSY : WHY_LATE;
      goto out;
    }
    if (found == NOBODY && (running == 0 || (running < STARTS && now_ms() >= half))) {
      starts[running] = start_shared(why);
      if (starts[running]) running++;
      else if (running == 0) goto out; /* else the one that runs may still answer */
    }
    Sleep(20);
  }
out:
  while (running > 0) CloseHandle(starts[--running]);
  return rc;
}

/* Open the link to the shared process, starting one when needed: 0, or -1 and the reason. */
static int reach_shared(way_t *w, const char **why) {
  for (;;) {
    const int found = try_connect(why);
    if (found == CONNECTED) return 0;
    if (found == BARRED) return -1;
    if (found == NOBODY) break;
    /* A busy pipe has a server: no start for it, and no lock another session waits for. */
    if (now_ms() >= w->deadline) {
      *why = WHY_BUSY;
      return -1;
    }
    Sleep(20);
  }
  HANDLE lock = open_beside(g_lock, GENERIC_READ | GENERIC_WRITE,
                            FILE_SHARE_READ | FILE_SHARE_WRITE, OPEN_ALWAYS, w->deadline);
  if (lock == INVALID_HANDLE_VALUE) {
    *why = with_error(WHY_NO_LOCK_FILE, GetLastError());
    return -1;
  }
  OVERLAPPED whole = {0};
  while (!LockFileEx(lock, LOCKFILE_EXCLUSIVE_LOCK | LOCKFILE_FAIL_IMMEDIATELY, 0, MAXDWORD,
                     MAXDWORD, &whole)) {
    const DWORD error = GetLastError();
    if (error != ERROR_LOCK_VIOLATION) {
      *why = with_error(WHY_NO_LOCK, error);
    } else if (now_ms() > w->deadline) {
      *why = WHY_LATE;
    } else {
      Sleep(10);
      continue;
    }
    CloseHandle(lock);
    return -1;
  }
  const int rc = start_until_answered(w, why);
  UnlockFileEx(lock, 0, MAXDWORD, MAXDWORD, &whole); /* a closed handle frees it only later */
  CloseHandle(lock);
  return rc;
}

/* ---------- the hello ---------- */

/* The hello of this session up to the word of the address: 0, -1, or 1 for text that is no
   UTF-16. */
static int build_hello(buf_t *b) {
  wchar_t *folder = NULL;
  DWORD size = GetCurrentDirectoryW(0, NULL);
  for (;;) {
    folder = must(malloc((size + 1) * sizeof *folder));
    const DWORD n = GetCurrentDirectoryW(size + 1, folder);
    if (n == 0) return -1;
    if (n <= size) break;
    free(folder);
    size = n;
  }
  char *cwd = utf8(folder);
  free(folder);
  if (!cwd) return 1;
  int bad = hello_begin(b, g_version, g_root_text, g_argc, g_argv, cwd);
  free(cwd);
  wchar_t *all = GetEnvironmentStringsW();
  if (!all) return -1;
  for (const wchar_t *e = all; !bad && *e; e += wcslen(e) + 1) {
    if (*e == L'=') continue; /* the folder of a drive, no variable */
    char *entry = utf8(e);
    if (!entry) {
      FreeEnvironmentStringsW(all);
      return 1;
    }
    bad = hello_env(b, entry);
    free(entry);
  }
  FreeEnvironmentStringsW(all);
  return bad || hello_inherited(b) || buf_str(b, ",\"o2b_door\":\"") ? -1 : 0;
}

/*
 * 0: welcomed (bytes after the reply in `rest`); 1: refused (message in
 * `why_buf`), or PEER_ENDING; PEER_CLOSED: the peer hung up without an answer; -1: broken.
 */
static int handshake(const buf_t *hello, buf_t *rest, ms_t deadline, char *why_buf,
                     size_t why_len) {
  int rc = link_write(hello->data, hello->len, deadline);
  if (rc != 0) return rc;
  buf_t line = {0};
  rc = read_line(&line, rest, deadline);
  if (rc == 0) rc = read_reply(line.data, why_buf, why_len);
  free(line.data);
  return rc;
}

/*
 * Open the link and be welcomed (bytes after the reply in `rest`): 0, or -1
 * with the reason in `why_buf`. What is asked again, and what is not, is
 * open_shared of o2b-forward.c. Each hello carries the word that lay beside the
 * pipe it goes to.
 */
static int open_shared(way_t *way, buf_t *rest, char *why_buf, size_t why_len) {
  buf_t hello = {0};
  const int built = build_hello(&hello);
  const size_t before = hello.len;
  int rc = -1;
  if (built != 0) {
    snprintf(why_buf, why_len, "%s", built > 0 ? WHY_NO_TEXT : WHY_NO_HELLO);
  } else if (before + WORD_DIGITS + 3 > HELLO_MAX_BYTES) {
    snprintf(why_buf, why_len, "%s", WHY_LONG_HELLO);
  } else {
    for (;;) {
      const char *why = NULL;
      if (reach_shared(way, &why) != 0) {
        snprintf(why_buf, why_len, "%s", why);
        break;
      }
      hello.len = before;
      int h = buf_str(&hello, g_word) || buf_str(&hello, "\"}\n")
                  ? -1
                  : handshake(&hello, rest, way->deadline, why_buf, why_len);
      if (h == 0) {
        rc = 0;
        break;
      }
      link_close();
      rest->len = 0; /* nothing a refusing peer sent reaches the next server */
      if ((h != PEER_CLOSED && h != PEER_ENDING) || now_ms() >= way->deadline) {
        if (h <= 0) snprintf(why_buf, why_len, "%s", WHY_NO_ANSWER);
        break;
      }
      Sleep(20);
    }
  }
  free(hello.data);
  free(g_link.sent.data); /* the room of the hello */
  memset(&g_link.sent, 0, sizeof g_link.sent);
  return rc;
}

/* ---------- the host ---------- */

/*
 * What the thread that reads the standard input hands over: `came` is set
 * while `len` bytes, or the end, lie here, and `taken` lets it read on. So at
 * most one read of the input waits while the server takes nothing.
 */
static struct {
  HANDLE came, taken;
  size_t len;
  int ended;
  char chunk[READ_CHUNK_BYTES];
} g_host;

static DWORD WINAPI read_host(void *unused) {
  (void)unused;
  stdio_t in;
  stdio_open(&in, STD_INPUT_HANDLE);
  for (;;) {
    DWORD n = 0;
    const BOOL ok = in.h && ReadFile(in.h, g_host.chunk, sizeof g_host.chunk, in.pipe ? NULL : &n,
                                     in.pipe ? &in.ov : NULL);
    const int rc = in.h ? stdio_done(&in, ok, &n) : -1;
    /* A write of no bytes passes through a pipe as a read of none; its end is an error. */
    if (rc == 0 && n == 0 && in.pipe && PeekNamedPipe(in.h, NULL, 0, NULL, NULL, NULL)) continue;
    g_host.len = rc == 0 ? n : 0;
    g_host.ended = g_host.len == 0;
    SetEvent(g_host.came);
    if (g_host.ended) return 0;
    WaitForSingleObject(g_host.taken, INFINITE);
  }
}

static int host_begin(void) {
  g_host.came = must(CreateEventW(NULL, TRUE, FALSE, NULL));
  g_host.taken = must(CreateEventW(NULL, FALSE, FALSE, NULL));
  HANDLE thread =
      CreateThread(NULL, 65536, read_host, NULL, STACK_SIZE_PARAM_IS_A_RESERVATION, NULL);
  if (!thread) return -1;
  CloseHandle(thread);
  return 0;
}

static int is_set(HANDLE event) { return WaitForSingleObject(event, 0) == WAIT_OBJECT_0; }

/* Whether the host closed our stdin and left nothing in it, nor in `g_up`. */
static int host_gone(void) { return is_set(g_host.came) && g_host.ended && g_up.len == 0; }

/* ---------- the copy ---------- */

/*
 * Send the session's cached handshake over the link and wait for its answer,
 * which from_server drops (`rest` came after the welcome): 0, PEER_CLOSED when
 * the peer hung up meanwhile, HOST_GONE when the host ended the session
 * meanwhile, or -1 when it stayed silent or broke.
 */
static int replay(const buf_t *rest) {
  g_replaying = g_init.len > 0;
  const ms_t deadline = now_ms() + REPLAY_REPLY_MS;
  int rc = link_write(g_init.data, g_init.len, deadline);
  if (rc != 0) return rc;
  if (rest->len && from_server(rest->data, rest->len) != 0) return HOST_GONE;
  /* The input is asked for its end alone, its lines wait for the new server. */
  int watched = 1;
  while (g_replaying) {
    link_read_begin();
    HANDLE wait[2] = {g_link.rd.hEvent, g_host.came};
    const DWORD r = WaitForMultipleObjects(watched ? 2 : 1, wait, FALSE, left_ms(deadline));
    if (r != WAIT_OBJECT_0 && r != WAIT_OBJECT_0 + 1) return -1;
    if (watched && is_set(g_host.came)) {
      if (host_gone()) return HOST_GONE;
      watched = 0; /* lines left to serve: not asked again */
    }
    if (!is_set(g_link.rd.hEvent)) continue;
    const int n = link_read_end();
    if (n < 0) return n;
    if (from_server(g_link.chunk, (size_t)n) != 0) return HOST_GONE;
  }
  return link_write(g_inited.data, g_inited.len, deadline);
}

/*
 * Go on with a server of this session's own, for good: 0 with the link open, or
 * -1. The handshake is sent and not waited for. from_server drops its answer
 * whenever it comes, and the end of the child, a failed start included, shows
 * on the link, so a slow start never ends the session.
 */
static int go_own(const char *why) {
  char line[640];
  snprintf(line, sizeof line, OWN_FROM_NOW_ON, why);
  note(line);
  if (spawn_own_child() != 0) return -1;
  g_replaying = g_init.len > 0;
  buf_t both = {0};
  if (buf_add(&both, g_init.data, g_init.len) || buf_add(&both, g_inited.data, g_inited.len) ||
      (both.len && link_write_begin(both.data, both.len) != 0)) {
    g_link.deaf = 1;
  }
  free(both.data);
  return 0;
}

/*
 * After the loss number `losses` of the shared process: the link to a new server
 * with the handshake replayed; -1 when none could be made, HOST_GONE when the
 * session ended meanwhile. Up to RECONNECTS losses it is a shared process again;
 * in every other case, and once the switch says off, it is a server of the
 * session's own. The rules are those of reconnect in o2b-forward.c.
 */
static int reconnect(int losses) {
  if (losses > RECONNECTS) return go_own(WHY_LOST_OFTEN);
  way_t way = way_begins();
  for (;;) {
    if (switched_off()) return go_own(WHY_SWITCHED_OFF);
    buf_t rest = {0};
    char why[512];
    const int opened = open_shared(&way, &rest, why, sizeof why) == 0;
    const int rc = opened ? replay(&rest) : -1;
    free(rest.data);
    if (rc == 0) return 0;
    g_replaying = 0;
    g_down.len = 0;
    if (!opened) return go_own(why);
    link_close();
    if (rc == HOST_GONE) return rc;
    if (rc != PEER_CLOSED) return go_own(WHY_NO_REPLAY);
    Sleep(20);
    if (now_ms() >= way.deadline) return go_own(WHY_UNREACHED);
  }
}

/*
 * Send what waits, one line at a time, and after the last one the end of the
 * input. A line the system took counts as sent from then on: when the server
 * ends before it read all of it, nobody can say how much it read, so the line
 * is answered with the error of a loss and never sent again. The lines after it
 * go to the next server.
 */
static void link_send(int input_open) {
  while (!g_link.writing && !g_link.deaf && !g_link.ended) {
    const char *nl = g_up.len ? memchr(g_up.data, '\n', g_up.len) : NULL;
    if (nl) {
      const size_t line = (size_t)(nl - g_up.data) + 1;
      if (link_write_begin(g_up.data, line) != 0) g_link.deaf = 1;
      else up_taken(line);
    } else if (input_open) {
      return;
    } else if (g_up.len) {
      /* The last line has no end of its own; on the shared pipe the end mark needs one. */
      if (!g_own && buf_str(&g_up, "\n")) g_link.deaf = 1;
      else if (link_write_begin(g_up.data, g_up.len) != 0) g_link.deaf = 1;
      else note_rest();
    } else {
      g_link.ended = 1;
      if (g_own) {
        CloseHandle(g_link.out);
        g_link.out = NULL;
      } else if (link_write_begin("\x04\n", 2) != 0) {
        g_link.deaf = 1;
      }
    }
  }
}

static int copy_loop(void) {
  int stdin_open = 1;
  int losses = 0;
  ms_t since = now_ms();
  const ms_t steady = env_ms(L"O2B_FORWARD_STEADY_MS", STEADY_MS, STEADY_MS);
  quiet_t quiet = {env_ms(L"O2B_FORWARD_ASK_MS", ASK_MS, ASK_MS), 0, 0, 0};
  for (;;) {
    link_send(stdin_open);
    link_read_begin();
    /* The input waits while a write is under way or a line is left for the next server. */
    const int take = stdin_open && !g_link.writing && !g_link.deaf;
    HANDLE wait[3] = {g_link.rd.hEvent};
    DWORD count = 1;
    if (g_link.writing) wait[count++] = g_link.wr.hEvent;
    if (take) wait[count++] = g_host.came;
    /* An idle session waits without a clock. After the end of the input nothing can be asked. */
    const int owed = !g_own && stdin_open && (g_pending_len > 0 || g_link.writing);
    if (!owed) quiet_ends(&quiet);
    if (WaitForMultipleObjects(count, wait, FALSE,
                               owed ? (DWORD)quiet_left(&quiet, now_ms()) : INFINITE) ==
        WAIT_FAILED) {
      return 1;
    }
    int silent = 0;
    if (g_link.writing && is_set(g_link.wr.hEvent) && link_write_end() != 0) g_link.deaf = 1;
    const int heard = is_set(g_link.rd.hEvent);
    if (owed && !heard) {
      const int turn = quiet_turn(&quiet, now_ms());
      silent = turn == QUIET_LOST;
      /* A write still under way says as much as no answer does. */
      if (turn == QUIET_ASK && !g_link.writing && !g_link.deaf) {
        if (link_write_begin(ASK_LINE, sizeof ASK_LINE - 1) != 0) g_link.deaf = 1;
        else quiet.asked = 1;
      }
    }
    if (heard || silent) {
      const int n = silent ? -1 : link_read_end();
      if (n >= 0) {
        quiet_ends(&quiet);
        if (from_server(g_link.chunk, (size_t)n) != 0) return 0; /* the host stopped reading */
      } else {
        link_close();
        /* Wait a moment for the child whose pipe ended. */
        if (g_own) WaitForSingleObject(g_own, 1000);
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
        const int rc = silent ? go_own(WHY_SILENT) : reconnect(++losses);
        quiet_ends(&quiet); /* that silence says nothing about the next server */
        since = now_ms();
        if (rc == HOST_GONE) return 0;
        if (rc != 0) {
          note_rest();
          answer_pending(LOST_OWN);
          note(NOTE_OWN_NOT_STARTED);
          return 1;
        }
        continue; /* the lines the lost server took nothing of go first */
      }
    }
    if (take && is_set(g_host.came)) {
      if (g_host.ended) {
        stdin_open = 0;
      } else {
        if (buf_add(&g_up, g_host.chunk, g_host.len)) return 1;
        ResetEvent(g_host.came);
        SetEvent(g_host.taken);
      }
    }
  }
}

/* ---------- the words ---------- */

/* Whether the words after `mcp` are those of a stdio session (o2b_shared_forward in
   scripts/_shared-forward.sh; tests/scripts/shared-switch.test.ts holds its table). */
static int is_session(void) {
  static const wchar_t *const verbs[] = {L"token", L"shared", L"http"};
  static const wchar_t *const apart[] = {L"--probe", L"--transport=http", L"-h", L"--help"};
  for (int i = 0; g_argc > 0 && i < 3; i++)
    if (wcscmp(g_wargv[1], verbs[i]) == 0) return 0;
  for (int k = 1; k <= g_argc; k++) {
    for (int i = 0; i < 4; i++)
      if (wcscmp(g_wargv[k], apart[i]) == 0) return 0;
    if (wcscmp(g_wargv[k], L"http") == 0 && wcscmp(g_wargv[k - 1], L"--transport") == 0) return 0;
  }
  return 1;
}

/* Read the installed version from <root>\package.json: 0, or -1. */
static int read_version(void) {
  buf_t text = {0};
  const int ok = read_file(joined(g_root, L"\\package.json"), &text, 8191) == 0 && text.len &&
                 version_in(text.data, g_version, sizeof g_version) == 0;
  free(text.data);
  return ok ? 0 : -1;
}

/* The words of the session as UTF-8: 0, or -1 when one is no UTF-16 text. */
static int read_words(void) {
  g_argv = must(calloc((size_t)g_argc + 2, sizeof *g_argv));
  for (int i = 0; i <= g_argc; i++)
    if (!(g_argv[i] = utf8(g_wargv[i]))) return -1;
  return 0;
}

static int copy_session(void) {
  buf_t rest = {0};
  char refusal[512];
  way_t way = way_begins();
  if (open_shared(&way, &rest, refusal, sizeof refusal) != 0) run_own_server(refusal);
  if (host_begin() != 0) {
    link_close();
    run_own_server("no thread can be started");
  }
  if (rest.len && from_server(rest.data, rest.len) != 0) return 0;
  free(rest.data);
  const int code = copy_loop();
  if (g_own) {
    /* In good order the server of its own reads the end of its input and finishes what it does;
       the job is for a forwarder that was ended itself. */
    link_close();
    own_job(0);
  }
  return code;
}

int wmain(int argc, wchar_t **argv) {
  stdio_open(&g_stdout, STD_OUTPUT_HANDLE);
  if (argc == 2 && wcscmp(argv[1], L"--surroundings") == 0) {
    if (read_inherited() != 0 || buf_str(&g_inherited, "\n")) return 1;
    return to_session(g_inherited.data, g_inherited.len) != 0;
  }
  const int print_only = argc > 1 && wcscmp(argv[1], L"--print-socket") == 0;
  const int base = print_only ? 2 : 1;
  if (argc < base + 3 || wcscmp(argv[base + 2], L"mcp") != 0) {
    note(USAGE_TEXT);
    return 2;
  }
  g_bun = argv[base + 1];
  g_bun_file = to_open(g_bun);
  g_wargv = argv + base + 2;
  g_argc = argc - (base + 3);
  g_root = final_path(argv[base]);
  const int found = g_root != NULL;
  if (!found) g_root = full_path(argv[base]);
  if (!print_only && !is_session()) run_own_server(NULL);
  const int readable = found && read_version() == 0;
  const char *why = NULL;
  g_root_text = utf8(g_root);
  if (!readable) why = WHY_NO_VERSION;
  else if (read_words() != 0 || !g_root_text) why = WHY_NO_TEXT;
  if (why && print_only) {
    note(why);
    return 1;
  }
  if (why) run_own_server(why);
  /* The value the words name is found in UTF-8 and used as it was given. */
  const char *config = config_word(g_argc, g_argv);
  for (int i = 1; config && i <= g_argc; i++) {
    if (config == g_argv[i]) g_config_arg = full_path(g_wargv[i]);
    else if (config == g_argv[i] + 9) g_config_arg = full_path(g_wargv[i] + 9);
  }
  if (print_only) {
    if (derive_paths(0, &why) != 0) {
      note(why);
      return 1;
    }
    char *text = utf8(g_sock);
    return !text || to_session(text, strlen(text)) != 0 || to_session("\n", 1) != 0;
  }
  if (switched_off()) run_own_server(NULL);
  /* The shared process would refuse such a session (it never holds a
     session's secret): it runs as a process of its own, starting nothing. */
  if (env_of(L"OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE")) run_own_server(WHY_PASSPHRASE);
  char apart[200];
  if (read_inherited() != 0) run_own_server(WHY_NO_HELLO);
  if (g_unread) {
    snprintf(apart, sizeof apart, WHY_APART, g_unread);
    run_own_server(apart);
  }
  if (derive_paths(1, &why) != 0) run_own_server(why);
  ExitProcess((UINT)copy_session());
}
