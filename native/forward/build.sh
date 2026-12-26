#!/usr/bin/env bash
# Build the stdio forwarder for this machine's platform into
# native/forward/bin/<platform>/o2b-forward, o2b-forward.exe on Windows
# (docs/mcp.md "Shared server").
#
#   native/forward/build.sh            build for this machine
#   native/forward/build.sh --windows  build the one for Windows on another
#                                      system, with a compiler that targets
#                                      it (CC, else MinGW-w64)
#   native/forward/build.sh --print    print the platform folder name only
#
# Reproducible: no time stamps, file paths mapped to ".", stripped, the
# same compiler and flags give the same bytes (CI builds twice and compares).
# Linux binaries are static (musl when musl-gcc is installed, else the C
# library's static archive), so they run on any Linux of the architecture;
# macOS binaries link the system library and get the linker's ad-hoc
# signature, which arm64 requires. The Windows program is built with
# MinGW-w64, which carries the compiler's own library along and leaves the
# libraries of the system to the system; a linker writes the time into it
# unless told not to.
set -euo pipefail

HERE=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)

system=$(uname -s)
machine=$(uname -m)
if [[ "${1:-}" == "--windows" ]]; then
  system=MINGW64_NT
  machine=x86_64
  CC=${CC:-x86_64-w64-mingw32-gcc}
fi
case "$system" in
  Linux) os=linux ;;
  Darwin) os=darwin ;;
  MINGW* | MSYS* | CYGWIN*) os=win32 ;;
  *) echo "build.sh: no forwarder for $system in this release" >&2; exit 2 ;;
esac
case "$machine" in
  x86_64 | amd64) arch=x64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) echo "build.sh: no forwarder for $machine in this release" >&2; exit 2 ;;
esac
platform="$os-$arch"
if [[ "$platform" == win32-arm64 ]]; then
  echo "build.sh: no forwarder for $platform in this release" >&2
  exit 2
fi
if [[ "${1:-}" == "--print" ]]; then
  echo "$platform"
  exit 0
fi

out_dir="$HERE/bin/$platform"
out="$out_dir/o2b-forward"
mkdir -p "$out_dir"
export SOURCE_DATE_EPOCH=0
export LC_ALL=C
flags=(-std=c11 -O2 -Wall -Wextra -Werror -ffile-prefix-map="$HERE"=. -fno-ident)
cd "$HERE"
if [[ "$os" == linux ]]; then
  if command -v musl-gcc >/dev/null 2>&1; then
    cc=musl-gcc
  else
    cc=${CC:-cc}
  fi
  "$cc" "${flags[@]}" -static -s -Wl,--build-id=none o2b-forward.c -o "$out"
elif [[ "$os" == win32 ]]; then
  out="$out.exe"
  cc=${CC:-gcc}
  # The linker of Zig refuses the word, and writes no time.
  stamp=-Wl,--no-insert-timestamp
  [[ "$cc" == *zig* ]] && stamp=-s
  # Unquoted: CC may be a command with words of its own (`zig cc -target ...`).
  $cc "${flags[@]}" -municode -static -s "$stamp" o2b-forward-win.c -o "$out" -ladvapi32
else
  cc=${CC:-cc}
  "$cc" "${flags[@]}" -mmacosx-version-min=11.0 o2b-forward.c -o "$out"
  strip -x "$out"
  # strip invalidates the linker's signature on arm64; sign ad hoc again. A
  # signature that fails is a failed build, never a binary the kernel kills.
  codesign --force --sign - "$out"
fi
echo "$out"
