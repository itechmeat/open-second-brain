#!/usr/bin/env bash
# Build the stdio forwarder for this machine's platform into
# native/forward/bin/<platform>/o2b-forward (docs/mcp.md "Shared server").
#
#   native/forward/build.sh            build for this machine
#   native/forward/build.sh --print    print the platform folder name only
#
# Reproducible: no time stamps, file paths mapped to ".", stripped, the
# same compiler and flags give the same bytes (CI builds twice and compares).
# Linux binaries are static (musl when musl-gcc is installed, else the C
# library's static archive), so they run on any Linux of the architecture;
# macOS binaries link the system library and get the linker's ad-hoc
# signature, which arm64 requires.
set -euo pipefail

HERE=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)

case "$(uname -s)" in
  Linux) os=linux ;;
  Darwin) os=darwin ;;
  *) echo "build.sh: no forwarder for $(uname -s) in this release" >&2; exit 2 ;;
esac
case "$(uname -m)" in
  x86_64 | amd64) arch=x64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) echo "build.sh: no forwarder for $(uname -m) in this release" >&2; exit 2 ;;
esac
platform="$os-$arch"
if [[ "${1:-}" == "--print" ]]; then
  echo "$platform"
  exit 0
fi

out_dir="$HERE/bin/$platform"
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
  "$cc" "${flags[@]}" -static -s -Wl,--build-id=none o2b-forward.c -o "$out_dir/o2b-forward"
else
  cc=${CC:-cc}
  "$cc" "${flags[@]}" -mmacosx-version-min=11.0 o2b-forward.c -o "$out_dir/o2b-forward"
  strip -x "$out_dir/o2b-forward"
  # strip invalidates the linker's signature on arm64; sign ad hoc again. A
  # signature that fails is a failed build, never a binary the kernel kills.
  codesign --force --sign - "$out_dir/o2b-forward"
fi
echo "$out_dir/o2b-forward"
